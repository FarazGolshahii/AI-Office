// The PixiJS host (plan P3.1, ADR-0028): one WebGL2 canvas in a container SolidJS never looks into,
// one loop that runs only while something moves, and a clean end at any moment, even before PixiJS
// has started. What is on the floor hangs below `stage`; this file knows nothing about it.

// Replaces the code PixiJS would generate with `eval`, which the app's policy forbids (ADR-0027).
import 'pixi.js/unsafe-eval';
import { Application, Ticker, type Container, type Renderer } from 'pixi.js';
import { FrameGate } from './frameGate';

/** Sharper than this costs memory that nobody sees. */
const MAX_RESOLUTION = 2;

export type RendererState = 'starting' | 'ready' | 'lost' | 'failed' | 'disposed';

export interface OfficeRendererOptions {
  /** WebGL2, unless a test asks for WebGPU. There is no silent fallback from one to the other. */
  preference?: 'webgl' | 'webgpu';
  /**
   * Before a frame is drawn, with the time it began (ms, never less than the last one). `false`
   * says that the picture is still the same: then it is not drawn again.
   */
  onFrame?: (now: number) => boolean | void;
  /**
   * Asked before each frame of the loop, with the time it began. `true` leaves the frame to the rest
   * of the page: the next one is taken instead, however soon that comes.
   */
  givesWay?: (now: number) => boolean;
  /**
   * The container's size in CSS px and the canvas px for each of them, before the first frame and
   * after every change.
   */
  onResize?: (width: number, height: number, resolution: number) => void;
  /** The graphics context is gone, and every texture with it. */
  onContextLost?: () => void;
  /** The context is back and empty: whatever was baked into textures has to be baked again. */
  onContextRestored?: () => void;
  /** PixiJS could not start, or a frame could not be drawn. The renderer does nothing more. */
  onFailed?: (error: unknown) => void;
  /**
   * After each frame of the loop: when it began, how many ms of the page's time it took, and
   * whether the loop rests now. It also rests in a frame that is left to others.
   */
  onWorked?: (now: number, ms: number, last: boolean) => void;
}

export interface OfficeRenderer {
  /** Settles once PixiJS runs, cannot run or is not wanted any more. Never rejects. */
  readonly ready: Promise<RendererState>;
  readonly state: RendererState;
  readonly stage: Container;
  /** PixiJS's own renderer, to bake textures with. Null unless the state is `ready`. */
  readonly pixi: Renderer | null;
  /**
   * Asks for one frame. Calls before the next frame count as one, and one during a frame asks for
   * another.
   */
  requestRender(): void;
  /** Gives everything back: listeners, observers, the loop, the canvas and its context. */
  dispose(): void;
}

/**
 * How often we try to start, and how many ms apart. When the browser's graphics process has crashed,
 * there is nothing to draw with for a moment, and then there is again.
 */
const TRIES = 3;
const PAUSE_MS = 500;

/**
 * PixiJS asks for WebGL once and takes the answer for the life of the page: after a "no" it could
 * never start again. And without WebGL2 it would quietly go on with the first WebGL, which has no
 * smooth edges for baked pictures. So we ask first, and PixiJS only when the answer is yes.
 */
function checkWebGL(): void {
  const context = document.createElement('canvas').getContext('webgl2', { stencil: true });
  if (!context) throw new Error('the browser offers no WebGL2');
  context.getExtension('WEBGL_lose_context')?.loseContext();
}

/** Puts an empty canvas into `container` and keeps it at the container's size. */
export function createOfficeRenderer(container: HTMLElement, options: OfficeRendererOptions = {}): OfficeRenderer {
  return new PixiHost(container, options);
}

class PixiHost implements OfficeRenderer {
  readonly ready: Promise<RendererState>;
  readonly stage: Container;
  state: RendererState = 'starting';
  private readonly app = new Application();
  private readonly gate = new FrameGate();
  private readonly observer = new ResizeObserver(() => this.fit());
  private density: { ratio: number; query: MediaQueryList } | null = null;
  /** PixiJS runs and has to be taken down again. */
  private up = false;
  private requested = false;
  private now = 0;
  private size = '';

  constructor(
    private readonly container: HTMLElement,
    private readonly options: OfficeRendererOptions,
  ) {
    this.stage = this.app.stage;
    this.ready = this.start(performance.now());
  }

  get pixi(): Renderer | null {
    return this.state === 'ready' ? this.app.renderer : null;
  }

  requestRender(): void {
    this.requested = true;
    this.wake();
  }

  dispose(): void {
    if (this.state === 'disposed') return;
    this.state = 'disposed';
    // PixiJS cannot be stopped while it starts. `start` takes it down as soon as it is up.
    if (this.up) this.destroy();
  }

