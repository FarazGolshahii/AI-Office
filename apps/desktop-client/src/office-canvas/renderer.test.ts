// The PixiJS host of plan P3.1: its life from `init` to `dispose` in every order, with the real
// ticker and containers of PixiJS around a graphics card the test plays. The same life in a real
// browser is in e2e/ds/floor-canvas.spec.ts.

import { Container, Ticker, type ApplicationOptions, type DestroyOptions } from 'pixi.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOfficeRenderer, type OfficeRenderer, type OfficeRendererOptions } from './renderer';

/** The application PixiJS would make, up to the renderer: it starts when the test says so. */
class FakeApplication {
  stage: Container | null = new Container();
  ticker!: Ticker;
  renderer!: { canvas: HTMLCanvasElement; sizes: number[][]; resize: (...size: number[]) => void };
  options: Partial<ApplicationOptions> = {};
  drawn = 0;
  destroyed = 0;
  succeed!: () => void;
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
      this.succeed = () => {
        const sizes: number[][] = [];
        this.renderer = { canvas: document.createElement('canvas'), sizes, resize: (...size) => sizes.push(size) };
        this.ticker = new Ticker();
        this.ticker.add(this.render, this);
        resolve();
      };
    });
  }

  render(): void {
    this.drawn++;
  }

  destroy(_: unknown, options?: DestroyOptions): void {
    // What PixiJS does when it is destroyed before it has started.
    if (!this.renderer) throw new TypeError('this._cancelResize is not a function');
    this.destroyed++;
    this.canvas.remove();
    this.ticker.destroy();
    this.stage?.destroy(options);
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

/**
 * The graphics contexts that were asked for, by the type and the options they were asked for with,
 * and the types the browser has.
 */
const contexts = { asked: [] as unknown[][], offered: ['webgl', 'webgl2'], released: 0 };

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
  browser.time = 0;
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
  Object.assign(contexts, { asked: [], offered: ['webgl', 'webgl2'], released: 0 });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((...asked: unknown[]) => {
    contexts.asked.push(asked);
    return contexts.offered.includes(asked[0] as string) ? { getExtension: () => ({ loseContext: () => contexts.released++ }) } : null;
  }) as HTMLCanvasElement['getContext']);
  vi.spyOn(performance, 'now').mockImplementation(() => browser.time);
  vi.spyOn(performance, 'measure').mockReturnValue({} as PerformanceMeasure);
  container = document.createElement('div');
  document.body.append(container);
  size(934, 624);
});

