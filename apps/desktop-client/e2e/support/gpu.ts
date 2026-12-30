// What a page does with the graphics card and what it leaves behind (plan P3.1 "zero leaked
// textures or listeners", "no idle spinning"; plan P3.3 "NOT redrawn every animation frame"),
// counted inside the page from its first script on.

import type { Page } from '@playwright/test';

export interface GpuCounts {
  /** WebGL2 contexts that still work, WebGL1 fallback contexts, and live GL objects. */
  contexts: number;
  webgl1Contexts: number;
  objects: number;
  /** Bytes their textures and drawing buffers take up. The canvas itself is not counted. */
  memory: number;
  /** Draw calls, bytes sent to the graphics card, and animation frames asked for, since the page opened. */
  draws: number;
  uploads: number;
  frames: number;
  /** Listeners on the window, the document, canvases and media queries, and observed elements. */
  listeners: number;
  observers: number;
  /** How often the browser showed a canvas that was emptied by a resize and not drawn again. */
  blanks: number;
}

declare global {
  interface Window {
    __gpu: () => GpuCounts;
  }
}

/** Call before the page is opened. The function it gives reads the counts at any time. */
export async function countGpu(page: Page): Promise<() => Promise<GpuCounts>> {
  await page.addInitScript(install);
  return () => page.evaluate(() => window.__gpu());
}

