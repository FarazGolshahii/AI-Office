// @vitest-environment node
// The camera of plan P3.2: fitting, the HUD's steps, wheel and pinch about the cursor, panning that
// cannot lose the floor, and the one transform the HTML overlay follows.

import { describe, expect, it } from 'vitest';
import { Camera, SCALE_MAX, wheelFactor, ZOOM_MAX, ZOOM_MIN, ZOOM_PRESETS, ZOOM_STEP_MS, type Margins } from './camera';
import { PLAN, planBounds } from './planView';
import { floorBounds, ISOMETRIC, project, type Bounds, type Pt } from './projection';
import { random, repoFile } from './testing';

const ROOM = floorBounds(18, 13);
const WINGS = [30, 42, 54].map((w) => floorBounds(w, 13));
/** What the padding of the stage leaves of it in the 1440 × 900 reference window, and that padding. */
const STAGE = [934, 624.25] as const;
const PADDING: Margins = { top: 28, right: 32, bottom: 24, left: 32 };
const PADDED = [934 + 64, 624.25 + 52] as const;

function camera(floor: Bounds = ROOM, stage: readonly [number, number] = STAGE, margins?: Margins): Camera {
  const c = new Camera();
  c.fitToViewport(floor, ...stage, margins);
  return c;
}

/** Runs a move to its end. */
function settle(c: Camera, from = 1000): void {
  c.tick(from);
  c.tick(from + 1000);
  expect(c.moving).toBe(false);
}

/** How much of the smaller of floor and stage is in sight within the margins, per axis (0 … 1). */
function inSight(c: Camera, floor: Bounds, [w, h]: readonly [number, number], { top, right, bottom, left }: Margins = { top: 0, right: 0, bottom: 0, left: 0 }): [number, number] {
  const [x0, y0] = c.worldToScreen(floor.x, floor.y);
  const [x1, y1] = c.worldToScreen(floor.x + floor.w, floor.y + floor.h);
  const share = (a: number, b: number, from: number, to: number) => (Math.min(b, to) - Math.max(a, from)) / Math.min(b - a, to - from);
  return [share(x0, x1, left, w - right), share(y0, y1, top, h - bottom)];
}

describe('fitting', () => {
  it('opens the base room at zoom 1, whole and centred', () => {
    const c = camera();
    expect([c.zoom, c.fitted]).toEqual([1, true]);
    const [left, top] = c.worldToScreen(ROOM.x, ROOM.y);
    const [right, bottom] = c.worldToScreen(ROOM.x + ROOM.w, ROOM.y + ROOM.h);
    expect(left).toBeCloseTo(STAGE[0] - right, 6);
    expect(top).toBeCloseTo(STAGE[1] - bottom, 6);
    // It touches the stage on one axis and stays inside on the other.
    expect(Math.min(left, top)).toBeCloseTo(0, 6);
  });

  it('never draws the base room wider than Main’s 1080 px', () => {
    const c = camera(ROOM, [1900, 1200]);
    expect(ROOM.w * c.scale).toBeCloseTo(1080, 9);
    expect(c.zoom).toBe(1);
  });

  it('has a stage of the same shape in the Office screen, so that nothing is left over around it', () => {
    const [, css] = /\.stage__room \{([^}]*)\}/.exec(repoFile('apps/desktop-client/src/screens/office/office.css'))!;
    expect(css).toContain('max-width: 1080px;');
    expect(css).toContain(`aspect-ratio: ${ROOM.w} / ${ROOM.h};`);
  });

  it('never draws anything larger than the baked pictures are made for', () => {
    for (const floor of [ROOM, ...WINGS]) {
      const c = camera(floor, [3000, 2000]);
      c.zoomTo(9);
      expect(c.scale).toBeCloseTo(SCALE_MAX, 9);
    }
  });

  it('opens a larger office below zoom 1, so that all of it shows', () => {
    const zooms = WINGS.map((floor) => {
      const c = camera(floor);
      expect(inSight(c, floor, STAGE)).toEqual([expect.closeTo(1, 9), expect.closeTo(1, 9)]);
      return c.zoom;
    });
    expect(zooms).toEqual([expect.closeTo(0.731, 3), expect.closeTo(0.576, 3), expect.closeTo(0.476, 3)]);
  });

  it('fits by height in a wide, low stage', () => {
    const c = camera(WINGS[0], [1600, 400]);
    expect(WINGS[0].h * c.scale).toBeCloseTo(400, 9);
  });

  // The canvas reaches to the edges of its stage, so that a floor that is moved is not cut off at an
  // invisible line before them. The room is as large as before, and where it was.
  it('keeps the padding of the stage free, and only that', () => {
    for (const floor of [ROOM, ...WINGS]) {
      const [plain, padded] = [camera(floor), camera(floor, PADDED, PADDING)];
      expect([padded.base, padded.zoom, padded.x, padded.y]).toEqual([plain.base, plain.zoom, expect.closeTo(plain.x + 32, 9), expect.closeTo(plain.y + 28, 9)]);
    }
  });

  it('fits another office into a stage it knows', () => {
    const c = camera(ROOM);
    c.zoomTo(1.25);
    c.fitToViewport(WINGS[0], ...STAGE);
    expect([c.zoom, c.fitted]).toEqual([c.fitZoom, true]);
    expect(inSight(c, WINGS[0], STAGE)).toEqual([expect.closeTo(1, 9), expect.closeTo(1, 9)]);
  });

  it('waits for a stage that has no size yet', () => {
    const c = new Camera();
    c.fitToViewport(WINGS[1], 0, 0);
    expect(c.resize(0, 500)).toBe(false);
    // All padding and no room is no size either.
    expect(c.resize(64, 500, PADDING)).toBe(false);
    expect(c.resize(...STAGE)).toBe(true);
    expect(c.zoom).toBeCloseTo(0.576, 3);
    expect(c.toCssTransform()).not.toMatch(/NaN|Infinity/);
  });
});

