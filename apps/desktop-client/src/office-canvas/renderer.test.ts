// The PixiJS host of plan P3.1: its life from `init` to `dispose` in every order, with the real
// ticker and containers of PixiJS around a graphics card the test plays. The same life in a real
// browser is in e2e/ds/floor.spec.ts.

import { Container, Graphics, Ticker, type ApplicationOptions, type DestroyOptions } from 'pixi.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOfficeRenderer, type OfficeRenderer, type OfficeRendererOptions } from './renderer';

interface FakeInitResult {
  webGLVersion?: number;
  isLost?: boolean;
  maxDim?: unknown;
}

/** The application PixiJS would make, up to the renderer: it starts when the test says so. */
class FakeApplication {
  stage: Container | null = new Container();
  ticker!: Ticker;
  renderer!: {
    canvas: HTMLCanvasElement;
    sizes: number[][];
    resize: (...size: number[]) => void;
    context: {
      webGLVersion: number;
      isLost: boolean;
      gl: {
        MAX_RENDERBUFFER_SIZE: number;
        MAX_TEXTURE_SIZE: number;
        getParameter: (pname: number) => unknown;
        isContextLost: () => boolean;
      };
    };
  };
  options: Partial<ApplicationOptions> = {};
  drawn = 0;
  destroyed = 0;
  destroyArgs: unknown[][] = [];
  succeed!: (opts?: FakeInitResult) => void;
  refuse!: (error: Error) => void;

  constructor() {
    apps.push(this);
  }

  get canvas(): HTMLCanvasElement {
    return this.renderer.canvas;
  }

  init(options: Partial<ApplicationOptions>): Promise<void> {
    this.options = options;
    return new Promise((resolve, reject) => {
      this.refuse = reject;
      this.succeed = (opts = {}) => {
        const sizes: number[][] = [];
        const maxDim = 'maxDim' in opts ? opts.maxDim : 16384;
        const isLost = opts.isLost ?? false;
        this.renderer = {
          canvas: document.createElement('canvas'),
          sizes,
          resize: (...size) => sizes.push(size),
          context: {
            webGLVersion: opts.webGLVersion ?? 2,
            isLost,
            gl: {
              MAX_RENDERBUFFER_SIZE: 0x84e8,
              MAX_TEXTURE_SIZE: 0x0d33,
              getParameter: () => maxDim,
              isContextLost: () => isLost,
            },
          },
        };
        this.ticker = new Ticker();
        this.ticker.add(this.render, this);
        resolve();
      };
    });
  }

  render(): void {
    this.drawn++;
  }

  destroy(...args: unknown[]): void {
    // What PixiJS does when it is destroyed before it has started.
    if (!this.renderer) throw new TypeError('this._cancelResize is not a function');
    this.destroyed++;
    this.destroyArgs.push(args);
    this.canvas.remove();
    this.ticker.destroy();
    this.stage?.destroy(args[1] as DestroyOptions);
    this.stage = null;
  }
}

const apps: FakeApplication[] = [];
vi.mock('pixi.js', async (original) => ({
  ...(await original<typeof import('pixi.js')>()),
  // Vitest runs this before the class exists. It is read when a renderer is made.
  get Application() {
    return FakeApplication;
  },
}));

/** The browser's side: frames, sizes and screen densities, all moved by hand. */
const browser = {
  frames: new Map<number, FrameRequestCallback>(),
  observers: new Set<() => void>(),
  queries: [] as { media: string; listeners: Set<() => void> }[],
  time: 0,
  /** Runs one frame that began at `time`; the clock already shows a little more. */
  frame(time: number): void {
    this.time = time + 0.7;
    const due = [...this.frames.values()];
    this.frames.clear();
    for (const fn of due) fn(time);
  },
  /** Runs frames at 60 Hz until none is asked for, at most `max`. Gives how many there were. */
  settle(from: number, max = 100): number {
    let n = 0;
    while (this.frames.size && n < max) this.frame(from + ++n * (1000 / 60));
    return n;
  },
};

