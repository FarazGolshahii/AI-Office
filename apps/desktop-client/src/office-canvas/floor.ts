// The office floor as its host sees it (plan P3): a canvas that shows the model it was given last.
// The host turns changes of the office into `update` calls and never runs per frame; what moves in
// between is worked out here.

import { Container } from 'pixi.js';
import type { WalkInfo } from '../data/state';
import { frameClaimed } from '../lib/frames';
import type { FloorLayout } from '../protocol';
import type { Camera } from './camera';
import type { FloorModel } from './floorModel';
import { diffLayout, REFIT_MS } from './growth';
import type { Walker } from './pathfinding/walker';
import { floorBounds } from './projection';
import { createOfficeRenderer, type OfficeRenderer, type OfficeRendererOptions, type RendererState } from './renderer';
import { BAKE_MS } from './scene/bake';
import { DynamicScene } from './scene/dynamicScene';
import { StaticScene } from './scene/staticScene';
import { Signals, SignalTicker } from './signals';
import { Telemetry } from './telemetry';

declare global {
  /** What the floor on this page has done so far, in builds that count it. */
  var __officeFloor: Telemetry | undefined;
}

/** Development and diagnostic builds only: TC-UI-02 (scripts/tc-ui-02.mjs) reads what is counted. */
const COUNTING = import.meta.env.DEV || import.meta.env.VITE_OFFICE_DIAGNOSTICS === '1';

/**
 * Events carry the time of this machine's own clock, in ms. If it falls back by more than this,
 * somebody has set it.
 */
const CLOCK_SET = 1000;

export interface FloorOptions extends Pick<OfficeRendererOptions, 'preference'> {
  /** Where the floor is on the screen. What lies over the canvas follows the same camera. */
  camera: Camera;
  /** The canvas started, lost its graphics context, got it back or failed. */
  onState?: (state: RendererState) => void;
  /**
   * At the end of each frame's work. Then the frame is drawn, if anything on the floor has changed.
   */
  onFrame?: (floor: FloorView) => void;
  /** The office's clock, which events carry the time of. `Date.now` unless a test has another. */
  clock?: () => number;
}

export interface FloorView {
  readonly state: RendererState;
  /** How often the room was built. */
  readonly builds: number;
  /** Whether a change of the room is still being baked. Until it is ready the old one is shown. */
  readonly pending: boolean;
  /** The floor plan that is on the canvas, with its desks and people. Null before there is any. */
  readonly layout: FloorLayout | null;
  /** Shows this from now on. */
  update(model: FloorModel): void;
  /** Somebody brings a colleague something: they walk there and back. */
  walk(walk: WalkInfo): void;
  /** The office was read afresh, and that knows of no walks: whoever is on their way goes home. */
  stopWalks(): void;
  /** Somebody who is on their way. Everybody else is at their own place. */
  walker(agentId: string): Walker | undefined;
  /** Moves the camera, and draws if that changed anything. Passes on what the camera answered. */
  look(move: (camera: Camera) => boolean): boolean;
  /** Gives everything back. Calls after it do nothing. */
  dispose(): void;
}

/** Puts the floor into `container`. It appears with the first `update`. */
export function createFloor(container: HTMLElement, options: FloorOptions): FloorView {
  return new Floor(container, options);
}

class Floor implements FloorView {
  private readonly renderer: OfficeRenderer;
  private readonly camera: Camera;
  /**
   * A render group: when only the camera moves, nothing on the floor is sent to the graphics card
   * again.
   */
  private readonly world = new Container({ isRenderGroup: true });
  private readonly scene = new StaticScene();
  private readonly signals = new Signals();
  private readonly people = new DynamicScene(this.scene.prints, this.signals);
  private readonly telemetry = COUNTING ? new Telemetry(() => this.scene.bytes) : null;
  /** Asks for every frame there is. */
  private readonly ticker = new SignalTicker(() => this.renderer.requestRender());
  private model: FloorModel | null = null;
  /**
   * What desks and people show. The model may be ahead of it, by a wing that is still to be built.
   */
  private shown: FloorModel | null = null;
  /** Whether desks and people have yet to hear of a change. */
  private news = false;
  /** Whether the next frame has something new to show, whatever the time is. */
  private changed = false;
  private readonly clock: () => number;
  private time = 0;
  /** Until when the picture stays as it is, if nothing happens, and until when nobody moves. */
  private due = Infinity;
  private still = Infinity;
  /** Whether the last frame was left to somebody else. */
  private waited = false;
  private density = 1;
  /** Which build of the room is on the floor. */
  private arranged = 0;

