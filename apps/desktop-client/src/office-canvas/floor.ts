// The office floor as its host sees it (plan P3): a canvas that shows the model it was given last, as
// a room or as a plan of it. The host turns changes of the office into `update` calls and never runs
// per frame; what moves in between is worked out here.

import { Container } from 'pixi.js';
import type { WalkInfo } from '../data/state';
import { frameClaimed } from '../lib/frames';
import type { Camera } from './camera';
import type { FloorModel } from './floorModel';
import { diffLayout, REFIT_MS } from './growth';
import type { Walker } from './pathfinding/walker';
import { PERSPECTIVES } from './perspective';
import { createOfficeRenderer, type OfficeRenderer, type OfficeRendererOptions, type RendererState } from './renderer';
import { BAKE_MS } from './scene/bake';
import { DynamicScene } from './scene/dynamicScene';
import { PlanScene } from './scene/planScene';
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
  /** How long people take for a step, from tile to tile, if not as long as the office reckons with. */
  walkMsPerTile?: number;
  /** The office's clock, which events carry the time of. `Date.now` unless a test has another. */
  clock?: () => number;
}

export interface FloorView {
  readonly state: RendererState;
  /** How often the room was built. */
  readonly builds: number;
  /**
   * Whether a change of the room is still being baked. Until it is ready the old one is shown. The
   * plan has nothing to wait for.
   */
  readonly pending: boolean;
  /** The office as it is on the canvas. Null before there is any. */
  readonly model: FloorModel | null;
  /** Shows this from now on. */
  update(model: FloorModel): void;
  /** Somebody brings a colleague something: they walk there and back. */
  walk(walk: WalkInfo): void;
  /** The office was read afresh, and that knows of no walks: whoever is on their way goes home. */
  stopWalks(): void;
  /** Somebody who is on their way. Everybody else is at their own place. */
  walker(agentId: string): Walker | undefined;
  /** How bright the beacon of somebody who is stuck is in the last frame, 0 … 1. */
  beacon(agentId: string): number;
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
  /**
   * The room with everybody in it. It goes on under the plan, so that one frame is enough to come
   * back to it.
   */
  private readonly room = this.world.addChild(new Container());
  private readonly scene = new StaticScene();
  private readonly signals: Signals;
  private readonly people: DynamicScene;
  private readonly plan = new PlanScene();
  private readonly telemetry = COUNTING ? new Telemetry(() => this.scene.bytes) : null;
  /** Asks for every frame there is. */
  private readonly ticker = new SignalTicker(() => this.renderer.requestRender());
  /** What to show. It may be ahead of what is shown, by a wing that is still to be built. */
  private wanted: FloorModel | null = null;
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
    const { preference, onState, clock, camera, walkMsPerTile } = options;
    this.camera = camera;
    this.clock = clock ?? Date.now;
    this.signals = new Signals(this.clock());
    this.people = new DynamicScene(this.scene.prints, this.signals, walkMsPerTile);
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
        // The canvas is empty now. The room is back once it has been baked, and until then nothing is
        // to be seen of what is painted without a picture. The plan is back with the next frame.
        this.room.renderable = false;
        this.changed ||= this.plan.node.visible;
        changed();
      },
      onFailed: changed,
      onWorked: this.telemetry ? (now, ms, last) => this.telemetry?.frame(now, ms, last) : undefined,
    });
    this.room.addChild(this.scene.back, this.people.marks, this.people.standing);
    this.world.addChild(this.plan.node);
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
    return this.wanted?.perspective !== 'plan' && this.scene.pending;
  }

  get model(): FloorModel | null {
    return this.shown;
  }

  /** Nothing will ever be drawn again. */
  private get over(): boolean {
    return this.state === 'disposed' || this.state === 'failed';
  }

  update(model: FloorModel): void {
    if (this.over) return;
    this.wanted = model;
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

  beacon(agentId: string): number {
    return this.signals.beacon(agentId);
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
    if (this.wanted) this.scene.setScene(this.wanted.layout, this.wanted.mode, this.density);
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
      this.room.renderable = true;
      changed ||= this.room.visible;
    }
    const before = this.time;
    const time = this.tell();
    // The same office at the same moment is the same picture, and so is a later moment at which
    // nothing is due.
    const due = time !== before && time >= this.due;
    if (this.news && this.wanted && !this.pending) {
      // Not before their room is there: a new wing comes with its desks.
      this.news = false;
      this.show(this.wanted, time);
    }
    changed = this.camera.tick(now) || changed;
    if (this.room.visible) {
      changed ||= due;
      const signals = this.signals.update(time);
      this.still = this.people.update(time, this.news);
      this.due = Math.min(signals, this.still);
      this.scene.setBrightness(this.signals.leds);
      this.scene.prints.setScale(this.camera.scale * this.density);
      this.telemetry?.look(this.people);
    } else {
      // Nothing pulses in the plan. Beacons blink and people walk in it, but not on the canvas: that is
      // for whoever hears of this frame.
      this.still = this.people.pass(time);
      this.due = Math.min(this.signals.blink(time), this.still);
      changed = this.plan.update(this.people.walkers, (desk) => this.people.arrived(desk)) || changed;
    }
    this.telemetry?.follow(this.people.walkers, time);
    this.world.position.set(this.camera.x, this.camera.y);
    this.world.scale.set(this.camera.scale);
    this.ticker.next(this.scene.pending || this.camera.moving ? 0 : this.due - time);
    this.options.onFrame?.(this);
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
   * new wing. The first floor plan is simply there, and so is the other way to look at it.
   */
  private show(model: FloorModel, time: number): void {
    const { layout, perspective } = model;
    const change = this.shown ? diffLayout(this.shown.layout, layout) : undefined;
    this.shown = model;
    this.signals.show(model, time);
    this.people.show(model, time, change);
    this.plan.node.visible = perspective === 'plan';
    this.room.visible = !this.plan.node.visible;
    if (this.plan.node.visible) this.plan.show(model);
    const { projection, bounds } = PERSPECTIVES[perspective];
    this.camera.setFloor(bounds(layout.tiles_w, layout.tiles_h), change?.resized ? REFIT_MS : 0, projection);
  }
}
