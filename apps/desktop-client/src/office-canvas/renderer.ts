// The PixiJS host (plan P3.1, ADR-0028): one WebGL2 canvas in a container SolidJS never looks into,
// one loop that runs only while something moves, and a clean end at any moment, even before PixiJS
// has started. What is on the floor hangs below `stage`; this file knows nothing about it.

// Replaces the code PixiJS would generate with `eval`, which the app's policy forbids (ADR-0027).
import 'pixi.js/unsafe-eval';
import { Application, Ticker, type Container, type Renderer } from 'pixi.js';
import { FrameGate } from './frameGate';

/** Sharper than this costs memory that nobody sees. */
const MAX_RESOLUTION = 2;
/** Hard ceiling on backing-store edge length to protect VRAM and avoid GL_OUT_OF_MEMORY. */
const MAX_BACKING_PX = 4096;
/** Active initialized PixiJS hosts; global resource pools are released only when the last exits. */
let liveHosts = 0;

interface GlLike {
  readonly MAX_RENDERBUFFER_SIZE: number;
  readonly MAX_TEXTURE_SIZE: number;
  getParameter?(pname: number): unknown;
  isContextLost?(): boolean;
}

interface GlContextLike {
  readonly webGLVersion?: number;
  readonly isLost?: boolean;
  readonly gl?: GlLike;
}

export type RendererState = 'starting' | 'ready' | 'lost' | 'failed' | 'disposed';

export interface OfficeRendererOptions {
  /** WebGL2, unless a test asks for WebGPU. There is no silent fallback from one to the other. */
  preference?: 'webgl' | 'webgpu';
  /**
   * Before a frame is drawn, with the time it began (ms, never less than the last one). `false`
   * says that the picture is still the same: then it is not drawn again.
   */
  onFrame?: (now: number) => boolean | void;
  /** The container's size in CSS px and the canvas px for each of them, before the first frame and after every change. */
  onResize?: (width: number, height: number, resolution: number) => void;
  /** The graphics context is gone, and every texture with it. */
  onContextLost?: () => void;
  /** The context is back and empty: whatever was baked into textures has to be baked again. */
  onContextRestored?: () => void;
  /** PixiJS could not start, or a frame could not be drawn. The renderer does nothing more. */
  onFailed?: (error: unknown) => void;
}