  constructor(
    container: HTMLElement,
    private readonly options: FloorOptions,
  ) {
    const { preference, onState, clock, camera } = options;
    this.camera = camera;
    this.clock = clock ?? Date.now;
    const changed = () => onState?.(this.state);
    this.renderer = createOfficeRenderer(container, {
      preference,
      onFrame: (now) => this.frame(now),
      givesWay: (now) => this.givesWay(now),
      onResize: (width, height, density) => {
        this.camera.resize(width, height);
        this.density = density;
        this.setScene();
      },
      onContextLost: changed,
      onContextRestored: () => {
        this.scene.contextRestored();
        changed();
      },
      onFailed: changed,
      onWorked: this.telemetry ? (now, ms, last) => this.telemetry?.frame(now, ms, last) : undefined,
    });
    this.world.addChild(this.scene.back, this.people.marks, this.people.standing);
    this.renderer.stage.addChild(this.world);
    void this.renderer.ready.then((state) => state === 'ready' && changed());
    if (this.telemetry) globalThis.__officeFloor = this.telemetry;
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

  get layout(): FloorLayout | null {
    return this.shown?.layout ?? null;
  }

  /** Nothing will ever be drawn again. */
  private get over(): boolean {
    return this.state === 'disposed' || this.state === 'failed';
  }

  update(model: FloorModel): void {
    if (this.over) return;
    this.model = model;
    this.news = true;
    this.setScene();
    this.scene.setBoard(model.board);
    this.scene.setRunners(model.runnersBusy);
    this.redraw();
  }

  walk(walk: WalkInfo): void {
    if (this.over) return;
    this.people.walk(walk);
    // Looks at everyone again before they set out: whoever is paused or stuck stays where they are.
    this.news = true;
    this.redraw();
  }

  stopWalks(): void {
    if (this.over) return;
    this.people.stopWalks(this.tell());
    this.redraw();
  }

  walker(agentId: string): Walker | undefined {
    return this.people.walker(agentId);
  }

  look(move: (camera: Camera) => boolean): boolean {
    if (this.over || !move(this.camera)) return false;
    this.redraw();
    return true;
  }

  dispose(): void {
    if (this.state === 'disposed') return;
    this.ticker.next(Infinity);
    if (this.telemetry && globalThis.__officeFloor === this.telemetry) globalThis.__officeFloor = undefined;
    // Everything on the stage goes with it. The baked pages are not on it.
    this.scene.destroy();
    this.renderer.dispose();
  }

  private setScene(): void {
    if (this.model) this.scene.setScene(this.model.layout, this.model.mode, this.density);
  }

  private redraw(): void {
    this.changed = true;
    this.ticker.next(0);
  }

  /**
   * Whether to leave this frame to a part of the page that needs all of it (TC-UI-01). What pulses
   * or blinks can wait for the next one, and so can the baking of a new room. News, people on their
   * way and a moving camera do not wait, and nothing waits twice.
   */
  private givesWay(now: number): boolean {
    this.waited = !this.waited && !this.changed && !this.camera.moving && this.clock() < this.still && frameClaimed(now);
    return this.waited;
  }

  /** Works out what the floor looks like now. False if that is what it looked like before. */
  private frame(now: number): boolean {
    let { changed } = this;
    this.changed = false;
    const { pixi } = this.renderer;
    if (pixi) this.scene.step(pixi, BAKE_MS);
    if (this.arranged !== this.scene.builds) {
      // The room was built: its furniture takes its place.
      this.arranged = this.scene.builds;
      this.people.furnish(this.scene.standing);
      changed = true;
    }
    const before = this.time;
    const time = this.tell();
    // The same office at the same moment is the same picture, and so is a later moment at which
    // nothing is due.
    changed ||= time !== before && time >= this.due;
    if (this.news && this.model && !this.scene.pending) {
      // Not before their room is there: a new wing comes with its desks.
      this.news = false;
      this.show(this.model, time);
    }
    changed = this.camera.tick(now) || changed;
    const signals = this.signals.update(time);
    this.still = this.people.update(time);
    this.due = Math.min(signals, this.still);
    this.scene.setBrightness(this.signals.leds);
    this.scene.prints.setScale(this.camera.scale * this.density);
    this.world.position.set(this.camera.x, this.camera.y);
    this.world.scale.set(this.camera.scale);
    this.ticker.next(this.scene.pending || this.camera.moving ? 0 : this.due - time);
    this.options.onFrame?.(this);
    this.telemetry?.look(this.people);
    return changed;
  }

  /**
   * The time on the office's clock. It never runs back, unless somebody sets the clock: then
   * everybody goes home.
   */
  private tell(): number {
    const now = this.clock();
    if (now < this.time - CLOCK_SET) {
      this.people.stopWalks(now);
      this.time = now;
      this.due = now;
    }
    this.time = Math.max(this.time, now);
    return this.time;
  }

  /**
   * Desks and people as they are now. What came since the last time comes in, and the view fits a
   * new wing. The first floor plan is simply there.
   */
  private show(model: FloorModel, time: number): void {
    const { layout } = model;
    const change = this.shown ? diffLayout(this.shown.layout, layout) : undefined;
    this.shown = model;
    this.signals.show(model, time);
    this.people.show(model, time, change);
    this.camera.setFloor(floorBounds(layout.tiles_w, layout.tiles_h), change?.resized ? REFIT_MS : 0);
  }
}
