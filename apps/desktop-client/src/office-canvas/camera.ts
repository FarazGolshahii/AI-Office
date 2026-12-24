// The floor's camera (plan P3.2): where the world sits in the stage and how large it is. The canvas
// and the HTML overlay (P3.6) read the same camera, so they cannot drift apart. Zoom 1 is the size
// at which Main draws the base room in this stage; a larger office opens fitted, below 1. Pure
// state: no DOM, no PixiJS and no clock (`tick` is told the time).

import { EASE_STANDARD, EASE_ZOOM, type Easing } from './easing';
import { floorBounds, ROOM_H, ROOM_W, type Bounds, type Pt } from './projection';

/** Steps of the HUD buttons (plan P3.2). A floor that only fits below 1 gets its fitted size first. */
export const ZOOM_PRESETS = [1, 1.12, 1.25] as const;
/** What wheel and pinch can reach. A floor that fits only below the minimum may still be fitted. */
export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 1.5;
/** How long a HUD step takes (Main). */
export const ZOOM_STEP_MS = 240;

const ROOM = floorBounds(ROOM_W, ROOM_H);
/** Main never draws the base room wider than this, in CSS px. */
const ROOM_MAX_WIDTH = 1080;
/** The largest size anything is ever drawn at, in CSS px per world px. */
export const SCALE_MAX = (ROOM_MAX_WIDTH / ROOM.w) * ZOOM_MAX;
/** How far the floor may be dragged past its resting place, as a share of the smaller of floor and stage. */
const PAN_SLACK = 0.12;
/** Two zoom levels closer than this are the same step. */
const STEP_GAP = 1.02;

/** Stage position of a world point = world × base × zoom + (x, y), in CSS px. */
interface View {
  zoom: number;
  x: number;
  y: number;
}