function install(): void {
  type Method = (this: unknown, ...args: unknown[]) => unknown;
  const wrap = (proto: object, name: string, around: (self: unknown, args: unknown[], call: () => unknown) => unknown) => {
    const methods = proto as Record<string, Method>;
    const original = methods[name];
    methods[name] = function (...args) {
      return around(this, args, () => original.apply(this, args));
    };
  };

  const rawAddEventListener = EventTarget.prototype.addEventListener;
  /** The objects of each context. PixiJS deletes some of them twice, so a number would not do. */
  const contexts = new Map<WebGL2RenderingContext, Set<object>>();
  const webgl1Contexts = new Set<WebGLRenderingContext>();
  const emptied = new Set<unknown>();
  let draws = 0;
  let uploads = 0;
  let frames = 0;
  let blanks = 0;
  let observers = 0;

  wrap(HTMLCanvasElement.prototype, 'getContext', (_, __, call) => {
    const gl = call();
    if (gl instanceof WebGL2RenderingContext && !contexts.has(gl)) {
      const objs = new Set<object>();
      contexts.set(gl, objs);
      rawAddEventListener.call(gl.canvas, 'webglcontextlost', () => {
        objs.clear();
        for (const [handle, entry] of sizes) if (entry.gl === gl) sizes.delete(handle);
      });
    } else if (
      typeof WebGLRenderingContext !== 'undefined' &&
      gl instanceof WebGLRenderingContext &&
      !(gl instanceof WebGL2RenderingContext)
    ) {
      webgl1Contexts.add(gl);
    }
    return gl;
  });
  const GL = WebGL2RenderingContext.prototype;
  for (const kind of ['Buffer', 'Framebuffer', 'Program', 'Renderbuffer', 'Sampler', 'Shader', 'Texture', 'VertexArray']) {
    wrap(GL, `create${kind}`, (gl, _, call) => {
      const obj = call();
      if (obj && typeof obj === 'object') contexts.get(gl as WebGL2RenderingContext)?.add(obj);
      return obj;
    });
    wrap(GL, `delete${kind}`, (gl, args, call) => {
      if (args[0] && typeof args[0] === 'object') contexts.get(gl as WebGL2RenderingContext)?.delete(args[0]);
      return call();
    });
  }
  // A texture or buffer has the size it was given last. All that PixiJS uses here have 4 bytes per px.
  const sizes = new Map<unknown, { gl: unknown; bytes: number }>();
  const holds = (gl: unknown, binding: number, bytes: number) => sizes.set((gl as WebGL2RenderingContext).getParameter(binding), { gl, bytes });
  const { TEXTURE_BINDING_2D, RENDERBUFFER_BINDING } = WebGL2RenderingContext;
  /** Bytes of a picture handed over as (…, width, height, …, pixels) or as (…, element). */
  const pictureBytes = (args: unknown[], width: number) => {
    const last = args[args.length - 1] as { width: number; height: number } | null;
    const [w, h] = args.length > 7 ? [args[width] as number, args[width + 1] as number] : [last!.width, last!.height];
    return { bytes: w * h * 4, sent: last !== null };
  };
  wrap(GL, 'texImage2D', (gl, args, call) => {
    const { bytes, sent } = pictureBytes(args, 3);
    holds(gl, TEXTURE_BINDING_2D, bytes);
    if (sent) uploads += bytes;
    return call();
  });
  wrap(GL, 'texSubImage2D', (_, args, call) => {
    uploads += pictureBytes(args, 4).bytes;
    return call();
  });
  wrap(GL, 'renderbufferStorage', (gl, args, call) => {
    holds(gl, RENDERBUFFER_BINDING, (args[2] as number) * (args[3] as number) * 4);
    return call();
  });
  wrap(GL, 'renderbufferStorageMultisample', (gl, args, call) => {
    holds(gl, RENDERBUFFER_BINDING, (args[1] as number) * (args[3] as number) * (args[4] as number) * 4);
    return call();
  });
  for (const name of ['deleteTexture', 'deleteRenderbuffer']) {
    wrap(GL, name, (_, args, call) => {
      sizes.delete(args[0]);
      return call();
    });
  }
  /** Byte count for `bufferData` / `bufferSubData` across 3-, 4-, and 5-arg WebGL2 overloads. */
  const bufferByteCount = (srcData: unknown, srcOffset?: unknown, length?: unknown): number => {
    if (srcData instanceof ArrayBuffer) return srcData.byteLength;
    if (ArrayBuffer.isView(srcData)) {
      const bpe =
        'BYTES_PER_ELEMENT' in srcData && typeof (srcData as { BYTES_PER_ELEMENT: unknown }).BYTES_PER_ELEMENT === 'number'
          ? (srcData as { BYTES_PER_ELEMENT: number }).BYTES_PER_ELEMENT
          : 1;
      if (srcOffset === undefined) return srcData.byteLength;
      const off = Number(srcOffset);
      if (!Number.isFinite(off) || off < 0) return 0;
      const remaining = Math.max(0, srcData.byteLength - off * bpe);
      if (length === undefined || Number(length) === 0) return remaining;
      const len = Number(length);
      return Number.isFinite(len) && len > 0 ? Math.min(remaining, len * bpe) : 0;
    }
    return 0;
  };
  wrap(GL, 'bufferData', (_, args, call) => {
    uploads += bufferByteCount(args[1], args[3], args[4]);
    return call();
  });
  wrap(GL, 'bufferSubData', (_, args, call) => {
    uploads += bufferByteCount(args[2], args[3], args[4]);
    return call();
  });
  for (const name of ['drawArrays', 'drawArraysInstanced', 'drawElements', 'drawElementsInstanced']) {
    wrap(GL, name, (gl, _, call) => {
      draws++;
      if (!(gl as WebGL2RenderingContext).getParameter(WebGL2RenderingContext.DRAW_FRAMEBUFFER_BINDING)) emptied.delete((gl as WebGL2RenderingContext).canvas);
      return call();
    });
  }

  for (const side of ['width', 'height'] as const) {
    const property = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, side)!;
    Object.defineProperty(HTMLCanvasElement.prototype, side, {
      ...property,
      set(this: HTMLCanvasElement, value: number) {
        if (this.isConnected) emptied.add(this);
        property.set!.call(this, value);
      },
    });
  }
  // Runs first in every frame: whatever is still empty now was on the screen like that.
  const next = window.requestAnimationFrame.bind(window);
  const look = () => {
    for (const canvas of emptied) if ((canvas as HTMLCanvasElement).isConnected) blanks++;
    emptied.clear();
    next(look);
  };
  next(look);
  wrap(window, 'requestAnimationFrame', (_, __, call) => {
    frames++;
    return call();
  });

  const listening = new Map<unknown, Set<string>>();
  const ids = new WeakMap<object, number>();
  let id = 0;
  const key = (args: unknown[]) => {
    const [type, fn, options] = args as [string, object, boolean | AddEventListenerOptions | undefined];
    if (!ids.has(fn)) ids.set(fn, ++id);
    return `${type} ${ids.get(fn)} ${typeof options === 'object' ? !!options.capture : !!options}`;
  };
  const watched = (target: unknown) => target === window || target === document || target instanceof HTMLCanvasElement || target instanceof MediaQueryList;
  wrap(EventTarget.prototype, 'addEventListener', (target, args, call) => {
    if (args[1] && watched(target ?? window)) listening.set(target ?? window, (listening.get(target ?? window) ?? new Set()).add(key(args)));
    return call();
  });
  wrap(EventTarget.prototype, 'removeEventListener', (target, args, call) => {
    if (args[1]) listening.get(target ?? window)?.delete(key(args));
    return call();
  });

  const Native = window.ResizeObserver;
  window.ResizeObserver = class extends Native {
    private readonly seen = new Set<Element>();
    observe(target: Element, options?: ResizeObserverOptions): void {
      if (!this.seen.has(target)) observers++;
      this.seen.add(target);
      super.observe(target, options);
    }
    unobserve(target: Element): void {
      if (this.seen.delete(target)) observers--;
      super.unobserve(target);
    }
    disconnect(): void {
      observers -= this.seen.size;
      this.seen.clear();
      super.disconnect();
    }
  };

  window.__gpu = () => {
    const alive = [...contexts].filter(([gl]) => !gl.isContextLost());
    // Ignore detached off-DOM probe canvases that PixiJS itself uses for capability detection.
    const connectedWebgl1 = [...webgl1Contexts].filter(
      (gl) => !gl.isContextLost() && gl.canvas instanceof HTMLCanvasElement && gl.canvas.isConnected,
    );
    return {
      contexts: alive.length,
      webgl1Contexts: connectedWebgl1.length,
      objects: alive.reduce((n, [, set]) => n + set.size, 0),
      memory: [...sizes.values()].reduce((n, { gl, bytes }) => n + ((gl as WebGL2RenderingContext).isContextLost() ? 0 : bytes), 0),
      draws,
      uploads,
      frames,
      listeners: [...listening.values()].reduce((n, set) => n + set.size, 0),
      observers,
      blanks,
    };
  };
}
