// The floor's camera (plan P3.2): where the world sits in the stage and how large it is. The canvas
// and the HTML overlay (P3.6) read the same camera, so they cannot drift apart. At zoom 1 the base
// room fits the stage, as in Main; a larger office opens fitted, below 1. Pure state: no DOM, no
// PixiJS and no clock (`tick` is told the time).

import { EASE_STANDARD, EASE_ZOOM, type Easing } from './easing';
import { ISOMETRIC, type Bounds, type Projection, type Pt } from './projection';

/**
 * Steps of the HUD buttons (plan P3.2). A floor that only fits below 1 gets its fitted size first.
 */
export const ZOOM_PRESETS = [1, 1.12, 1.25] as const;
/** What wheel and pinch can reach. A floor that fits only below the minimum may still be fitted. */
export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 1.5;
/** How long a HUD step takes (Main). */
export const ZOOM_STEP_MS = 240;

/**
 * At zoom 1 the base room is never wider than this, in CSS px. Main has the same limit for its drawing,
 * which is 1200 px of the world wide and leaves more free beside the room than ours: here the room is
 * 2 % larger, as it was in Phase 2.
 */
const ROOM_MAX_WIDTH = 1080;
/** The largest size the isometric floor is ever drawn at, in CSS px per world px. */
export const SCALE_MAX = (ROOM_MAX_WIDTH / ISOMETRIC.room.w) * ZOOM_MAX;
/** Main zooms about a point in the middle of the floor and so far down it (`transform-origin`). */
const ZOOM_ORIGIN = 0.46;
/**
 * How far the floor may be dragged past its resting place, as a share of the smaller of floor and
 * frame.
 */
const PAN_SLACK = 0.12;
/** Two zoom levels closer than this are the same step. */
const STEP_GAP = 1.02;

/** What stays free around a floor that fits, in CSS px: the padding of its stage. */
export interface Margins {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}
const NO_MARGINS: Margins = { top: 0, right: 0, bottom: 0, left: 0 };

/** Stage position of a world point = world × base × zoom + (x, y), in CSS px. */
interface View {
  zoom: number;
  x: number;
  y: number;
}

type Span = [from: number, to: number];

interface Motion {
  from: View;
  to: View;
  ms: number;
  ease: Easing;
  /** Set by the first `tick`, so a late first frame does not eat into the motion. */
  start: number | null;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const same = (a: Bounds, b: Bounds) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/**
 * The spot of `room` nearest to a point that is not inside any of `covers`. Its coordinates are the
 * point's own or those of an edge, so only few spots come into question. If there is none the covers
 * do not count.
 */
function freeSpot([x, y]: Pt, room: Bounds, covers: readonly Bounds[]): Pt {
  const [right, bottom] = [room.x + room.w, room.y + room.h];
  const xs = [clamp(x, room.x, right), ...covers.flatMap((c) => [c.x, c.x + c.w]).filter((v) => v >= room.x && v <= right)];
  const ys = [clamp(y, room.y, bottom), ...covers.flatMap((c) => [c.y, c.y + c.h]).filter((v) => v >= room.y && v <= bottom)];
  const free = xs.flatMap((sx) => ys.map((sy): Pt => [sx, sy])).filter(([sx, sy]) => !covers.some((c) => sx > c.x && sx < c.x + c.w && sy > c.y && sy < c.y + c.h));
  const far = ([sx, sy]: Pt) => Math.hypot(sx - x, sy - y);
  return free.reduce((best, spot) => (far(spot) < far(best) ? spot : best), free[0] ?? [xs[0], ys[0]]);
}

export class Camera {
  /** CSS px per world px at zoom 1. Changes when the stage is resized or the projection is another. */
  base = 1;
  /** Bumped on every change of the view or the floor, so a frame can skip what already matches it. */
  version = 0;
  private lands = false;
  private view: View = { zoom: 1, x: 0, y: 0 };
  private motion: Motion | null = null;
  /** Nobody has moved the view since it was last fitted, so it stays fitted. */
  private fits = true;
  private width = 0;
  private height = 0;
  private margins = NO_MARGINS;
  /** The part of the stage within the margins. A floor that fits is in there. */
  private frame: Bounds = { x: 0, y: 0, w: 0, h: 0 };
  private projection = ISOMETRIC;
  private floor = ISOMETRIC.room;
  /** From which view one came when the floor was last looked at in another way, and to which. */
  private turned: { readonly from: View; readonly to: View } | null = null;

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

  /**
   * With reduced motion, and while nothing is drawn: every move lands at once, and so does one
   * under way.
   */
  get instant(): boolean {
    return this.lands;
  }

  set instant(instant: boolean) {
    this.lands = instant;
    if (instant && this.motion) this.land(this.motion.to);
  }

  get fitted(): boolean {
    return this.fits;
  }

  get moving(): boolean {
    return this.motion !== null;
  }

  /** The largest zoom, up to 1, that shows the whole floor. */
  get fitZoom(): number {
    const { w, h } = this.frame;
    return w > 0 ? Math.min(1, Math.min(w / this.floor.w, h / this.floor.h) / this.base) : 1;
  }