afterEach(() => {
  for (const r of made.splice(0)) r.dispose();
  container.remove();
  vi.useRealTimers();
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

  // PixiJS keeps a "no" for the life of the page: after one it could never start again. And it takes
  // the first WebGL where there is no second.
  it('asks PixiJS only when the browser has WebGL2 to offer', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const log = vi.spyOn(console, 'error').mockReturnValue();
    contexts.offered = ['webgl'];
    const onFailed = vi.fn();
    const { renderer, app } = create({ onFailed });
    await vi.advanceTimersByTimeAsync(999);
    expect([renderer.state, onFailed.mock.calls.length, log.mock.calls.length]).toEqual(['starting', 0, 0]);
    await vi.advanceTimersByTimeAsync(1);
    expect(await renderer.ready).toBe('failed');
    expect(onFailed.mock.calls).toEqual([[new Error('the browser offers no WebGL2')]]);
    expect(contexts.asked).toEqual(Array(3).fill(['webgl2', { stencil: true }]));
    expect([app.options, log.mock.calls.length, vi.getTimerCount()]).toEqual([{}, 1, 0]);
    // WebGPU has nothing to do with it.
    expect(create({ preference: 'webgpu' }).app.options.preference).toEqual(['webgpu']);
    expect(contexts.asked).toHaveLength(3);
  });

  it('asks each time, and gives back what it has got for an answer', async () => {
    for (const n of [1, 2, 3]) {
      await started();
      expect([contexts.asked.length, contexts.released]).toEqual([n, n]);
    }
  });

  // Chrome has nothing to offer for half a second after its graphics process has crashed.
  it('tries again a moment later, at most twice', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const log = vi.spyOn(console, 'error').mockReturnValue();
    const onFailed = vi.fn();
    contexts.offered = [];
    const { renderer, app } = create({ onFailed });
    await vi.advanceTimersByTimeAsync(499);
    contexts.offered = ['webgl', 'webgl2'];
    expect([contexts.asked.length, app.options]).toEqual([1, {}]);
    await vi.advanceTimersByTimeAsync(1);
    // It is there again. And then it is not, just when PixiJS wants to draw.
    expect([contexts.asked.length, app.options.preference]).toEqual([2, ['webgl']]);
    app.refuse(new Error('This browser does not support WebGL'));
    await vi.advanceTimersByTimeAsync(500);
    app.succeed();
    expect(await renderer.ready).toBe('ready');
    expect([contexts.asked.length, app.drawn, onFailed.mock.calls.length, log.mock.calls.length]).toEqual([3, 1, 0, 0]);
  });

  it('says so when PixiJS cannot start, and stays quiet afterwards', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onFailed = vi.fn();
    const { renderer, app } = create({ onFailed });
    const error = new Error('No available renderer for the current environment');
    for (let tries = 0; tries < 3; tries++) {
      expect([renderer.state, onFailed.mock.calls.length]).toEqual(['starting', 0]);
      app.refuse(error);
      await vi.advanceTimersByTimeAsync(500);
    }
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
    // PixiJS's own housekeeping loop does not run either.
    expect(Ticker.system.started).toBe(false);
    Ticker.system.add(() => {});
    expect(browser.frames.size).toBe(0);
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

  // TC-UI-01: now and then the rest of the page needs a whole frame.
  it('leaves a frame to others and takes the next one, however soon that comes', async () => {
    let way = false;
    const taken: number[] = [];
    const worked: [number, boolean][] = [];
    const { renderer, app } = await started({
      givesWay: () => way,
      onFrame: (now) => void taken.push(now),
      onWorked: (now, _, last) => worked.push([now, last]),
    });
    browser.settle(0);
    [taken.length, worked.length, app.drawn] = [0, 0, 0];
    renderer.requestRender();
    way = true;
    browser.frame(1000);
    // Nobody has to ask again.
    expect([taken, app.drawn, browser.frames.size]).toEqual([[], 0, 1]);
    way = false;
    browser.frame(1004);
    expect([taken, app.drawn, browser.frames.size]).toEqual([[1004], 1, 0]);
    // The one after it is not so soon.
    renderer.requestRender();
    browser.frame(1008);
    expect(taken).toEqual([1004]);
    browser.frame(1021);
    expect(taken).toEqual([1004, 1021]);
    expect(worked).toEqual([
      [1000, true],
      [1004, true],
      [1021, true],
    ]);
    // An emptied canvas cannot wait.
    way = true;
    size(700, 500);
    for (const fit of browser.observers) fit();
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

  it('tells how long each frame took, and whether it was the last', async () => {
    let more = 0;
    const worked = vi.fn();
    const { renderer } = await started({
      onWorked: worked,
      onFrame: () => {
        browser.time += 3;
        if (more-- > 0) renderer.requestRender();
      },
    });
    worked.mockClear();
    more = 1;
    renderer.requestRender();
    browser.settle(1000);
    expect(worked.mock.calls.map(([now, ms, last]) => [Math.round(now), ms, last])).toEqual([
      [1017, 3, false],
      [1033, 3, true],
    ]);
    // A canvas that is drawn between two frames, because it has another size, is not one of them.
    size(800, 600);
    for (const fn of browser.observers) fn();
    expect(worked).toHaveBeenCalledTimes(2);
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
    let broken = false;
    const { renderer, app } = await started({
      onFailed,
      onFrame: () => {
        if (broken) throw new Error('a scene with a mistake');
      },
    });
    renderer.requestRender();
    browser.frame(100);
    broken = true;
    renderer.requestRender();
    browser.frame(117);
    expect([renderer.state, renderer.pixi, browser.frames.size]).toEqual(['failed', null, 0]);
    expect(onFailed).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledOnce();
    renderer.requestRender();
    expect(browser.frames.size).toBe(0);
    renderer.dispose();
    expect(app.destroyed).toBe(1);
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

  it('wait for a container that has none yet', async () => {
    size(0, 0);
    const { app } = await started();
    expect(app.options).toMatchObject({ width: 1, height: 1 });
    expect(app.drawn).toBe(0);
    size(300, 200);
    resized();
    expect([app.renderer.sizes, app.drawn]).toEqual([[[300, 200, 1]], 1]);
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

describe('a lost graphics context', () => {
  it('stops the drawing until it is back, then says that everything has to be baked again', async () => {
    const calls: string[] = [];
    let moving = false;
    const { renderer, app } = await started({
      onFrame: () => void (moving && renderer.requestRender()),
      onContextLost: () => calls.push('lost'),
      onContextRestored: () => calls.push(`restored, ${renderer.state}`),
    });
    moving = true;
    renderer.requestRender();
    // Without preventDefault the browser never gives the context back.
    expect(contextEvent(app, 'webglcontextlost').defaultPrevented).toBe(true);
    expect([renderer.state, renderer.pixi, browser.frames.size]).toEqual(['lost', null, 0]);
    renderer.requestRender();
    size(500, 400);
    for (const fn of browser.observers) fn();
    expect([app.drawn, browser.frames.size]).toEqual([1, 0]);
    contextEvent(app, 'webglcontextrestored');
    expect(calls).toEqual(['lost', 'restored, ready']);
    browser.frame(100);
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

  it('takes PixiJS down once, whenever it comes while PixiJS says that it has started', async () => {
    for (let steps = 0; steps < 8; steps++) {
      const { renderer, app } = create();
      app.succeed();
      for (let n = 0; n < steps; n++) await null;
      renderer.dispose();
      expect([steps, await renderer.ready, renderer.state]).toEqual([steps, expect.stringMatching(/^(ready|disposed)$/), 'disposed']);
      expect([steps, left(app)]).toEqual([steps, NOTHING]);
    }
  });

  it('ends the tries to start', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const log = vi.spyOn(console, 'error').mockReturnValue();
    const onFailed = vi.fn();
    contexts.offered = [];
    const { renderer, app } = create({ onFailed });
    await vi.advanceTimersByTimeAsync(100);
    renderer.dispose();
    contexts.offered = ['webgl2'];
    await vi.advanceTimersByTimeAsync(5000);
    expect(await renderer.ready).toBe('disposed');
    expect([contexts.asked.length, app.options, onFailed.mock.calls.length, log.mock.calls.length]).toEqual([1, {}, 0, 0]);
  });

  it('does not care any more whether PixiJS could have started', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onFailed = vi.fn();
    const { renderer, app } = create({ onFailed });
    renderer.dispose();
    app.refuse(new Error('too late'));
    await vi.advanceTimersByTimeAsync(500);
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

  it('leaves a second floor on the page alone', async () => {
    const early = create();
    const { renderer, app } = await started();
    early.renderer.dispose();
    early.app.succeed();
    await early.renderer.ready;
    expect(container.children).toHaveLength(1);
    renderer.requestRender();
    browser.frame(100);
    expect(app.drawn).toBe(2);
  });
});
