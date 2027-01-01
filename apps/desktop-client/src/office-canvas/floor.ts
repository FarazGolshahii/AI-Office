// The office floor as its host sees it (plan P3): a canvas that shows the model it was given last.
// The host turns changes of the office into `update` calls and never runs per frame; what moves in
// between is worked out here.

import { Container } from 'pixi.js';
import type { WalkInfo } from '../data/state';
import { Camera } from './camera';
import type { FloorModel } from './floorModel';
import { floorBounds } from './projection';
import { createOfficeRenderer, type OfficeRenderer, type OfficeRendererOptions, type RendererState } from './renderer';
import { BAKE_MS } from './scene/bake';
import { DynamicScene } from './scene/dynamicScene';
import { normalizeRunners } from './scene/racks';
import { StaticScene } from './scene/staticScene';
import { Signals } from './signals';
import { SignalTicker } from './signalTicker';

/** Events carry the time of this machine's own clock, in ms. If it falls back by more than this, somebody has set it. */
const CLOCK_SET = 1000;

export interface FloorOptions extends Pick<OfficeRendererOptions, 'preference'> {
  /** The canvas started, lost its graphics context, got it back or failed. */
  onState?: (state: RendererState) => void;
  /** At the end of each frame's work. Then the frame is drawn, if anything on the floor has changed. */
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
  /** Shows this from now on. */
  update(model: FloorModel): void;
  /** Somebody brings a colleague something: they walk there and back. */
  walk(walk: WalkInfo): void;
  /** The office was read afresh, and that knows of no walks: whoever is on their way goes home. */
  stopWalks(): void;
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
  private readonly signals = new Signals();
  private readonly people = new DynamicScene(this.scene.prints, this.signals);
  /** Asks for every frame there is. */
  private readonly ticker = new SignalTicker(() => this.renderer.requestRender());
  private model: FloorModel | null = null;
  /** Whether desks and people have yet to hear of a change. */
  private news = false;
  /** Whether the next frame has something new to show, whatever the time is. */
  private changed = false;
  private animating = false;
  private readonly clock: () => number;
  private time = 0;
  /** Until when the picture stays as it is, if nothing happens. */
  private due = Infinity;
  private density = 1;
  /** Which build of the room is on the floor. */
  private arranged = 0;