class FakeResizeObserver {
  constructor(private readonly fn: () => void) {}
  observe(): void {
    browser.observers.add(this.fn);
  }
  disconnect(): void {
    browser.observers.delete(this.fn);
  }
}

let container: HTMLElement;
const made: OfficeRenderer[] = [];

function size(width: number, height: number): void {
  Object.defineProperty(container, 'clientWidth', { value: width, configurable: true });
  Object.defineProperty(container, 'clientHeight', { value: height, configurable: true });
}

function create(options?: OfficeRendererOptions): { renderer: OfficeRenderer; app: FakeApplication } {
  const renderer = createOfficeRenderer(container, options);
  made.push(renderer);
  return { renderer, app: apps[apps.length - 1] };
}

/** A renderer that has started and drawn its first frame. */
async function started(options?: OfficeRendererOptions): Promise<{ renderer: OfficeRenderer; app: FakeApplication }> {
  const both = create(options);
  both.app.succeed();
  expect(await both.renderer.ready).toBe('ready');
  return both;
}

const contextEvent = (app: FakeApplication, type: string): Event => {
  const event = new Event(type, { cancelable: true });
  app.canvas.dispatchEvent(event);
  return event;
};

beforeEach(() => {
  apps.length = 0;
  browser.frames.clear();
  browser.observers.clear();
  browser.queries.length = 0;
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
    browser.frames.set(++id, fn);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (n: number) => browser.frames.delete(n));
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.stubGlobal('devicePixelRatio', 1);
  vi.stubGlobal('matchMedia', (media: string) => {
    const listeners = new Set<() => void>();
    browser.queries.push({ media, listeners });
    return { media, addEventListener: (_: string, fn: () => void) => listeners.add(fn), removeEventListener: (_: string, fn: () => void) => listeners.delete(fn) };
  });
  vi.spyOn(performance, 'now').mockImplementation(() => browser.time);
  vi.spyOn(performance, 'measure').mockReturnValue({} as PerformanceMeasure);
  container = document.createElement('div');
  document.body.append(container);
  size(934, 624);
});