describe('HUD steps', () => {
  it('goes 1 → 1.12 → 1.25 and back to the fitted room', () => {
    const c = camera();
    const start = c.toCssTransform();
    const seen = [c.zoom];
    expect(c.canStep(-1)).toBe(false);
    while (c.step(1, 0)) seen.push(c.zoom);
    expect(seen).toEqual([...ZOOM_PRESETS]);
    expect([c.canStep(1), c.canStep(-1), c.fitted]).toEqual([false, true, false]);
    while (c.step(-1, 0)) seen.push(c.zoom);
    expect(seen.slice(3)).toEqual([1.12, 1]);
    expect(c.fitted).toBe(true);
    expect(c.toCssTransform()).toBe(start);
  });

  it('starts a larger office at its fitted size, one step below 1', () => {
    for (const floor of WINGS) {
      const c = camera(floor);
      const fit = c.fitZoom;
      const seen = [c.zoom];
      while (c.step(1, 0)) seen.push(c.zoom);
      expect(seen).toEqual([fit, ...ZOOM_PRESETS]);
      while (c.step(-1, 0));
      expect([c.zoom, c.fitted]).toEqual([fit, true]);
    }
  });

  // Main: `transform: scale(1.12); transform-origin: 50% 46%` on the box with the floor in it.
  it('zooms about Main’s point, which stays where it is from step to step', () => {
    const c = camera(ROOM, PADDED, PADDING);
    const [left, top] = c.worldToScreen(ROOM.x, ROOM.y);
    const [w, h] = [ROOM.w * c.scale, ROOM.h * c.scale];
    const origin: Pt = [left + 0.5 * w, top + 0.46 * h];
    for (const zoom of ZOOM_PRESETS) {
      for (const [px, py] of [[0, 0], [0.5, 0.46], [0.2, 0.9], [1, 1]]) {
        const [x, y] = c.worldToScreen(ROOM.x + px * ROOM.w, ROOM.y + py * ROOM.h);
        expect([x, y]).toEqual([expect.closeTo(origin[0] + (px - 0.5) * w * zoom, 9), expect.closeTo(origin[1] + (py - 0.46) * h * zoom, 9)]);
      }
      c.step(1, 0);
    }
    // In a stage that is taller than the floor it is a point of the floor, not of the stage.
    const tall = camera(ROOM, [934, 1200]);
    const still = tall.screenToWorld(467, 600 - 0.04 * ROOM.h * tall.scale);
    tall.step(1, 0);
    expect(tall.worldToScreen(...still)).toEqual([expect.closeTo(467, 9), expect.closeTo(600 - 0.04 * ROOM.h * tall.base, 9)]);
    // In a larger office it is as far down the floor as that is when all of it shows.
    const large = camera(WINGS[1]);
    const at: Pt = [467, STAGE[1] / 2 - 0.04 * WINGS[1].h * large.scale];
    const point = large.screenToWorld(...at);
    large.step(1, 0);
    expect(large.worldToScreen(...point)).toEqual([expect.closeTo(at[0], 9), expect.closeTo(at[1], 9)]);
  });

  it('takes 240 ms, keeps that point still, and starts with the first frame', () => {
    const c = camera();
    const [sx, sy] = [STAGE[0] / 2, STAGE[1] / 2 - 0.04 * ROOM.h * c.scale];
    const still = c.screenToWorld(sx, sy);
    expect(c.step(1)).toBe(true);
    expect([c.zoom, c.moving]).toEqual([1, true]);
    let last = 0;
    for (let t = 0; t < ZOOM_STEP_MS; t += 16) {
      expect(c.tick(5000 + t)).toBe(true);
      expect(c.zoom).toBeGreaterThanOrEqual(last);
      expect(c.worldToScreen(...still)).toEqual([expect.closeTo(sx, 6), expect.closeTo(sy, 6)]);
      last = c.zoom;
    }
    expect(c.tick(5000 + ZOOM_STEP_MS)).toBe(true);
    expect([c.zoom, c.moving]).toEqual([1.12, false]);
    expect(c.tick(6000)).toBe(false);
  });

  it('counts a second press from where the first one is going', () => {
    const c = camera();
    c.step(1);
    c.tick(0);
    c.tick(60);
    c.step(1);
    settle(c);
    expect(c.zoom).toBe(1.25);
    expect(c.canStep(1)).toBe(false);
  });

  // Plan P3.2: "and fit-to-floor; drag to pan."
  it('brings back a floor that was only dragged aside, and is idle once it is back by hand', () => {
    const c = camera();
    const start = c.toCssTransform();
    c.panBy(40, -20);
    expect([c.zoom, c.fitted, c.canStep(-1)]).toEqual([1, false, true]);
    expect(c.step(-1)).toBe(true);
    settle(c);
    expect([c.toCssTransform(), c.fitted, c.canStep(-1)]).toEqual([start, true, false]);
    c.panBy(40, -20);
    c.panBy(-40, 20);
    expect([c.canStep(-1), c.step(-1)]).toEqual([false, false]);
  });

  it('returns to a preset from any zoom the wheel left', () => {
    const c = camera();
    c.zoomTo(1.2);
    expect(c.step(-1, 0)).toBe(true);
    expect(c.zoom).toBe(1.12);
    c.zoomTo(0.6);
    expect(c.canStep(-1)).toBe(false);
    expect(c.step(1, 0)).toBe(true);
    expect([c.zoom, c.fitted]).toEqual([1, true]);
  });
});