  get minZoom(): number {
    return Math.min(ZOOM_MIN, this.fitZoom);
  }

  /** Where the camera is going, or is. */
  private get target(): View {
    return this.motion?.to ?? this.view;
  }

  /**
   * Shows a whole floor in a stage of this size, centred within its margins. A stage without a size
   * (hidden) waits for `resize`.
   */
  fitToViewport(bounds: Bounds, viewportW: number, viewportH: number, margins = this.margins): void {
    this.floor = bounds;
    this.fits = true;
    this.measure(viewportW, viewportH, margins);
    if (this.frame.w > 0) this.land(this.centred(this.fitZoom));
  }

  /** Back to the whole floor, centred. False when it already is. */
  fit(ms = 0, ease = EASE_ZOOM): boolean {
    this.fits = true;
    return this.go(this.centred(this.fitZoom), ms, ease);
  }

  /**
   * The stage changed size. A fitted view stays fitted; a moved one keeps the point in its middle.
   */
  resize(width: number, height: number, margins = this.margins): boolean {
    const { zoom, x, y } = this.target;
    const scale = this.base * zoom;
    const [mx, my] = this.middle;
    const seen: Pt = [(mx - x) / scale, (my - y) / scale];
    if (!this.measure(width, height, margins)) return false;
    // A running move was worked out for the old size: it ends here, at its goal.
    this.land(this.fits ? this.centred(this.fitZoom) : this.around(seen, clamp(zoom, this.minZoom, ZOOM_MAX)));
    return true;
  }

  /** The office grew or shrank. A view the user moved stays where it is. */
  setFloor(bounds: Bounds, ms = 0, projection = this.projection): boolean {
    if (projection !== this.projection) return this.turn(bounds, projection);
    if (same(this.floor, bounds)) return false;
    this.floor = bounds;
    // Even if the view stays where it is, one can zoom out further now, or less far.
    this.version++;
    if (this.fits) return this.fit(ms, EASE_STANDARD);
    const { zoom, x, y } = this.target;
    return this.go(this.within({ zoom: Math.max(zoom, this.minZoom), x, y }), ms, EASE_STANDARD);
  }

  /**
   * Looks at the floor in another way, at once. A fitted view stays fitted. A moved one keeps its zoom
   * and the tile in its middle, as far as the floor can be moved. Whoever turns back without having
   * moved it is where they were.
   */
  private turn(bounds: Bounds, projection: Projection): boolean {
    const from = this.target;
    const scale = this.base * from.zoom;
    const [mx, my] = this.middle;
    const tile = this.projection.unproject((mx - from.x) / scale, (my - from.y) / scale);
    this.floor = bounds;
    this.projection = projection;
    this.rescale();
    const allowed = (zoom: number) => clamp(zoom, this.minZoom, ZOOM_MAX);
    if (this.fits) this.land(this.centred(this.fitZoom));
    else if (this.turned?.to === from) this.land(this.within({ ...this.turned.from, zoom: allowed(this.turned.from.zoom) }));
    else this.land(this.around(projection.project(...tile), allowed(from.zoom)));
    this.turned = { from, to: this.view };
    return true;
  }

  /**
   * Zooms so that the world point seen at (sx, sy), by default Main's, stays there on every frame of
   * the way. False at the limit.
   */
  zoomTo(zoom: number, sx = this.origin[0], sy = this.origin[1], ms = 0): boolean {
    const to = clamp(zoom, this.minZoom, ZOOM_MAX);
    if (to === this.target.zoom) return false;
    const { x, y } = this.view;
    const k = to / this.view.zoom;
    this.fits = false;
    return this.go(this.within({ zoom: to, x: sx - (sx - x) * k, y: sy - (sy - y) * k }), ms, EASE_ZOOM);
  }

  /**
   * A wheel or pinch step about the cursor. False at the limit, where the page may scroll instead.
   */
  zoomBy(factor: number, sx: number, sy: number, ms = 0): boolean {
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
    const { zoom, x, y } = this.target;
    if (dir > 0) return steps.find((s) => s > zoom * STEP_GAP);
    // The last step out is the whole floor in its place. It may only have been dragged out of there.
    const home = this.centred(fit);
    const aside = zoom > fit / STEP_GAP && Math.hypot(x - home.x, y - home.y) > 1;
    return steps.reverse().find((s) => s < zoom / STEP_GAP) ?? (aside ? fit : undefined);
  }

  /** Drags the floor by CSS px. It cannot leave the stage. False when it did not move. */
  panBy(dx: number, dy: number): boolean {
    const v = this.view;
    const to = this.within({ zoom: v.zoom, x: v.x + dx, y: v.y + dy });
    if (to.x === v.x && to.y === v.y) return false;
    this.fits = false;
    return this.go(to, 0, EASE_ZOOM);
  }