afterEach(() => {
  for (const r of made.splice(0)) r.dispose();
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('starting', () => {
  it('asks PixiJS for WebGL2 and nothing but WebGL2, with the options of plan P3.1', async () => {
    vi.stubGlobal('devicePixelRatio', 1.25);
    const { app } = await started();
    expect(app.options).toEqual({
      preference: ['webgl'],
      width: 934,
      height: 624,
      antialias: true,
      resolution: 1.25,
      autoDensity: true,
      backgroundAlpha: 0,
      autoStart: false,
      sharedTicker: false,
      skipExtensionImports: true,
      gcActive: false,
    });
  });

  it('can be asked for WebGPU, and never draws sharper than two px to one', async () => {
    vi.stubGlobal('devicePixelRatio', 3);
    const { app } = await started({ preference: 'webgpu' });
    expect(app.options).toMatchObject({ preference: ['webgpu'], resolution: 2 });
  });

  it('puts one canvas into the container that screen readers pass over', async () => {
    const { renderer, app } = create();
    expect([renderer.state, renderer.pixi, container.childElementCount]).toEqual(['starting', null, 0]);
    app.succeed();
    await renderer.ready;
    expect(container.children).toHaveLength(1);
    expect(app.canvas.getAttribute('aria-hidden')).toBe('true');
    expect([renderer.state, renderer.pixi]).toEqual(['ready', app.renderer]);
  });

  it('draws the first frame at the container’s size, whatever was asked for before', async () => {
    const calls: string[] = [];
    const { renderer, app } = create({ onResize: (...s) => calls.push(`resize ${s.join(' ')}`), onFrame: () => void calls.push('frame') });
    renderer.requestRender();
    renderer.requestRender();
    expect(browser.frames.size).toBe(0);
    app.succeed();
    await renderer.ready;
    expect(calls).toEqual(['resize 934 624 1', 'frame']);
    expect(app.drawn).toBe(1);
  });

  it('says so when PixiJS cannot start, and stays quiet afterwards', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onFailed = vi.fn();
    const { renderer, app } = create({ onFailed });
    const error = new Error('No available renderer for the current environment');
    app.refuse(error);
    expect(await renderer.ready).toBe('failed');
    expect(onFailed).toHaveBeenCalledExactlyOnceWith(error);
    expect(log).toHaveBeenCalledOnce();
    renderer.requestRender();
    renderer.dispose();
    expect([browser.frames.size, browser.observers.size, container.childElementCount, app.destroyed]).toEqual([0, 0, 0, 0]);
  });
});

describe('the loop', () => {
  it('rests while nothing is asked for: no frame, not even an empty one', async () => {
    const { app } = await started();
    browser.settle(0);
    expect([browser.frames.size, app.drawn]).toEqual([0, 1]);
    // PixiJS's housekeeping and shared loops do not run either.
    expect([Ticker.system.autoStart, Ticker.system.started]).toEqual([false, false]);
    expect([Ticker.shared.autoStart, Ticker.shared.started]).toEqual([false, false]);
    Ticker.system.add(() => {});
    Ticker.shared.add(() => {});
    expect(browser.frames.size).toBe(0);
  });

  it('stops the ticker synchronously when setAnimating(false) is called without a pending frame', async () => {
    const { renderer, app } = await started();
    renderer.setAnimating(true);
    expect(browser.frames.size).toBe(1);
    renderer.setAnimating(false);
    expect([browser.frames.size, app.ticker.started]).toEqual([0, false]);
  });

  it('draws one frame however often it is asked before it', async () => {
    const { renderer, app } = await started();
    for (let i = 0; i < 5; i++) renderer.requestRender();
    expect(browser.frames.size).toBe(1);
    expect(browser.settle(100)).toBe(1);
    expect(app.drawn).toBe(2);
  });

  it('draws in the very frame of a pointer event, which comes after the frame began', async () => {
    const onFrame = vi.fn();
    const { renderer } = await started({ onFrame });
    for (let n = 1; n <= 30; n++) {
      const begins = 1000 + n * (1000 / 60);
      browser.time = begins + 0.4;
      renderer.requestRender();
      browser.frame(begins);
      expect(onFrame).toHaveBeenCalledTimes(n + 1);
      expect(onFrame).toHaveBeenLastCalledWith(begins);
    }
    expect(browser.frames.size).toBe(0);
  });

  it('runs on while something moves, at 60 frames a second on a faster screen', async () => {
    let moving = false;
    const { renderer, app } = await started({ onFrame: () => void (moving && renderer.requestRender()) });
    moving = true;
    renderer.requestRender();
    for (let n = 1; n <= 144; n++) browser.frame(1000 + (n * 1000) / 144);
    expect(app.drawn).toBeGreaterThan(58);
    expect(app.drawn).toBeLessThan(64);
    moving = false;
    browser.settle(2000);
    expect(browser.frames.size).toBe(0);
  });

  it('leaves a picture that is still the same, but not a canvas that has just been emptied', async () => {
    let same = false;
    const onFrame = vi.fn(() => !same);
    const { renderer, app } = await started({ onFrame });
    same = true;
    for (let n = 1; n <= 10; n++) {
      renderer.requestRender();
      browser.frame(100 + n * 20);
    }
    expect([onFrame.mock.calls.length, app.drawn]).toEqual([11, 1]);
    size(800, 600);
    for (const fn of browser.observers) fn();
    expect(app.drawn).toBe(2);
    same = false;
    renderer.requestRender();
    browser.frame(400);
    expect(app.drawn).toBe(3);
  });

  it('goes on for a frame that is asked for during a frame', async () => {
    let more = 0;
    const { renderer, app } = await started({ onFrame: () => void (more-- > 0 && renderer.requestRender()) });
    more = 3;
    renderer.requestRender();
    expect(browser.settle(100)).toBe(4);
    expect(app.drawn).toBe(5);
  });

  it('never goes back in time', async () => {
    const times: number[] = [];
    const { renderer } = await started({ onFrame: (now) => void times.push(now) });
    renderer.requestRender();
    browser.frame(500);
    // A busy frame: the resize in it is drawn after the moment the next frame says it began.
    browser.time = 518;
    size(800, 600);
    for (const fn of browser.observers) fn();
    renderer.requestRender();
    browser.frame(516.7);
    expect(times.slice(-3)).toEqual([500, 518, 518]);
  });

  it('stops for good when a frame cannot be drawn, without taking the page along', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onFailed = vi.fn();
    const onResize = vi.fn();
    let broken = false;
    const { renderer, app } = await started({
      onFailed,
      onResize: () => {
        onResize();
        if (broken) throw new Error('resize after fail should never run');
      },
      onFrame: () => {
        if (broken) throw new Error('a scene with a mistake');
      },
    });
    renderer.requestRender();
    browser.frame(100);
    broken = true;
    renderer.requestRender();
    browser.frame(117);
    expect([renderer.state, renderer.pixi, browser.frames.size, browser.observers.size]).toEqual(['failed', null, 0, 0]);
    expect(onFailed).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledOnce();
    size(600, 400);
    for (const fn of [...browser.observers]) fn();
    expect([onResize.mock.calls.length, onFailed.mock.calls.length, app.renderer.sizes.length]).toEqual([1, 1, 1]);
    renderer.requestRender();
    expect(browser.frames.size).toBe(0);
    renderer.dispose();
    expect(app.destroyed).toBe(1);
  });

  it('disconnects observers and ignores later resizes when the initial frame fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onFailed = vi.fn();
    const onResize = vi.fn();
    const { renderer, app } = create({
      onFailed,
      onResize,
      onFrame: () => {
        throw new Error('initial boom');
      },
    });
    app.succeed();
    expect(await renderer.ready).toBe('failed');
    expect([renderer.state, browser.observers.size, onFailed.mock.calls.length]).toEqual(['failed', 0, 1]);
    expect(log).toHaveBeenCalledOnce();
    size(700, 500);
    for (const fn of [...browser.observers]) fn();
    expect([onResize.mock.calls.length, onFailed.mock.calls.length, app.renderer.sizes.length]).toEqual([1, 1, 1]);
  });
});