describe('wheel and pinch', () => {
  it('keeps the point under the cursor where it is, unless the floor is at its limit', () => {
    const rnd = random(7);
    let still = 0;
    for (let i = 0; i < 4000; i++) {
      const floor = [ROOM, ...WINGS][i % 4];
      const c = camera(floor);
      c.zoomTo(1 + rnd() * 0.4);
      const [sx, sy] = [rnd() * STAGE[0], rnd() * STAGE[1]];
      const world = c.screenToWorld(sx, sy);
      c.zoomBy(0.8 + rnd() * 0.5, sx, sy);
      const [x, y] = c.worldToScreen(...world);
      const share = inSight(c, floor, STAGE);
      if (Math.abs(x - sx) < 1e-6) still++;
      else expect(share[0]).toBeCloseTo(0.88, 6);
      if (Math.abs(y - sy) > 1e-6) expect(share[1]).toBeCloseTo(0.88, 6);
    }
    expect(still).toBeGreaterThan(3000);
  });

  it('keeps that point still on every frame of a notch, also when the next notch comes elsewhere', () => {
    const c = camera(WINGS[0]);
    c.zoomTo(1);
    for (const [sx, sy, now] of [
      [500, 300, 0],
      [420, 260, 1000],
    ]) {
      const world = c.screenToWorld(sx, sy);
      expect(c.zoomBy(1.16, sx, sy, 120)).toBe(true);
      for (const t of [0, 16, 48, 80]) {
        c.tick(now + t);
        expect(c.worldToScreen(...world)).toEqual([expect.closeTo(sx, 6), expect.closeTo(sy, 6)]);
      }
    }
    // The second notch started before the first one was done, and still adds up.
    c.tick(5000);
    expect(c.zoom).toBeCloseTo(1.16 * 1.16, 9);
  });

  it('stays within 0.5 … 1.5, and lets the page scroll once there', () => {
    const c = camera();
    for (let i = 0; i < 40; i++) c.zoomBy(1.16, 400, 300);
    expect(c.zoom).toBe(ZOOM_MAX);
    expect(c.zoomBy(1.16, 400, 300)).toBe(false);
    for (let i = 0; i < 40; i++) c.zoomBy(0.86, 400, 300);
    expect(c.zoom).toBe(ZOOM_MIN);
    expect(c.zoomBy(0.86, 400, 300)).toBe(false);
    // Three wings only fit below 0.5, and must still fit.
    const wide = camera(WINGS[2]);
    expect(wide.minZoom).toBe(wide.fitZoom);
    expect(wide.zoomBy(0.86, 400, 300)).toBe(false);
  });

  it('zooms about 16 % a notch, the same both ways, and gently on a trackpad', () => {
    const notch = (deltaY: number, deltaMode = 0, ctrlKey = false) => wheelFactor({ deltaY, deltaMode, ctrlKey });
    expect(notch(-100)).toBeCloseTo(1.162, 3);
    expect(notch(-100) * notch(100)).toBeCloseTo(1, 12);
    expect(notch(-3, 1)).toBeCloseTo(notch(-48), 12);
    expect(notch(4, 0, true)).toBeCloseTo(0.961, 3);
    // A mouse wheel with ctrl held, or a free-spinning one, does not leap.
    expect(notch(-1000, 0, true)).toBeLessThan(1.3);
    expect(notch(-1, 2)).toBeLessThan(1.4);
    expect(notch(0)).toBe(1);
  });
});

