// What a page does with the graphics card and what it leaves behind (plan P3.1 "zero leaked
// textures or listeners", "no idle spinning"), counted inside the page from its first script on.

import type { Page } from '@playwright/test';

export interface GpuCounts {
  /** WebGL contexts that still work, and the objects created in them and not deleted. */
  contexts: number;
  objects: number;
  /** Draw calls, and animation frames asked for, since the page opened. */
  draws: number;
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

  const contexts = new Map<WebGL2RenderingContext, number>();
  const emptied = new Set<unknown>();
  let draws = 0;
  let frames = 0;
  let blanks = 0;
  let observers = 0;

  wrap(HTMLCanvasElement.prototype, 'getContext', (_, __, call) => {
    const gl = call();
    if (gl instanceof WebGL2RenderingContext && !contexts.has(gl)) contexts.set(gl, 0);
    return gl;
  });
  const GL = WebGL2RenderingContext.prototype;
  for (const kind of ['Buffer', 'Framebuffer', 'Program', 'Renderbuffer', 'Sampler', 'Shader', 'Texture', 'VertexArray']) {
    const add = (n: number) => (gl: unknown, args: unknown[], call: () => unknown) => {
      if (n > 0 || args[0]) contexts.set(gl as WebGL2RenderingContext, (contexts.get(gl as WebGL2RenderingContext) ?? 0) + n);
      return call();
    };
    wrap(GL, `create${kind}`, add(1));
    wrap(GL, `delete${kind}`, add(-1));
  }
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
    return {
      contexts: alive.length,
      objects: alive.reduce((n, [, objects]) => n + objects, 0),
      draws,
      frames,
      listeners: [...listening.values()].reduce((n, set) => n + set.size, 0),
      observers,
      blanks,
    };
  };
}