  constructor(
    container: HTMLElement,
    private readonly options: FloorOptions,
  ) {
    const { preference, onState, clock } = options;
    this.clock = clock ?? Date.now;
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
        this.ticker.next(Infinity);
        this.scene.contextLost();
        this.people.furnish([]);
        this.people.setVisible(false);
        this.news = true;
        changed();
      },
      onContextRestored: () => {
        this.scene.contextRestored();
        this.people.furnish([]);
        this.people.setVisible(false);
        this.news = true;
        changed();
      },
      onFailed: () => {
        this.ticker.next(Infinity);
        this.scene.destroy();
        this.people.destroy();
        changed();
      },
    });
    this.world.addChild(this.scene.back, this.people.marks, this.people.standing);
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
    const prev = this.model;
    this.model = model;
    const sceneChanged = this.setScene();
    const boardChanged = this.scene.setBoard(model.board);
    const racksChanged = this.scene.setRunners(model.runnersBusy);
    const runnersChanged = prev !== null && normalizeRunners(prev.runnersBusy) !== normalizeRunners(model.runnersBusy);
    const dynamicChanged = sceneChanged || !sameDynamic(prev, model);
    if (dynamicChanged || racksChanged || runnersChanged) this.news = true;
    if (sceneChanged || boardChanged || racksChanged || dynamicChanged || this.scene.pending) {
      this.redraw();
    }
  }

  walk(walk: WalkInfo): void {
    if (this.state === 'disposed') return;
    this.people.walk(walk);
    // Looks at everyone again before they set out: whoever is paused or stuck stays where they are.
    this.news = true;
    this.redraw();
  }

  stopWalks(): void {
    if (this.state === 'disposed') return;
    this.people.stopWalks(this.tell());
    this.redraw();
  }

  look(move: (camera: Camera) => boolean): boolean {
    if (this.state === 'disposed' || !move(this.camera)) return false;
    this.redraw();
    return true;
  }

  setAnimating(on: boolean): void {
    if (this.state === 'disposed') return;
    this.animating = on;
    this.renderer.setAnimating(on);
    if (on) {
      this.ticker.next(Infinity);
    } else if (this.state === 'ready' && !this.scene.pending && !this.camera.moving && Number.isFinite(this.due)) {
      this.schedule(this.due - this.time);
    }
  }

  dispose(): void {
    if (this.state === 'disposed') return;
    this.ticker.next(Infinity);
    this.scene.destroy();
    this.people.destroy();
    this.renderer.dispose();
  }

  private setScene(): boolean {
    return this.model ? this.scene.setScene(this.model.layout, this.model.mode, this.density) : false;
  }

  private schedule(wait: number): void {
    // Remainders within one 60 Hz frame hand straight to rAF instead of cascading short timers on early OS wakes.
    this.ticker.next(wait > 0 && wait <= 16 ? 0 : wait);
  }

  private redraw(): void {
    this.changed = true;
    this.ticker.next(0);
  }

  /** Works out what the floor looks like now. False if that is what it looked like before. */
  private frame(now: number): boolean {
    let changed = this.camera.tick(now) || this.changed || this.animating;
    this.changed = false;
    const { pixi } = this.renderer;
    if (pixi) this.scene.step(pixi, BAKE_MS);
    if (this.arranged !== this.scene.builds) {
      this.arrange();
      changed = true;
    }
    const before = this.time;
    const time = this.tell();
    // The same office at the same moment is the same picture, and so is a later moment at which nothing is due.
    changed ||= time !== before && time >= this.due;
    if (this.news && this.model && !this.scene.pending) {
      // Not before their room is there: a new wing comes with its desks.
      this.news = false;
      this.signals.show(this.model, time);
      this.people.show(this.model, time);
      changed = true;
    }
    const waitingForRoom = this.news && this.scene.pending;
    const signalsDue = this.signals.update(time);
    const { due: peopleDue, dirty } = this.people.update(time, !waitingForRoom);
    this.due = Math.min(signalsDue, peopleDue);
    changed ||= dirty;
    this.scene.setBrightness(this.signals.leds);
    this.scene.prints.setScale(this.camera.scale * this.density);
    this.world.position.set(this.camera.x, this.camera.y);
    this.world.scale.set(this.camera.scale);
    const wait = this.scene.pending || this.camera.moving ? 0 : this.animating ? Infinity : this.due - time;
    this.schedule(wait);
    this.options.onFrame?.(this);
    return changed;
  }

  /** The time on the office's clock. It never runs back, unless somebody sets the clock: then everybody goes home. */
  private tell(): number {
    const now = this.clock();
    if (!Number.isFinite(now)) return this.time;
    if (now < this.time - CLOCK_SET) {
      this.people.stopWalks(now);
      this.time = now;
      this.due = now;
    }
    this.time = Math.max(this.time, now);
    return this.time;
  }

  /** The room was built: its furniture takes its place, and the view fits the floor's new size. */
  private arrange(): void {
    this.arranged = this.scene.builds;
    this.people.furnish(this.scene.standing);
    this.people.setVisible(true);
    if (this.model) this.camera.setFloor(floorBounds(this.model.layout.tiles_w, this.model.layout.tiles_h));
  }
}

/** Structural equality for desks, people and floor settings that affect `DynamicScene`. */
function sameDynamic(a: FloorModel | null, b: FloorModel): boolean {
  if (!a || a.mode !== b.mode || a.reducedMotion !== b.reducedMotion) return false;
  if (a.desks.length !== b.desks.length || a.people.length !== b.people.length) return false;
  for (let i = 0; i < a.desks.length; i++) {
    const [d1, d2] = [a.desks[i], b.desks[i]];
    if (d1.id !== d2.id || d1.x !== d2.x || d1.y !== d2.y || d1.seat.x !== d2.seat.x || d1.seat.y !== d2.seat.y || d1.state !== d2.state || d1.papers !== d2.papers) {
      return false;
    }
  }
  for (let i = 0; i < a.people.length; i++) {
    const [p1, p2] = [a.people[i], b.people[i]];
    if (
      p1.id !== p2.id ||
      p1.state !== p2.state ||
      p1.desk !== p2.desk ||
      p1.at.x !== p2.at.x ||
      p1.at.y !== p2.at.y ||
      p1.selected !== p2.selected ||
      p1.look.shirt !== p2.look.shirt ||
      p1.look.hi !== p2.look.hi ||
      p1.look.lo !== p2.look.lo ||
      p1.look.skin !== p2.look.skin ||
      p1.look.hair !== p2.look.hair ||
      p1.look.style !== p2.look.style
    ) {
      return false;
    }
  }
  return true;
}