describe('panning', () => {
  it('cannot lose the floor, whatever anyone does', () => {
    const rnd = random(42);
    const floors = [ROOM, ...WINGS];
    let stage: [number, number] = [...STAGE];
    let margins: Margins = { top: 0, right: 0, bottom: 0, left: 0 };
    let floor = ROOM;
    const c = camera(floor, stage);
    let least = 1;
    let badZooms = 0;
    for (let i = 0; i < 20_000; i++) {
      const pick = rnd();
      if (pick < 0.45) c.panBy((rnd() - 0.5) * 4000, (rnd() - 0.5) * 4000);
      else if (pick < 0.8) c.zoomBy(0.5 + rnd() * 1.5, rnd() * stage[0], rnd() * stage[1], rnd() < 0.3 ? 120 : 0);
      else if (pick < 0.85) c.step(rnd() < 0.5 ? 1 : -1);
      else if (pick < 0.9) c.reveal(...project(rnd() * 54, rnd() * 13), rnd() * 200, rnd() * 200);
      else if (pick < 0.94) c.resize(...(stage = [200 + rnd() * 1800, 200 + rnd() * 1200]), (margins = { top: rnd() * 60, right: rnd() * 60, bottom: rnd() * 60, left: rnd() * 60 }));
      else if (pick < 0.97) c.setFloor((floor = floors[Math.floor(rnd() * 4)]), rnd() < 0.5 ? 360 : 0);
      else c.fit();
      if (c.moving) settle(c, i * 5000);
      least = Math.min(least, ...inSight(c, floor, stage, margins));
      if (!(c.zoom >= c.minZoom && c.zoom <= ZOOM_MAX)) badZooms++;
    }
    expect(least).toBeGreaterThan(0.88 - 1e-9);
    expect(badZooms).toBe(0);
  });

  it('follows the pointer exactly, then stops at the limit', () => {
    const c = camera();
    c.zoomTo(1.5);
    const { x, y } = c;
    expect(c.panBy(-30, 12)).toBe(true);
    expect([c.x, c.y]).toEqual([x - 30, y + 12]);
    expect(c.fitted).toBe(false);
    c.panBy(-1e5, 0);
    expect(c.panBy(-10, 0)).toBe(false);
  });

  it('brings a hidden point just into view and leaves a visible one alone', () => {
    const c = camera(WINGS[2]);
    c.zoomTo(1);
    const { version } = c;
    const middle = c.screenToWorld(STAGE[0] / 2, STAGE[1] / 2);
    expect(c.reveal(...middle, 80, 48)).toBe(false);
    expect(c.version).toBe(version);
    // Desk A1 is far off to the left: it comes to the margin and no further.
    const far = project(4, 5);
    expect(c.reveal(...far, 80, 48)).toBe(true);
    const [x, y] = c.worldToScreen(...far);
    expect(x).toBeCloseTo(80, 6);
    expect(y).toBeGreaterThanOrEqual(48 - 1e-6);
    expect(c.reveal(...far, 80, 48)).toBe(false);
  });
});