describe('sizes', () => {
  const resized = () => {
    for (const fn of browser.observers) fn();
  };

  it('follow the container, and are drawn before the browser shows the emptied canvas', async () => {
    const onResize = vi.fn();
    const { app } = await started({ onResize });
    size(1200, 700);
    resized();
    expect(app.renderer.sizes).toEqual([
      [934, 624, 1],
      [1200, 700, 1],
    ]);
    expect(onResize).toHaveBeenLastCalledWith(1200, 700, 1);
    // At once, not in the next frame.
    expect([app.drawn, browser.frames.size]).toEqual([2, 0]);
  });

  it('are left alone when nothing changed or the container is hidden', async () => {
    const { app } = await started();
    resized();
    size(0, 0);
    resized();
    size(934, 624);
    resized();
    expect([app.renderer.sizes.length, app.drawn]).toEqual([1, 1]);
  });

  it('wait for a container that has none yet, and never fire onFrame before onResize', async () => {
    size(0, 0);
    const events: string[] = [];
    const { renderer, app } = create({
      onResize: (w, h) => events.push(`resize ${w}x${h}`),
      onFrame: () => void events.push('frame'),
    });
    renderer.requestRender();
    renderer.setAnimating(true);
    app.succeed();
    await renderer.ready;
    expect(app.options).toMatchObject({ width: 1, height: 1 });
    expect([app.drawn, browser.frames.size, events]).toEqual([0, 0, []]);
    size(300, 200);
    resized();
    expect([app.renderer.sizes, app.drawn, events]).toEqual([[[300, 200, 1]], 1, ['resize 300x200', 'frame']]);
    // Resumes animating after first non-zero resize.
    expect(browser.frames.size).toBe(1);
  });

  it('clamps extreme container dimensions to the backing-store limit', async () => {
    vi.stubGlobal('devicePixelRatio', 2);
    size(8192, 8192);
    const { app } = await started();
    const [w, h, d] = app.renderer.sizes[0];
    expect(Math.ceil(w * d)).toBeLessThanOrEqual(4096);
    expect(Math.ceil(h * d)).toBeLessThanOrEqual(4096);

    const onResize = vi.fn();
    size(5000, 3000);
    const wide = create({ onResize });
    wide.app.succeed();
    expect(await wide.renderer.ready).toBe('ready');
    const [ww, wh, wd] = wide.app.renderer.sizes[0];
    expect(onResize).toHaveBeenCalledExactlyOnceWith(ww, wh, wd);
    expect(Math.ceil(ww * wd)).toBeLessThanOrEqual(4096);
    expect(Math.ceil(wh * wd)).toBeLessThanOrEqual(4096);

    size(3000, 2000);
    const second = create();
    second.app.succeed({ maxDim: 2048 });
    expect(await second.renderer.ready).toBe('ready');
    const [w2, h2, d2] = second.app.renderer.sizes[0];
    expect(Math.ceil(w2 * d2)).toBeLessThanOrEqual(2048);
    expect(Math.ceil(h2 * d2)).toBeLessThanOrEqual(2048);
  });

  it('falls back to 4096 when GL size limits are invalid', async () => {
    vi.stubGlobal('devicePixelRatio', 2);
    size(934, 624);
    for (const bad of [0, null, undefined, Number.NaN, -1]) {
      const { renderer, app } = create();
      app.succeed({ maxDim: bad });
      expect(await renderer.ready).toBe('ready');
      expect(app.renderer.sizes[0]).toEqual([934, 624, 2]);
      renderer.dispose();
    }
  });

  it('take on the density of another screen, again and again', async () => {
    const onResize = vi.fn();
    const { app } = await started({ onResize });
    for (const ratio of [2, 1.5, 3]) {
      vi.stubGlobal('devicePixelRatio', ratio);
      for (const fn of [...browser.queries[browser.queries.length - 1].listeners]) fn();
      expect(onResize).toHaveBeenLastCalledWith(934, 624, Math.min(ratio, 2));
    }
    expect(browser.queries.map((q) => q.media)).toEqual(['(resolution: 1dppx)', '(resolution: 2dppx)', '(resolution: 1.5dppx)', '(resolution: 3dppx)']);
    // Only the last query is still listened to.
    expect(browser.queries.map((q) => q.listeners.size)).toEqual([0, 0, 0, 1]);
    expect(app.drawn).toBe(4);
  });
});