export interface OfficeRenderer {
  /** Settles once PixiJS runs, cannot run or is not wanted any more. Never rejects. */
  readonly ready: Promise<RendererState>;
  readonly state: RendererState;
  readonly stage: Container;
  /** PixiJS's own renderer, to bake textures with. Null unless the state is `ready`. */
  readonly pixi: Renderer | null;
  /** Asks for one frame. Calls before the next frame count as one, and one during a frame asks for another. */
  requestRender(): void;
  /** Asks for frame after frame until it is switched off. */
  setAnimating(on: boolean): void;
  /** Gives everything back: listeners, observers, the loop, the canvas and its context. */
  dispose(): void;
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
  private animating = false;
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
    if (this.state === 'failed' || this.state === 'disposed') return;
    this.requested = true;
    this.wake();
  }

  setAnimating(on: boolean): void {
    this.animating = on;
    if (on) {
      this.wake();
    } else if (!this.requested && this.up && this.app.ticker) {
      this.app.ticker.stop();
    }
  }

  dispose(): void {
    if (this.state === 'disposed') return;
    this.state = 'disposed';
    // PixiJS cannot be stopped while it starts. `start` takes it down as soon as it is up.
    if (this.up) this.destroy();
  }

  private async start(since: number): Promise<RendererState> {
    // PixiJS runs background loops for housekeeping and shared animations. Stop both so idle costs 0 rAFs.
    Ticker.system.autoStart = false;
    Ticker.system.stop();
    Ticker.shared.autoStart = false;
    Ticker.shared.stop();
    try {
      await this.app.init({
        // As a list: given a plain string, PixiJS quietly takes another renderer instead.
        preference: [this.options.preference ?? 'webgl'],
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
    } catch (error) {
      this.fail(error);
      return this.state;
    }
    this.up = true;
    liveHosts++;
    if (this.state !== 'starting') {
      this.destroy();
      return this.state;
    }

    const preference = this.options.preference ?? 'webgl';
    const ctx = this.glContext();
    if (preference === 'webgl') {
      const gl = ctx?.gl;
      const isWebGL2 =
        ctx?.webGLVersion === 2 ||
        (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext);
      if (!isWebGL2) {
        this.destroy();
        this.fail(new Error('WebGL2 is required'));
        return this.state;
      }
    }

    const { canvas, ticker } = this.app;
    ticker.remove(this.app.render, this.app);
    ticker.add(this.tick);
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    canvas.setAttribute('aria-hidden', 'true');
    this.container.append(canvas);
    this.observer.observe(this.container);

    if (ctx?.isLost || ctx?.gl?.isContextLost?.()) {
      this.state = 'lost';
      this.attempt(() => this.options.onContextLost?.());
      return this.state;
    }

    this.state = 'ready';
    this.fit();
    if (this.state === 'ready') {
      this.wake();
      performance.measure('office-canvas:init', { start: since });
    }
    return this.state;
  }

  private glContext(): GlContextLike | undefined {
    const renderer = this.app.renderer as unknown as { context?: GlContextLike } | undefined;
    return renderer?.context;
  }

  private maxBackingDim(): number {
    const gl = this.glContext()?.gl;
    if (!gl || typeof gl.getParameter !== 'function') return MAX_BACKING_PX;
    const getParameter = gl.getParameter;
    const param = (pname: number): number => {
      const value = Number(getParameter.call(gl, pname));
      return Number.isFinite(value) && value > 0 ? value : MAX_BACKING_PX;
    };
    return Math.min(param(gl.MAX_RENDERBUFFER_SIZE), param(gl.MAX_TEXTURE_SIZE), MAX_BACKING_PX);
  }

  private detach(): void {
    this.observer.disconnect();
    this.density?.query.removeEventListener('change', this.fit);
    this.density = null;
    if (this.up) {
      this.app.canvas.removeEventListener('webglcontextlost', this.onLost);
      this.app.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    }
  }

  private destroy(): void {
    if (!this.up) return;
    this.detach();
    this.up = false;
    liveHosts = Math.max(0, liveHosts - 1);
    // Destroy owned GraphicsContexts and textures too; release global pools only for the last live host.
    this.app.destroy(
      { removeView: true, releaseGlobalResources: liveHosts === 0 },
      { children: true, context: true, texture: true, textureSource: true },
    );
  }

  /** Runs the loop if there is anything to draw and a context to draw it with. */
  private wake(): void {
    if (this.state !== 'ready' || !this.size || !(this.animating || this.requested)) return;
    const { ticker } = this.app;
    if (ticker.started) return;
    ticker.start();
    // PixiJS skips the first tick when the frame had begun before the call, as it has in every
    // pointer event: a drag would be drawn at 30 FPS.
    ticker.lastTime = -1;
  }

  private readonly tick = (ticker: Ticker): void => {
    // `lastTime` is still the one before: PixiJS moves it on after the listeners.
    const now = ticker.lastTime + ticker.elapsedMS;
    if (this.gate.pass(now)) this.draw(now);
    if (!this.animating && !this.requested) ticker.stop();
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

  /** Takes on the container's size and the screen's density. Returns whether a frame was drawn. */
  private readonly fit = (): boolean => {
    if (this.state !== 'ready') return false;
    const { clientWidth: rawW, clientHeight: rawH } = this.container;
    this.watchDensity();
    if (!rawW || !rawH) return false;
    const limit = this.maxBackingDim();
    const width = Math.min(rawW, limit);
    const height = Math.min(rawH, limit);
    const maxSide = Math.max(width, height);
    let density = Math.min(resolution(), limit / maxSide);
    if (Math.ceil(width * density) > limit || Math.ceil(height * density) > limit) {
      density = Math.min(density, (limit - 1e-6) / maxSide);
    }
    const size = `${width} ${height} ${density}`;
    if (size === this.size) return false;
    this.size = size;
    this.attempt(() => {
      this.app.renderer.resize(width, height, density);
      this.options.onResize?.(width, height, density);
    });
    // A canvas is empty after a change of size: draw before the browser shows it.
    if (this.state !== 'ready') return false;
    this.draw(performance.now(), true);
    if (this.state === 'ready' && this.animating) this.wake();
    return true;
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
    this.requested = false;
    this.attempt(() => this.options.onContextLost?.());
  };

  private readonly onRestored = (): void => {
    if (this.state !== 'lost') return;
    this.state = 'ready';
    this.size = '';
    this.attempt(() => this.options.onContextRestored?.());
    if (this.state !== 'ready') return;
    if (!this.fit()) this.requestRender();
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
    if (this.state === 'disposed' || this.state === 'failed') return;
    console.error('[office] the floor cannot be drawn', error);
    this.state = 'failed';
    this.requested = false;
    this.animating = false;
    if (this.up) this.app.ticker?.stop();
    this.detach();
    this.options.onFailed?.(error);
  }
}

const resolution = (): number => Math.min(window.devicePixelRatio || 1, MAX_RESOLUTION);