// WCAG 2.4.11: what has the focus must not be hidden. The HUD, an alert and a notice lie over the stage.
describe('what lies over the stage', () => {
  const box = (x: number, y: number, w: number, h: number): Bounds => ({ x, y, w, h });
  const HUD = box(PADDED[0] - 172, 16, 156, 40);
  const ALERT = box(16, PADDED[1] - 64, 420, 48);
  /** How far inside a cover something of this half size around a point is, in px. */
  const under = ([x, y]: Pt, w: number, h: number, covers: readonly Bounds[]) =>
    Math.max(0, ...covers.map((c) => Math.min(x + w - c.x, c.x + c.w - (x - w), y + h - c.y, c.y + c.h - (y - h))));

  it('gives way to what has the focus, by the shortest way out', () => {
    const at = (sx: number, sy: number) => {
      const c = camera(ROOM, PADDED, PADDING);
      c.zoomTo(1.25);
      const world = c.screenToWorld(sx, sy);
      const moved = c.reveal(...world, 60, 20, 0, [HUD, ALERT]);
      const [x, y] = c.worldToScreen(...world);
      return [moved, Math.round(x), Math.round(y)];
    };
    // Below the HUD, to the left of it, above the alert and to the right of it.
    expect(at(HUD.x + 80, 50)).toEqual([true, HUD.x + 80, 76]);
    expect(at(HUD.x - 50, 30)).toEqual([true, HUD.x - 60, 30]);
    expect(at(200, ALERT.y + 4)).toEqual([true, 200, Math.round(ALERT.y - 20)]);
    expect(at(490, 640)).toEqual([true, 496, 640]);
    // Beside them, or touching them, it stays.
    expect(at(HUD.x + 80, 76)).toEqual([false, HUD.x + 80, 76]);
    expect(at(500, 640)).toEqual([false, 500, 640]);
  });

  it('is never over it, however things lie, and nothing moves farther than it has to', () => {
    const rnd = random(11);
    const problems: string[] = [];
    let [moved, blocked] = [0, 0];
    for (let i = 0; i < 1500; i++) {
      const floor = [ROOM, ...WINGS][i % 4];
      const c = camera(floor, PADDED, PADDING);
      c.zoomTo(0.8 + rnd() * 0.7, rnd() * PADDED[0], rnd() * PADDED[1]);
      const covers = Array.from({ length: Math.floor(rnd() * 4) }, () => box(rnd() * 900, rnd() * 600, 20 + rnd() * 400, 20 + rnd() * 160));
      const [w, h] = [10 + rnd() * 90, 10 + rnd() * 20];
      const from: Pt = [rnd() * 1100 - 50, rnd() * 780 - 50];
      const world = c.screenToWorld(...from);
      const { x: x0, y: y0 } = c;
      const did = c.reveal(...world, w, h, 0, covers);
      const to = c.worldToScreen(...world);
      const far = Math.hypot(to[0] - from[0], to[1] - from[1]);
      if (did !== far > 1e-9) problems.push(`${i}: says ${did} after ${far} px`);
      if (did) moved++;
      // Every spot on a grid of 6 px that dragging the floor could bring it to.
      const limits = [1e6, -1e6].map((all): Pt => {
        const dragged = camera(floor, PADDED, PADDING);
        dragged.zoomTo(c.zoom);
        dragged.panBy(all, all);
        return [from[0] + dragged.x - x0, from[1] + dragged.y - y0];
      });
      let least = Infinity;
      for (let sx = w; sx <= PADDED[0] - w; sx += 6) {
        for (let sy = h; sy <= PADDED[1] - h; sy += 6) {
          if (sx > limits[0][0] || sx < limits[1][0] || sy > limits[0][1] || sy < limits[1][1]) continue;
          const d = Math.hypot(sx - from[0], sy - from[1]);
          if (d < least && !under([sx, sy], w, h, covers)) least = d;
        }
      }
      if (least === Infinity) {
        blocked++;
        continue;
      }
      if (far > least + 1e-6) problems.push(`${i}: ${far.toFixed(1)} px, but ${least.toFixed(1)} is enough`);
      if (under(to, w, h, covers) > 1e-6) problems.push(`${i}: still under something`);
      if (to[0] < w - 1e-6 || to[0] > PADDED[0] - w + 1e-6 || to[1] < h - 1e-6 || to[1] > PADDED[1] - h + 1e-6) problems.push(`${i}: over the edge`);
    }
    expect(problems).toEqual([]);
    expect(moved).toBeGreaterThan(500);
    expect(blocked).toBeLessThan(300);
  });

  it('does not count where it covers all there is', () => {
    const c = camera(WINGS[2], PADDED, PADDING);
    c.zoomTo(1);
    const far = project(4, 5);
    c.reveal(...far, 60, 20, 0, [box(-10, -10, 2000, 2000)]);
    expect(c.worldToScreen(...far)[0]).toBeCloseTo(60, 6);
  });
});