describe('WebGL2 enforcement', () => {
  it('rejects a silent WebGL1 fallback and frees everything', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onFailed = vi.fn();
    const { renderer, app } = create({ onFailed });
    app.succeed({ webGLVersion: 1 });
    expect(await renderer.ready).toBe('failed');
    expect(onFailed).toHaveBeenCalledOnce();
    expect(String(onFailed.mock.calls[0][0])).toContain('WebGL2');
    expect(log).toHaveBeenCalledOnce();
    expect([app.destroyed, browser.observers.size, browser.frames.size, container.childElementCount]).toEqual([1, 0, 0, 0]);
  });

  it('keeps liveHosts balanced when WebGL1 is rejected beside a live host', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const live = await started();
    const rejected = create();
    rejected.app.succeed({ webGLVersion: 1 });
    expect(await rejected.renderer.ready).toBe('failed');
    expect(rejected.app.destroyed).toBe(1);
    expect(rejected.app.destroyArgs[0][0]).toEqual({ removeView: true, releaseGlobalResources: false });
    rejected.renderer.dispose();
    live.renderer.dispose();
    expect(live.app.destroyArgs[0][0]).toEqual({ removeView: true, releaseGlobalResources: true });
  });

  it('handles a context already lost before init finishes', async () => {
    const calls: string[] = [];
    const { renderer, app } = create({
      onContextLost: () => calls.push('lost'),
      onContextRestored: () => calls.push('restored'),
      onResize: (w, h) => calls.push(`resize ${w}x${h}`),
    });
    app.succeed({ isLost: true });
    expect(await renderer.ready).toBe('lost');
    expect([calls, app.drawn, browser.frames.size]).toEqual([['lost'], 0, 0]);
    contextEvent(app, 'webglcontextrestored');
    expect(calls).toEqual(['lost', 'restored', 'resize 934x624']);
    expect([renderer.state, app.drawn]).toEqual(['ready', 1]);
  });

  it('disposes cleanly when onContextLost fires during init and calls dispose()', async () => {
    const onContextRestored = vi.fn();
    const { renderer, app } = create({
      onContextLost: () => renderer.dispose(),
      onContextRestored,
    });
    app.succeed({ isLost: true });
    expect(await renderer.ready).toBe('disposed');
    expect([renderer.state, app.destroyed, browser.observers.size, browser.frames.size, container.childElementCount]).toEqual(['disposed', 1, 0, 0, 0]);
    contextEvent(app, 'webglcontextrestored');
    expect(onContextRestored).not.toHaveBeenCalled();
  });
});