  private async start(since: number): Promise<RendererState> {
    // PixiJS runs a second loop for its housekeeping. It would keep an idle office busy for good.
    Ticker.system.autoStart = false;
    Ticker.system.stop();
    for (let tries = 1; this.state === 'starting' && !this.up; tries++) {
      try {
        await this.open();
        // In the same breath as the look at `state` below: `dispose` leaves PixiJS to it until then.
        this.up = true;
      } catch (error) {
        if (tries < TRIES) await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
        else this.fail(error);
      }
    }
    if (this.state !== 'starting') {
      if (this.up) this.destroy();
      return this.state;
    }

    const { canvas, ticker } = this.app;
    ticker.remove(this.app.render, this.app);
    ticker.add(this.tick);
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    canvas.setAttribute('aria-hidden', 'true');
    this.container.append(canvas);
    this.state = 'ready';
    this.fit();
    this.observer.observe(this.container);
    this.wake();
    performance.measure('office-canvas:init', { start: since });
    return this.state;
  }

  /** Has PixiJS start, if there is anything it could draw with. */
  private async open(): Promise<void> {
    const { preference = 'webgl' } = this.options;
    if (preference === 'webgl') checkWebGL();
    await this.app.init({
      // As a list: given a plain string, PixiJS quietly takes another renderer instead.
      preference: [preference],
      width: this.container.clientWidth || 1,
      height: this.container.clientHeight || 1,
      antialias: true,
      resolution: resolution(),
      autoDensity: true,
      backgroundAlpha: 0,
      autoStart: false,
      sharedTicker: false,
      // Input and accessibility are the overlay's business: real buttons (plan P3.6).
      skipExtensionImports: true,
      // Textures belong to whoever made them. PixiJS would drop what was not drawn for a minute.
      gcActive: false,
    });
  }

  private destroy(): void {
    this.observer.disconnect();
    this.density?.query.removeEventListener('change', this.fit);
    this.app.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.app.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    // Destroying the renderer gives its context back, and all the graphics memory with it.
    this.app.destroy({ removeView: true, releaseGlobalResources: true }, { children: true });
  }

  /** Runs the loop if there is anything to draw and a context to draw it with. */
  private wake(): void {
    const { ticker } = this.app;
    if (this.state !== 'ready' || !this.requested || ticker.started) return;
    ticker.start();
    // PixiJS skips the first tick when the frame had begun before the call, as it has in every
    // pointer event: a drag would be drawn at 30 FPS.
    ticker.lastTime = -1;
  }

  private readonly tick = (ticker: Ticker): void => {
    // `lastTime` is still the one before: PixiJS moves it on after the listeners.
    const now = ticker.lastTime + ticker.elapsedMS;
    if (this.gate.open(now)) {
      const since = performance.now();
      const left = this.options.givesWay?.(now) ?? false;
      if (!left) {
        this.gate.pass(now);
        this.draw(now);
      }
      this.options.onWorked?.(now, performance.now() - since, left || !this.requested);
    }
    if (!this.requested) ticker.stop();
  };

  /** Draws the picture if it changed, and in any case onto a canvas that has just been emptied. */
  private draw(now: number, emptied = false): void {
    this.now = Math.max(this.now, now);
    this.requested = false;
    this.attempt(() => {
      const same = this.options.onFrame?.(this.now) === false;
      // Whoever was told about the frame may have ended all this.
      if (this.state === 'ready' && (emptied || !same)) this.app.render();
    });
  }

  /** Takes on the container's size and the screen's density. */
  private readonly fit = (): void => {
    const { clientWidth: width, clientHeight: height } = this.container;
    const density = resolution();
    this.watchDensity();
    const size = `${width} ${height} ${density}`;
    if (!width || !height || size === this.size) return;
    this.size = size;
    this.attempt(() => {
      this.app.renderer.resize(width, height, density);
      this.options.onResize?.(width, height, density);
    });
    // A canvas is empty after a change of size: draw before the browser shows it.
    if (this.state === 'ready') this.draw(performance.now(), true);
  };

  /** A window can move to a screen with another density without changing its size. */
  private watchDensity(): void {
    const ratio = window.devicePixelRatio;
    if (this.density?.ratio === ratio) return;
    this.density?.query.removeEventListener('change', this.fit);
    this.density = { ratio, query: window.matchMedia(`(resolution: ${ratio}dppx)`) };
    this.density.query.addEventListener('change', this.fit);
  }

  private readonly onLost = (event: Event): void => {
    // The browser gives a context back only when asked to. PixiJS asks too, for its own sake.
    event.preventDefault();
    if (this.state !== 'ready') return;
    this.state = 'lost';
    this.app.ticker.stop();
    this.attempt(() => this.options.onContextLost?.());
  };

  private readonly onRestored = (): void => {
    if (this.state !== 'lost') return;
    this.state = 'ready';
    this.attempt(() => this.options.onContextRestored?.());
    this.requestRender();
  };

  /** Runs a step that calls into the scene. An error in there ends the drawing, not the app. */
  private attempt(step: () => void): void {
    try {
      step();
    } catch (error) {
      this.fail(error);
    }
  }

  private fail(error: unknown): void {
    if (this.state === 'disposed') return;
    console.error('[office] the floor cannot be drawn', error);
    this.state = 'failed';
    if (this.up) this.app.ticker.stop();
    this.options.onFailed?.(error);
  }
}

const resolution = (): number => Math.min(window.devicePixelRatio || 1, MAX_RESOLUTION);