describe('the stage and the office change size', () => {
  it('refits a view nobody moved', () => {
    const c = camera();
    c.resize(600, 500);
    expect([c.zoom, c.fitted]).toEqual([1, true]);
    expect(inSight(c, ROOM, [600, 500])).toEqual([expect.closeTo(1, 9), expect.closeTo(1, 9)]);
    expect(c.setFloor(WINGS[0], 360)).toBe(true);
    expect(c.moving).toBe(true);
    settle(c);
    expect(c.zoom).toBe(c.fitZoom);
    expect(inSight(c, WINGS[0], [600, 500])).toEqual([expect.closeTo(1, 9), expect.closeTo(1, 9)]);
  });

  it('leaves a view the user moved where it is', () => {
    const c = camera();
    c.zoomTo(1.3, 200, 200);
    const before = c.toCssTransform();
    c.setFloor(WINGS[1], 360);
    expect([c.moving, c.toCssTransform()]).toEqual([false, before]);
    const middle = c.screenToWorld(STAGE[0] / 2, STAGE[1] / 2);
    c.resize(800, 700);
    expect(c.zoom).toBe(1.3);
    const now = c.screenToWorld(400, 350);
    expect(now[0]).toBeCloseTo(middle[0], 6);
    expect(now[1]).toBeCloseTo(middle[1], 6);
  });

  it('takes on other margins, too: whatever was in the middle between them still is', () => {
    const c = camera(ROOM, PADDED, PADDING);
    const narrow: Margins = { top: 16, right: 16, bottom: 16, left: 16 };
    expect([c.resize(...PADDED, PADDING), c.resize(...PADDED, { ...PADDING })]).toEqual([false, false]);
    expect(c.resize(...PADDED, narrow)).toBe(true);
    expect(inSight(c, ROOM, PADDED, narrow)).toEqual([expect.closeTo(1, 9), expect.closeTo(1, 9)]);
    // Whoever knows only of the size leaves them as they are.
    c.zoomTo(1.25);
    const middle = c.screenToWorld(PADDED[0] / 2, PADDED[1] / 2);
    c.resize(700, 600);
    expect(c.worldToScreen(...middle)).toEqual([expect.closeTo(350, 6), expect.closeTo(300, 6)]);
    c.resize(700, 600, PADDING);
    expect(c.worldToScreen(...middle)).toEqual([expect.closeTo(350, 6), expect.closeTo(302, 6)]);
    c.fit();
    expect(inSight(c, ROOM, [700, 600], PADDING)).toEqual([expect.closeTo(1, 9), expect.closeTo(1, 9)]);
  });

  it('drops a running move when the stage is resized: it ends at its goal in the new size', () => {
    const c = camera();
    c.step(1);
    c.tick(0);
    c.tick(50);
    c.resize(700, 600);
    expect([c.moving, c.zoom]).toEqual([false, 1.12]);
  });
});