interface Motion {
  from: View;
  to: View;
  ms: number;
  ease: Easing;
  /** Set by the first `tick`, so a late first frame does not eat into the motion. */
  start: number | null;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export class Camera {
  /** CSS px per world px at zoom 1. Changes only when the stage is resized. */
  base = 1;
  /** Bumped on every change of the view, so a frame can skip what already matches it. */
  version = 0;
  /** Reduced motion: every move lands at once. */
  instant = false;
  private view: View = { zoom: 1, x: 0, y: 0 };
  private motion: Motion | null = null;
  /** Nobody has moved the view since it was last fitted, so it stays fitted. */
  private fits = true;
  private width = 0;
  private height = 0;

  constructor(private floor: Bounds = ROOM) {}

  get zoom(): number {
    return this.view.zoom;
  }

  /** Stage position of the world's origin, in CSS px. */
  get x(): number {
    return this.view.x;
  }

  get y(): number {
    return this.view.y;
  }

  /** CSS px per world px right now. */
  get scale(): number {
    return this.base * this.view.zoom;
  }

  get fitted(): boolean {
    return this.fits;
  }

  get moving(): boolean {
    return this.motion !== null;
  }

  /** The largest zoom, up to 1, that shows the whole floor. */
  get fitZoom(): number {
    if (this.width <= 0) return 1;
    return Math.min(1, Math.min(this.width / this.floor.w, this.height / this.floor.h) / this.base);
  }

  get minZoom(): number {
    return Math.min(ZOOM_MIN, this.fitZoom);
  }

  /** Where the camera is going, or is. */
  private get target(): View {
    return this.motion?.to ?? this.view;
  }

  /** Shows a whole floor in a stage of this size, centred. A stage without a size (hidden) waits for `resize`. */
  fitToViewport(bounds: Bounds, viewportW: number, viewportH: number): void {
    this.floor = bounds;
    this.fits = true;
    if (!(viewportW > 0 && viewportH > 0)) return;
    this.measure(viewportW, viewportH);
    this.land(this.centred(this.fitZoom));
  }

  /** Back to the whole floor, centred. False when it already is. */
  fit(ms = 0, ease = EASE_ZOOM): boolean {
    this.fits = true;
    return this.go(this.centred(this.fitZoom), ms, ease);
  }

  /** The stage changed size. A fitted view stays fitted; a moved one keeps the point in its middle. */
  resize(width: number, height: number): boolean {
    if (!(width > 0 && height > 0) || (width === this.width && height === this.height)) return false;
    const { zoom, x, y } = this.target;
    const scale = this.base * zoom;
    const middle: Pt = [(this.width / 2 - x) / scale, (this.height / 2 - y) / scale];
    this.measure(width, height);
    // A running move was worked out for the old size: it ends here, at its goal.
    this.land(this.fits ? this.centred(this.fitZoom) : this.around(middle, clamp(zoom, this.minZoom, ZOOM_MAX)));
    return true;
  }

  /** The office grew or shrank. A view the user moved stays where it is. */
  setFloor(bounds: Bounds, ms = 0): boolean {
    const f = this.floor;
    if (f.x === bounds.x && f.y === bounds.y && f.w === bounds.w && f.h === bounds.h) return false;
    this.floor = bounds;
    if (!(this.width > 0 && this.height > 0)) return false;
    if (this.fits) return this.fit(ms, EASE_STANDARD);
    const { zoom, x, y } = this.target;
    return this.go(this.within({ zoom: Math.max(zoom, this.minZoom), x, y }), ms, EASE_STANDARD);
  }

  /**
   * Zooms so that the world point seen at (sx, sy), by default the stage's middle, stays there on
   * every frame of the way. False at the limit.
   */
  zoomTo(zoom: number, sx = this.width / 2, sy = this.height / 2, ms = 0): boolean {
    if (!Number.isFinite(zoom) || !Number.isFinite(sx) || !Number.isFinite(sy)) return false;
    const to = clamp(zoom, this.minZoom, ZOOM_MAX);
    const immediate = ms <= 0 || this.instant;
    if (to === (immediate ? this.view.zoom : this.target.zoom)) return false;
    const { x, y } = this.view;
    const k = to / this.view.zoom;
    this.fits = false;
    return this.go(this.within({ zoom: to, x: sx - (sx - x) * k, y: sy - (sy - y) * k }), ms, EASE_ZOOM);
  }

  /** A wheel or pinch step about the cursor. False at the limit, where the page may scroll instead. */
  zoomBy(factor: number, sx: number, sy: number, ms = 0): boolean {
    if (!Number.isFinite(factor) || factor <= 0) return false;
    return this.zoomTo(this.target.zoom * factor, sx, sy, ms);
  }

  /** One HUD step in (1) or out (-1). False when there is none. */
  step(dir: 1 | -1, ms = ZOOM_STEP_MS): boolean {
    const next = this.nextStep(dir);
    if (next === undefined) return false;
    return next === this.fitZoom ? this.fit(ms) : this.zoomTo(next, undefined, undefined, ms);
  }

  canStep(dir: 1 | -1): boolean {
    return this.nextStep(dir) !== undefined;
  }

  private nextStep(dir: 1 | -1): number | undefined {
    const fit = this.fitZoom;
    const steps = [fit, ...ZOOM_PRESETS.filter((p) => p > fit * STEP_GAP)];
    const at = this.target.zoom;
    if (dir > 0) return steps.find((s) => s > at * STEP_GAP);
    return steps.reverse().find((s) => s < at / STEP_GAP);
  }

  /** Drags the floor by CSS px. It cannot leave the stage. False when it did not move. */
  panBy(dx: number, dy: number): boolean {
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return false;
    if (this.motion !== null) {
      this.motion = null;
      this.fits = false;
    }
    const v = this.view;
    const to = this.within({ zoom: v.zoom, x: v.x + dx, y: v.y + dy });
    if (to.x === v.x && to.y === v.y) return false;
    this.fits = false;
    return this.go(to, 0, EASE_ZOOM);
  }

  /** Moves as little as possible so a world point keeps this distance (CSS px) from the stage's edges. */
  reveal(wx: number, wy: number, marginX: number, marginY: number, ms = 0): boolean {
    if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(marginX) || !Number.isFinite(marginY)) return false;
    const { zoom, x, y } = this.target;
    const s = this.base * zoom;
    const shift = (at: number, margin: number, stage: number) => {
      const m = Math.min(margin, stage / 2);
      return clamp(at, m, stage - m) - at;
    };
    const dx = shift(wx * s + x, marginX, this.width);
    const dy = shift(wy * s + y, marginY, this.height);
    if (dx === 0 && dy === 0) return false;
    this.fits = false;
    return this.go(this.within({ zoom, x: x + dx, y: y + dy }), ms, EASE_ZOOM);
  }

