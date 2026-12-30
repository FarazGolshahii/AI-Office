// The office floor as its host sees it (plan P3): a canvas that shows the model it was given last.
// The host turns changes of the office into `update` calls and never runs per frame; what moves in
// between is worked out here.

import { Container } from 'pixi.js';
import { Camera } from './camera';
import type { FloorModel } from './floorModel';
import { floorBounds } from './projection';
import { createOfficeRenderer, type OfficeRenderer, type OfficeRendererOptions, type RendererState } from './renderer';
import { BAKE_MS } from './scene/bake';
import { StaticScene } from './scene/staticScene';

export interface FloorOptions extends Pick<OfficeRendererOptions, 'preference'> {
  /** The canvas started, lost its graphics context, got it back or failed. */
  onState?: (state: RendererState) => void;
  /** At the end of a frame's work, just before it is drawn. */
  onFrame?: (floor: FloorView) => void;
}

export interface FloorView {
  readonly state: RendererState;
  /** How often the room was built. */
  readonly builds: number;
  /** Whether a change of the room is still being baked. Until it is ready the old one is shown. */
  readonly pending: boolean;
  /** Shows this from now on. */
  update(model: FloorModel): void;
  /** Moves the camera, and draws if that changed anything. Passes on what the camera answered. */
  look(move: (camera: Camera) => boolean): boolean;
  /** Draws frame after frame until it is switched off. */
  setAnimating(on: boolean): void;
  /** Gives everything back. Calls after it do nothing. */
  dispose(): void;
}

/** Puts the floor into `container`. It appears with the first `update`. */
export function createFloor(container: HTMLElement, options: FloorOptions = {}): FloorView {
  return new Floor(container, options);
}

class Floor implements FloorView {
  private readonly renderer: OfficeRenderer;
  private readonly camera = new Camera();
  /** A render group: when only the camera moves, nothing on the floor is sent to the graphics card again. */
  private readonly world = new Container({ isRenderGroup: true });
  private readonly scene = new StaticScene();
  /** Everything people can walk around, the farthest first. */
  private readonly standing = new Container();
  private model: FloorModel | null = null;
  private density = 1;
  /** Which build of the room is on the floor. */
  private arranged = 0;

  constructor(
    container: HTMLElement,
    private readonly options: FloorOptions,
  ) {
    const { preference, onState } = options;
    const changed = () => onState?.(this.state);
    this.renderer = createOfficeRenderer(container, {
      preference,
      onFrame: (now) => this.frame(now),
      onResize: (width, height, density) => {
        this.camera.resize(width, height);
        this.density = density;
        this.setScene();
      },
      onContextLost: () => {
        this.scene.contextLost();
        changed();
      },
      onContextRestored: () => {
        this.scene.contextRestored();
        changed();
      },
      onFailed: () => {
        this.scene.destroy();
        changed();
      },
    });
    this.world.addChild(this.scene.back, this.standing);
    this.renderer.stage.addChild(this.world);
    void this.renderer.ready.then(() => this.state === 'ready' && changed());
  }

  get state(): RendererState {
    return this.renderer.state;
  }

  get builds(): number {
    return this.scene.builds;
  }

  get pending(): boolean {
    return this.scene.pending;
  }

  update(model: FloorModel): void {
    if (this.state === 'disposed') return;
    this.model = model;
    const sceneChanged = this.setScene();
    const boardChanged = this.scene.setBoard(model.board);
    const racksChanged = this.scene.setRunners(model.runnersBusy);
    if (sceneChanged || boardChanged || racksChanged || this.scene.pending) {
      this.renderer.requestRender();
    }
  }

  look(move: (camera: Camera) => boolean): boolean {
    if (this.state === 'disposed' || !move(this.camera)) return false;
    this.renderer.requestRender();
    return true;
  }

  setAnimating(on: boolean): void {
    if (this.state === 'disposed') return;
    this.renderer.setAnimating(on);
  }

  dispose(): void {
    if (this.state === 'disposed') return;
    this.scene.destroy();
    this.renderer.dispose();
  }

  private setScene(): boolean {
    return this.model ? this.scene.setScene(this.model.layout, this.model.mode, this.density) : false;
  }

  private frame(now: number): void {
    this.camera.tick(now);
    const { pixi } = this.renderer;
    if (pixi) this.scene.step(pixi, BAKE_MS);
    if (this.arranged !== this.scene.builds) this.arrange();
    this.scene.setScale(this.camera.scale * this.density);
    this.world.position.set(this.camera.x, this.camera.y);
    this.world.scale.set(this.camera.scale);
    if (this.scene.pending || this.camera.moving) this.renderer.requestRender();
    this.options.onFrame?.(this);
  }

  /** The room was built: its furniture takes its place, and the view fits the floor's new size. */
  private arrange(): void {
    this.arranged = this.scene.builds;
    const nodes = [...this.scene.standing].sort((a, b) => a.k - b.k).map((s) => s.node);
    if (nodes.length) this.standing.addChild(...nodes);
    if (this.model) this.camera.setFloor(floorBounds(this.model.layout.tiles_w, this.model.layout.tiles_h));
  }
}