  /**
   * Moves as little as possible so a world point keeps this distance (CSS px) from the stage's edges
   * and from what lies over the stage, as far as the floor can be moved.
   */
  reveal(wx: number, wy: number, marginX: number, marginY: number, ms = 0, covers: readonly Bounds[] = []): boolean {
    const { zoom, x, y } = this.target;
    const s = this.base * zoom;
    /** Where on the stage the point may be. If the floor cannot be moved so far, as near as it can. */
    const axis = (offset: Span, at: number, margin: number, stage: number): Span => {
      const m = Math.min(margin, stage / 2);
      const [lo, hi] = [offset[0] + at, offset[1] + at];
      return [clamp(m, lo, hi), clamp(stage - m, lo, hi)];
    };
    const [spanX, spanY] = this.offsets(zoom);
    const [left, right] = axis(spanX, wx * s, marginX, this.width);
    const [top, bottom] = axis(spanY, wy * s, marginY, this.height);
    const at: Pt = [wx * s + x, wy * s + y];
    const around = covers.map((c): Bounds => ({ x: c.x - marginX, y: c.y - marginY, w: c.w + 2 * marginX, h: c.h + 2 * marginY }));
    const [toX, toY] = freeSpot(at, { x: left, y: top, w: right - left, h: bottom - top }, around);
    if (toX === at[0] && toY === at[1]) return false;
    this.fits = false;
    return this.go({ zoom, x: x + toX - at[0], y: y + toY - at[1] }, ms, EASE_ZOOM);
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
    this.show({ zoom: mix(m.from.zoom, m.to.zoom), x: mix(m.from.x, m.to.x), y: mix(m.from.y, m.to.y) });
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
   * single style write however many there are.
   */
  toCssTransform(): string {
    const { zoom, x, y } = this.view;
    return `translate3d(${+x.toFixed(3)}px, ${+y.toFixed(3)}px, 0) scale(${+zoom.toFixed(5)})`;
  }

  /** The middle of what the floor is fitted into. */
  private get middle(): Pt {
    const { x, y, w, h } = this.frame;
    return [x + w / 2, y + h / 2];
  }

  /** What stays in its place when the HUD zooms. */
  private get origin(): Pt {
    const [x, y] = this.middle;
    return [x, y + (ZOOM_ORIGIN - 0.5) * this.floor.h * this.base * this.fitZoom];
  }

  /** Takes on the size of the stage. False if that is nothing new, or there is no room at all. */
  private measure(width: number, height: number, margins: Margins): boolean {
    const { top, right, bottom, left } = margins;
    const frame: Bounds = { x: left, y: top, w: width - left - right, h: height - top - bottom };
    if (!(frame.w > 0 && frame.h > 0)) return false;
    if (width === this.width && height === this.height && same(frame, this.frame)) return false;
    [this.width, this.height, this.margins, this.frame] = [width, height, margins, frame];
    this.rescale();
    return true;
  }

  /** Gives the base room its size in this frame. A stage without a size has to wait for one. */
  private rescale(): void {
    const { frame, projection } = this;
    const { w, h } = projection.room;
    if (frame.w > 0) this.base = Math.min(frame.w / w, frame.h / h, ROOM_MAX_WIDTH / w);
  }

  private around([wx, wy]: Pt, zoom: number): View {
    const s = this.base * zoom;
    const [x, y] = this.middle;
    return this.within({ zoom, x: x - wx * s, y: y - wy * s });
  }

  private centred(zoom: number): View {
    return this.around([this.floor.x + this.floor.w / 2, this.floor.y + this.floor.h / 2], zoom);
  }

  /**
   * Where the world's origin may be, per axis. The floor's middle may be off the frame's by half
   * their difference in size plus the slack, so 88 % of the smaller one always stays in sight. The
   * limit is continuous in the zoom: nothing jumps when the floor outgrows the frame.
   */
  private offsets(zoom: number): [Span, Span] {
    const { floor, frame } = this;
    const s = this.base * zoom;
    const axis = (middle: number, start: number, size: number, room: number): Span => {
      const rest = middle - (start + size / 2) * s;
      const slack = Math.abs(room - size * s) / 2 + PAN_SLACK * Math.min(room, size * s);
      return [rest - slack, rest + slack];
    };
    const [x, y] = this.middle;
    return [axis(x, floor.x, floor.w, frame.w), axis(y, floor.y, floor.h, frame.h)];
  }

  /** The nearest legal view. */
  private within({ zoom, x, y }: View): View {
    const [spanX, spanY] = this.offsets(zoom);
    return { zoom, x: clamp(x, ...spanX), y: clamp(y, ...spanY) };
  }

  private go(to: View, ms: number, ease: Easing): boolean {
    const at = this.target;
    if (to.zoom === at.zoom && to.x === at.x && to.y === at.y) return false;
    if (ms > 0 && !this.lands) {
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

/**
 * How a wheel event zooms: about 16 % a notch. Trackpad pinches arrive as wheel events with ctrl
 * held, in small steps.
 */
export function wheelFactor(e: { deltaY: number; deltaMode: number; ctrlKey: boolean }): number {
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
  const limit = e.ctrlKey ? 25 : 200;
  return Math.exp(-clamp(e.deltaY * unit, -limit, limit) * (e.ctrlKey ? 0.01 : 0.0015));
}