  /** Advances a running move. True when the view changed and a frame is due. */
  tick(now: number): boolean {
    const m = this.motion;
    if (!m) return false;
    m.start ??= now;
    const t = (now - m.start) / m.ms;
    if (t >= 1) {
      this.land(m.to);
      return true;
    }
    const k = m.ease(t);
    const mix = (a: number, b: number) => a + (b - a) * k;
    this.show(
      this.within({
        zoom: mix(m.from.zoom, m.to.zoom),
        x: mix(m.from.x, m.to.x),
        y: mix(m.from.y, m.to.y),
      }),
    );
    return true;
  }

  worldToScreen(wx: number, wy: number): Pt {
    return [wx * this.scale + this.view.x, wy * this.scale + this.view.y];
  }

  screenToWorld(sx: number, sy: number): Pt {
    return [(sx - this.view.x) / this.scale, (sy - this.view.y) / this.scale];
  }

  /**
   * The overlay's one transform. Its children sit at world × `base`, so a camera move costs a
   * single style write however many there are. The overlay container must use
   * `transform-origin: 0 0`. Below `zoom = 1` (e.g. a 3-wing floor fitted around `0.476`), P3.6
   * overlay labels and interactive targets must counter-scale using `camera.zoom` (for example via
   * a `--cam-zoom` CSS custom property) so text stays `>= 11px` (DS-Type) and targets stay
   * `>= 24px` (WCAG 2.2 AA).
   */
  toCssTransform(): string {
    const { zoom, x, y } = this.view;
    return `translate3d(${+x.toFixed(3)}px, ${+y.toFixed(3)}px, 0) scale(${+zoom.toFixed(5)})`;
  }

  private measure(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.base = Math.min(width / ROOM.w, height / ROOM.h, ROOM_MAX_WIDTH / ROOM.w);
  }

  private around([wx, wy]: Pt, zoom: number): View {
    const s = this.base * zoom;
    return this.within({ zoom, x: this.width / 2 - wx * s, y: this.height / 2 - wy * s });
  }

  private centred(zoom: number): View {
    return this.around([this.floor.x + this.floor.w / 2, this.floor.y + this.floor.h / 2], zoom);
  }

  /**
   * The nearest legal view. On each axis the floor's middle may be off the stage's by half their
   * difference in size plus the slack, so 88 % of the smaller one always stays in sight. The limit
   * is continuous in the zoom: nothing jumps when the floor outgrows the stage.
   */
  private within(v: View): View {
    const s = this.base * v.zoom;
    const axis = (offset: number, start: number, size: number, stage: number) => {
      const span = size * s;
      const rest = (stage - span) / 2 - start * s;
      const slack = Math.abs(stage - span) / 2 + PAN_SLACK * Math.min(stage, span);
      return clamp(offset, rest - slack, rest + slack);
    };
    return { zoom: v.zoom, x: axis(v.x, this.floor.x, this.floor.w, this.width), y: axis(v.y, this.floor.y, this.floor.h, this.height) };
  }

  private go(to: View, ms: number, ease: Easing): boolean {
    const immediate = ms <= 0 || this.instant;
    const ref = immediate ? this.view : this.target;
    if (to.zoom === ref.zoom && to.x === ref.x && to.y === ref.y) {
      if (immediate && this.motion) this.motion = null;
      return false;
    }
    if (!immediate) {
      this.motion = { from: this.view, to, ms, ease, start: null };
    } else {
      this.land(to);
    }
    return true;
  }

  private land(v: View): void {
    this.motion = null;
    this.show(v);
  }

  private show(v: View): void {
    this.view = v;
    this.version++;
  }
}

/** How a wheel event zooms: about 16 % a notch. Trackpad pinches arrive as wheel events with ctrl held, in small steps. */
export function wheelFactor(e: { deltaY: number; deltaMode: number; ctrlKey: boolean }): number {
  if (!Number.isFinite(e.deltaY)) return 1;
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
  const limit = e.ctrlKey ? 25 : 200;
  return Math.exp(-clamp(e.deltaY * unit, -limit, limit) * (e.ctrlKey ? 0.01 : 0.0015));
}