// Issue #12: "Toggling Iso ↔ Plan switches instantaneously with zero lost selections, walks, or state."
describe('another way to look at the floor', () => {
  const TILES = [18, 30, 42, 54];
  /** The tile that is in the middle of the stage, in the room. */
  const middle = (c: Camera) => ISOMETRIC.unproject(...c.screenToWorld(STAGE[0] / 2, STAGE[1] / 2));

  it('shows all of it when all of it was to be seen, as large as the stage allows', () => {
    for (const tiles of TILES) {
      const [room, plan] = [floorBounds(tiles, 13), planBounds(tiles, 13)];
      const c = camera(room);
      expect(c.setFloor(plan, 0, PLAN)).toBe(true);
      expect(inSight(c, plan, STAGE)).toEqual([expect.closeTo(1, 9), expect.closeTo(1, 9)]);
      expect([c.fitted, c.moving, c.zoom]).toEqual([true, false, c.fitZoom]);
      expect(Math.max((plan.w * c.scale) / STAGE[0], (plan.h * c.scale) / STAGE[1])).toBeCloseTo(1, 9);
      // As if it had never been anything else.
      const fresh = new Camera();
      fresh.setFloor(plan, 0, PLAN);
      fresh.fitToViewport(plan, ...STAGE);
      expect([c.base, c.zoom, c.x, c.y]).toEqual([fresh.base, fresh.zoom, fresh.x, fresh.y]);
      // And back again.
      const before = camera(room);
      c.setFloor(room, 0, ISOMETRIC);
      expect([c.base, c.zoom, c.x, c.y]).toEqual([before.base, before.zoom, before.x, before.y]);
    }
  });

  it('never draws the base room of the plan wider than 1080 px either', () => {
    const c = camera(ROOM, [1900, 1200]);
    c.setFloor(PLAN.room, 0, PLAN);
    expect(PLAN.room.w * c.scale).toBeCloseTo(1080, 9);
  });

  it('keeps the zoom and the tile in the middle of a view that somebody has moved', () => {
    const rnd = random(311);
    const seen = { exact: 0, held: 0 };
    for (let i = 0; i < 400; i++) {
      const tiles = TILES[i % 4];
      const [room, plan] = [floorBounds(tiles, 13), planBounds(tiles, 13)];
      const c = camera(room);
      c.zoomTo(0.5 + rnd(), rnd() * STAGE[0], rnd() * STAGE[1]);
      c.panBy((rnd() - 0.5) * 700, (rnd() - 0.5) * 300);
      const [zoom, tile] = [c.zoom, middle(c)];
      if (c.fitted) continue;
      c.setFloor(plan, 0, PLAN);
      expect([c.zoom, c.fitted, c.moving]).toEqual([zoom, false, false]);
      // What the tile lacks to the middle, on either axis.
      const at = c.worldToScreen(...PLAN.project(...tile));
      const [dx, dy] = STAGE.map((size, axis) => (Math.abs(size / 2 - at[axis]) < 1e-6 ? 0 : size / 2 - at[axis]));
      if (dx || dy) {
        // The plan is flatter than the room, and no floor can leave the stage: it is as near as it can be.
        seen.held++;
        expect([c.panBy(dx, 0), c.panBy(0, dy)]).toEqual([false, false]);
      } else {
        seen.exact++;
        c.setFloor(room, 0, ISOMETRIC);
        const back = middle(c);
        expect(Math.hypot(back[0] - tile[0], back[1] - tile[1])).toBeLessThan(1e-6);
      }
    }
    expect(Math.min(seen.exact, seen.held)).toBeGreaterThan(80);
  });

  // The plan is flatter than the room: the tile in the middle of the one may not get into the middle
  // of the other. That must not add up.
  it('is where it was for whoever turns back, unless they have moved it meanwhile', () => {
    const rnd = random(312);
    const at = (c: Camera) => [c.zoom, c.x, c.y];
    const seen = { still: 0, moved: 0 };
    for (let i = 0; i < 400; i++) {
      const tiles = TILES[i % 4];
      const [room, plan] = [floorBounds(tiles, 13), planBounds(tiles, 13)];
      const c = camera(room);
      c.zoomTo(0.5 + rnd(), rnd() * STAGE[0], rnd() * STAGE[1]);
      c.panBy((rnd() - 0.5) * 700, (rnd() - 0.5) * 300);
      if (c.fitted) continue;
      const before = at(c);
      c.setFloor(plan, 0, PLAN);
      const there = at(c);
      for (let turns = 0; turns < 2; turns++) {
        c.setFloor(room, 0, ISOMETRIC);
        expect(at(c)).toEqual(before);
        c.setFloor(plan, 0, PLAN);
        expect(at(c)).toEqual(there);
      }
      seen.still++;
      if (!c.panBy(60, 0)) continue;
      const tile = PLAN.unproject(...c.screenToWorld(STAGE[0] / 2, STAGE[1] / 2));
      c.setFloor(room, 0, ISOMETRIC);
      const [x, y] = c.worldToScreen(...ISOMETRIC.project(...tile));
      if (Math.hypot(x - STAGE[0] / 2, y - STAGE[1] / 2) < 1e-6) seen.moved++;
    }
    expect(Math.min(seen.still, seen.moved)).toBeGreaterThan(200);
  });

  it('is where it was after a wing was built meanwhile, too, but not on a stage of another size', () => {
    const start = () => {
      const c = camera();
      c.zoomTo(1.25);
      c.panBy(-90, 40);
      const before = [c.zoom, c.x, c.y];
      c.setFloor(PLAN.room, 0, PLAN);
      return { c, before };
    };
    const [grown, resized] = [start(), start()];
    grown.c.setFloor(planBounds(30, 13), 360);
    grown.c.setFloor(floorBounds(30, 13), 0, ISOMETRIC);
    expect([grown.c.zoom, grown.c.x, grown.c.y]).toEqual(grown.before);
    const { c, before } = resized;
    c.resize(700, 600);
    const tile = PLAN.unproject(...c.screenToWorld(350, 300));
    c.setFloor(ROOM, 0, ISOMETRIC);
    expect([c.zoom, c.x, c.y]).not.toEqual(before);
    expect(c.worldToScreen(...ISOMETRIC.project(...tile))).toEqual([expect.closeTo(350, 6), expect.closeTo(300, 6)]);
  });

  it('is there at once, and a move under way with it, at its goal', () => {
    const c = camera();
    c.step(1);
    c.tick(0);
    c.tick(100);
    expect(c.moving).toBe(true);
    expect(c.zoom).toBeLessThan(1.12);
    const { version } = c;
    c.setFloor(PLAN.room, 360, PLAN);
    expect([c.moving, c.zoom, c.version]).toEqual([false, 1.12, version + 1]);
  });

  it('is nothing new to a floor that is looked at like that', () => {
    const c = camera();
    const { version } = c;
    expect([c.setFloor(ROOM, 0, ISOMETRIC), c.setFloor(ROOM), c.version]).toEqual([false, false, version]);
    c.setFloor(PLAN.room, 0, PLAN);
    expect([c.setFloor(PLAN.room), c.version]).toEqual([false, version + 1]);
    // A new wing is fitted in the plan as it is in the room, without a word about the projection.
    expect(c.setFloor(planBounds(30, 13), 360)).toBe(true);
    expect(c.moving).toBe(true);
    settle(c);
    expect(inSight(c, planBounds(30, 13), STAGE)).toEqual([expect.closeTo(1, 9), expect.closeTo(1, 9)]);
  });

  it('waits for a stage that has no size yet', () => {
    const c = new Camera();
    c.fitToViewport(ROOM, 0, 0);
    c.setFloor(PLAN.room, 0, PLAN);
    c.resize(...STAGE);
    expect(inSight(c, PLAN.room, STAGE)).toEqual([expect.closeTo(1, 9), expect.closeTo(1, 9)]);
    expect([c.zoom, c.fitted]).toEqual([1, true]);
  });
});