describe('a lost graphics context', () => {
  it('stops the drawing until it is back, syncs any resize on restore, and asks to rebake', async () => {
    const calls: string[] = [];
    const { renderer, app } = await started({
      onContextLost: () => calls.push('lost'),
      onContextRestored: () => calls.push(`restored, ${renderer.state}`),
      onResize: (w, h) => calls.push(`resize ${w}x${h}`),
    });
    renderer.setAnimating(true);
    // Without preventDefault the browser never gives the context back.
    expect(contextEvent(app, 'webglcontextlost').defaultPrevented).toBe(true);
    expect([renderer.state, renderer.pixi, browser.frames.size]).toEqual(['lost', null, 0]);
    renderer.requestRender();
    size(500, 400);
    for (const fn of browser.observers) fn();
    expect([app.drawn, browser.frames.size, app.renderer.sizes.length, calls]).toEqual([1, 0, 1, ['resize 934x624', 'lost']]);
    contextEvent(app, 'webglcontextrestored');
    expect(calls).toEqual(['resize 934x624', 'lost', 'restored, ready', 'resize 500x400']);
    expect(app.renderer.sizes).toEqual([
      [934, 624, 1],
      [500, 400, 1],
    ]);
    expect(app.drawn).toBe(2);
    // It goes on moving as before.
    expect(browser.frames.size).toBe(1);
  });

  it('counts once, however often the browser says so', async () => {
    const onContextLost = vi.fn();
    const onContextRestored = vi.fn();
    const { app } = await started({ onContextLost, onContextRestored });
    contextEvent(app, 'webglcontextrestored');
    contextEvent(app, 'webglcontextlost');
    contextEvent(app, 'webglcontextlost');
    contextEvent(app, 'webglcontextrestored');
    expect([onContextLost.mock.calls.length, onContextRestored.mock.calls.length]).toEqual([1, 1]);
  });
});

