// @vitest-environment node
// The camera of plan P3.2: fitting, the HUD's steps, wheel and pinch about the cursor, panning that
// cannot lose the floor, and the one transform the HTML overlay follows.

import { describe, expect, it } from 'vitest';
import { Camera, SCALE_MAX, wheelFactor, ZOOM_MAX, ZOOM_MIN, ZOOM_PRESETS, ZOOM_STEP_MS } from './camera';
import { floorBounds, project, type Bounds } from './projection';
import { random } from './testing';

const ROOM = floorBounds(18, 13);
const WINGS = [30, 42, 54].map((w) => floorBounds(w, 13));
/** The stage of the 1440 × 900 reference window. */
const STAGE = [934, 624.25] as const;

function camera(floor: Bounds = ROOM, stage: readonly [number, number] = STAGE): Camera {
  const c = new Camera();
  c.fitToViewport(floor, ...stage);
  return c;
}

/** Runs a move to its end. */
function settle(c: Camera, from = 1000): void {
  c.tick(from);
  c.tick(from + 1000);
  expect(c.moving).toBe(false);
}

/** How much of the smaller of floor and stage is in sight, per axis (0 … 1). */
function inSight(c: Camera, floor: Bounds, [w, h]: readonly [number, number]): [number, number] {
  const [x0, y0] = c.worldToScreen(floor.x, floor.y);
  const [x1, y1] = c.worldToScreen(floor.x + floor.w, floor.y + floor.h);
  const share = (a: number, b: number, stage: number) => (Math.min(b, stage) - Math.max(a, 0)) / Math.min(b - a, stage);
  return [share(x0, x1, w), share(y0, y1, h)];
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

  it('waits for a stage that has no size yet', () => {
    const c = new Camera();
    c.fitToViewport(WINGS[1], 0, 0);
    expect(c.resize(0, 500)).toBe(false);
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

  it('takes 240 ms, keeps the middle of the stage still, and starts with the first frame', () => {
    const c = camera();
    const middle = c.screenToWorld(STAGE[0] / 2, STAGE[1] / 2);
    expect(c.step(1)).toBe(true);
    expect([c.zoom, c.moving]).toEqual([1, true]);
    let last = 0;
    for (let t = 0; t < ZOOM_STEP_MS; t += 16) {
      expect(c.tick(5000 + t)).toBe(true);
      expect(c.zoom).toBeGreaterThanOrEqual(last);
      const [x, y] = c.worldToScreen(...middle);
      expect(x).toBeCloseTo(STAGE[0] / 2, 6);
      expect(y).toBeCloseTo(STAGE[1] / 2, 6);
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
      else if (pick < 0.94) c.resize(...(stage = [200 + rnd() * 1800, 200 + rnd() * 1200]));
      else if (pick < 0.97) c.setFloor((floor = floors[Math.floor(rnd() * 4)]), rnd() < 0.5 ? 360 : 0);
      else c.fit();
      if (c.moving) settle(c, i * 5000);
      least = Math.min(least, ...inSight(c, floor, stage));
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

  it('drops a running move when the stage is resized: it ends at its goal in the new size', () => {
    const c = camera();
    c.step(1);
    c.tick(0);
    c.tick(50);
    c.resize(700, 600);
    expect([c.moving, c.zoom]).toEqual([false, 1.12]);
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

  it('changes version exactly when it changes', () => {
    const c = camera();
    const { version } = c;
    expect([c.fit(), c.step(-1), c.resize(...STAGE), c.setFloor(floorBounds(18, 13))]).toEqual([false, false, false, false]);
    expect(c.version).toBe(version);
    c.panBy(5, 0);
    expect(c.version).toBe(version + 1);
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