describe('the overlay’s transform', () => {
  it('puts children at world × base exactly where the canvas draws them', () => {
    const rnd = random(9);
    const c = camera(WINGS[0]);
    for (let i = 0; i < 500; i++) {
      c.zoomBy(0.8 + rnd() * 0.5, rnd() * 900, rnd() * 600);
      c.panBy((rnd() - 0.5) * 300, (rnd() - 0.5) * 300);
      const css = /^translate3d\((-?[\d.]+)px, (-?[\d.]+)px, 0\) scale\(([\d.]+)\)$/.exec(c.toCssTransform()) ?? [];
      expect(css).toHaveLength(4);
      const [tx, ty, zoom] = css.slice(1).map(Number);
      const [wx, wy] = project(rnd() * 30, rnd() * 13);
      const [x, y] = c.worldToScreen(wx, wy);
      expect(Math.abs(wx * c.base * zoom + tx - x)).toBeLessThan(0.02);
      expect(Math.abs(wy * c.base * zoom + ty - y)).toBeLessThan(0.02);
      const back = c.screenToWorld(x, y);
      expect(Math.hypot(back[0] - wx, back[1] - wy)).toBeLessThan(1e-6);
    }
  });

  it('changes version exactly when it or the floor changes', () => {
    const c = camera();
    const { version } = c;
    expect([c.fit(), c.step(-1), c.resize(...STAGE), c.setFloor(floorBounds(18, 13))]).toEqual([false, false, false, false]);
    expect(c.version).toBe(version);
    c.panBy(5, 0);
    expect(c.version).toBe(version + 1);
    // A wing is built beside a view that somebody has moved: it stays where it is, and there is more
    // to zoom out to.
    const { zoom, x, y, fitZoom } = c;
    expect(c.setFloor(WINGS[0])).toBe(false);
    expect([c.zoom, c.x, c.y]).toEqual([zoom, x, y]);
    expect(c.fitZoom).toBeLessThan(fitZoom);
    expect(c.version).toBe(version + 2);
  });

  it('lands at once with reduced motion', () => {
    const c = camera();
    c.instant = true;
    c.step(1);
    expect([c.moving, c.zoom]).toEqual([false, 1.12]);
    c.fit(360);
    expect([c.moving, c.zoom]).toEqual([false, 1]);
  });

  it('ends a move under way at its goal when it is to land at once', () => {
    const c = camera();
    c.step(1);
    c.tick(0);
    c.tick(100);
    expect(c.zoom).toBeLessThan(1.12);
    const { version } = c;
    c.instant = true;
    expect([c.moving, c.zoom, c.version, c.instant]).toEqual([false, 1.12, version + 1, true]);
    // Without a move there is nothing to end, and afterwards moves take their time again.
    c.instant = true;
    expect(c.version).toBe(version + 1);
    c.instant = false;
    c.step(1);
    expect([c.moving, c.zoom, c.instant]).toEqual([true, 1.12, false]);
  });
});