describe('dispose', () => {
  /** Everything the renderer could leave behind. */
  const left = (app: FakeApplication) => ({
    canvas: container.childElementCount,
    frames: browser.frames.size,
    observers: browser.observers.size,
    queries: browser.queries.reduce((n, q) => n + q.listeners.size, 0),
    app: app.destroyed,
  });
  const NOTHING = { canvas: 0, frames: 0, observers: 0, queries: 0, app: 1 };

  it('gives everything back, once', async () => {
    const onContextLost = vi.fn();
    const { renderer, app } = await started({ onContextLost });
    const { canvas } = app;
    const desk = renderer.stage.addChild(new Container()).addChild(new Container());
    renderer.requestRender();
    renderer.dispose();
    renderer.dispose();
    expect(left(app)).toEqual(NOTHING);
    expect(desk.destroyed).toBe(true);
    expect([renderer.state, renderer.pixi]).toEqual(['disposed', null]);
    // PixiJS gives its context back on the way out: that is not a loss.
    canvas.dispatchEvent(new Event('webglcontextlost'));
    renderer.requestRender();
    expect(onContextLost).not.toHaveBeenCalled();
    expect(browser.frames.size).toBe(0);
  });

  it('waits for PixiJS when it has not started yet', async () => {
    const { renderer, app } = create({ onResize: vi.fn(), onFrame: vi.fn() });
    renderer.dispose();
    // Destroying it now would throw.
    expect(app.destroyed).toBe(0);
    app.succeed();
    expect(await renderer.ready).toBe('disposed');
    expect(left(app)).toEqual(NOTHING);
    expect(app.drawn).toBe(0);
  });

  it('does not care any more whether PixiJS could have started', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onFailed = vi.fn();
    const { renderer, app } = create({ onFailed });
    renderer.dispose();
    app.refuse(new Error('too late'));
    expect(await renderer.ready).toBe('disposed');
    expect([onFailed.mock.calls.length, log.mock.calls.length, app.destroyed]).toEqual([0, 0, 0]);
  });

  it('may be called from inside a frame, a resize or a loss', async () => {
    for (const from of ['onFrame', 'onResize', 'onContextLost', 'onContextRestored'] as const) {
      let armed = false;
      const { renderer, app } = await started({ [from]: () => void (armed && renderer.dispose()) });
      armed = true;
      if (from === 'onFrame') {
        renderer.requestRender();
        browser.frame(100);
      } else if (from === 'onResize') {
        size(700, 500);
        for (const fn of browser.observers) fn();
      } else {
        const { canvas } = app;
        canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
        canvas.dispatchEvent(new Event('webglcontextrestored'));
      }
      expect([from, renderer.state, left(app)]).toEqual([from, 'disposed', NOTHING]);
      expect(app.drawn).toBe(1);
      size(934, 624);
    }
  });

  it('may be called from inside the very first onResize or onFrame during start', async () => {
    for (const from of ['onResize', 'onFrame'] as const) {
      const { renderer, app } = create({ [from]: () => renderer.dispose() });
      app.succeed();
      expect(await renderer.ready).toBe('disposed');
      expect([from, renderer.state, left(app)]).toEqual([from, 'disposed', NOTHING]);
      expect(app.drawn).toBe(0);
    }
  });

  it('destroys owned GraphicsContexts and textures when disposed', async () => {
    const { renderer, app } = await started();
    const g = new Graphics().rect(0, 0, 10, 10).fill(0xff0000);
    const ctx = g.context;
    renderer.stage.addChild(g);
    renderer.dispose();
    expect(ctx.destroyed).toBe(true);
    expect(app.destroyArgs[0]).toEqual([
      { removeView: true, releaseGlobalResources: true },
      { children: true, context: true, texture: true, textureSource: true },
    ]);
  });

  it('releases global pools only when the last live host is disposed', async () => {
    const first = await started();
    const second = await started();
    first.renderer.dispose();
    expect(first.app.destroyArgs[0][0]).toEqual({ removeView: true, releaseGlobalResources: false });
    second.renderer.dispose();
    expect(second.app.destroyArgs[0][0]).toEqual({ removeView: true, releaseGlobalResources: true });
  });

  it('leaves a second floor on the page alone', async () => {
    const early = create();
    const { renderer, app } = await started();
    early.renderer.dispose();
    early.app.succeed();
    await early.renderer.ready;
    expect(early.app.destroyArgs[0][0]).toEqual({ removeView: true, releaseGlobalResources: false });
    expect(container.children).toHaveLength(1);
    renderer.requestRender();
    browser.frame(100);
    expect(app.drawn).toBe(2);
  });
});
