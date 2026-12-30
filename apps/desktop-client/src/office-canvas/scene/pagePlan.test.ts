// @vitest-environment node
// The baked page of plan P3.3: every picture whole and on its own, as sharp as the screen needs, and
// within the memory the plan allows.

import { Container } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { Camera, SCALE_MAX, ZOOM_MAX } from '../camera';
import { drawnLayout, floorLayout } from '../fixtures';
import { boxOutline, contains, floorBounds } from '../projection';
import { random } from '../testing';
import { BORDER, effectiveDensity, planPage, type Extent, type PagePlan } from './pagePlan';
import { scenePictures } from './room';

/** A page with its copy at half size, in MB. */
const megabytes = (plan: PagePlan) => (plan.width * plan.height * 4 * 1.25) / 1e6;
/** Up to which zoom the pictures are not enlarged, in a stage as wide as the room is ever drawn. */
const sharpTo = (plan: PagePlan, density: number) => (plan.scale / (SCALE_MAX * density)) * ZOOM_MAX;

/** Pictures of random sizes: some cut, some with an outline, some tiny, at any place in the world. */
function randomPictures(rnd: () => number): Extent[] {
  return Array.from({ length: 1 + Math.floor(rnd() * 24) }, (_, i): Extent => {
    const [x, y] = [rnd() * 900 - 200, rnd() * 700 - 100];
    if (i % 7 === 3) {
      const outline = boxOutline(rnd() * 5, rnd() * 5, 1 + rnd() * 40, 1 + rnd() * 14, rnd() * 160, -16);
      const [xs, ys] = [outline.map((p) => p[0]), outline.map((p) => p[1])];
      return { outline, bounds: { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) } };
    }
    const [w, h] = [1 + rnd() * 200, 1 + rnd() * 200];
    const cuts = i % 5 === 1 ? [0.2, 0.5, 0.8].map((t) => x + w * t) : undefined;
    return { bounds: { x, y, w, h }, cuts };
  });
}

const DENSITIES = [1, 1.25, 1.5, 2, 3];

describe('a baked page', () => {
  it('gives every piece a place of its own, border included, on px that can be halved', () => {
    const rnd = random(31);
    const wrong: unknown[] = [];
    let pieces = 0;
    for (let run = 0; run < 150; run++) {
      const plan = planPage(randomPictures(rnd), DENSITIES[run % DENSITIES.length]);
      const taken = plan.pieces.flat().map((p) => ({ x0: p.x - BORDER, y0: p.y - BORDER, x1: p.x + p.w + BORDER, y1: p.y + p.h + BORDER, all: [p.x, p.y, p.w, p.h] }));
      pieces += taken.length;
      if ([plan.width, plan.height, ...taken.flatMap((t) => t.all)].some((v) => v % 2 !== 0)) wrong.push(['odd', run]);
      taken.forEach((a, i) => {
        if (a.x0 < 0 || a.y0 < 0 || a.x1 > plan.width || a.y1 > plan.height || a.x1 - a.x0 <= 2 * BORDER || a.y1 - a.y0 <= 2 * BORDER) wrong.push(['outside', run, a]);
        for (const b of taken.slice(i + 1)) if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) wrong.push(['overlap', run, a, b]);
      });
    }
    expect(wrong).toEqual([]);
    expect(pieces).toBeGreaterThan(2000);
  });

  it('keeps every picture whole: each point of it is in exactly one piece', () => {
    const rnd = random(32);
    const wrong: unknown[] = [];
    for (let run = 0; run < 150; run++) {
      const pictures = randomPictures(rnd);
      const plan = planPage(pictures, DENSITIES[run % DENSITIES.length]);
      pictures.forEach(({ bounds, outline }, i) => {
        for (let k = 0; k < 40; k++) {
          const [x, y] = [bounds.x + rnd() * bounds.w, bounds.y + rnd() * bounds.h];
          if (outline && !contains(outline, x, y)) continue;
          const [px, py] = [x * plan.scale, y * plan.scale];
          const holders = plan.pieces[i].filter((p) => px >= p.left && px < p.left + p.w && py >= p.top && py < p.top + p.h);
          if (holders.length !== 1) wrong.push({ run, i, x, y, holders: holders.length });
        }
      });
    }
    expect(wrong).toEqual([]);
  });

  it('puts the pieces of a picture side by side, cut where it was told to', () => {
    const { scale, pieces } = planPage([{ bounds: { x: 100, y: 50, w: 144, h: 80 }, cuts: [136, 172, 208] }], 1);
    expect(pieces[0]).toHaveLength(4);
    pieces[0].slice(1).forEach((piece, i) => {
      const before = pieces[0][i];
      expect(piece.left).toBe(before.left + before.w);
      // To the nearest even px.
      expect(Math.abs(piece.left - [136, 172, 208][i] * scale)).toBeLessThanOrEqual(2);
    });
  });

  it('cuts a picture with an outline into columns that are no taller than the outline there', () => {
    const outline = boxOutline(-0.3, -0.3, 54.3, 13.3, 166, -16);
    const bounds = { ...floorBounds(54, 13) };
    const whole = planPage([{ bounds }], 1);
    const columns = planPage([{ bounds, outline }], 1);
    expect(columns.pieces[0].length).toBeGreaterThan(8);
    // Three wings fill 40 % of the rectangle around them.
    expect(columns.scale).toBeGreaterThan(whole.scale * 1.3);
    for (const p of columns.pieces[0]) expect(p.w).toBeLessThanOrEqual(256);
  });

  it('has room for a single px and for a picture larger than any page', () => {
    const tiny = planPage([{ bounds: { x: 3, y: 4, w: 0.2, h: 0.2 } }], 1);
    expect(tiny.pieces[0]).toHaveLength(1);
    const huge = planPage([{ bounds: { x: -9000, y: 0, w: 30_000, h: 900 } }], 2);
    expect(Math.max(huge.width, huge.height)).toBeLessThanOrEqual(4096);
    expect(huge.pieces[0][0].w / huge.scale).toBeGreaterThanOrEqual(30_000);
  });
});

describe('the page of a real office', () => {
  const offices = [8, 16, 24, 32].flatMap((people) => (['day', 'night'] as const).map((mode) => ({ people, mode })));
  const extents = ({ people, mode }: (typeof offices)[number]) =>
    scenePictures(floorLayout(people), mode).map(({ parts, cuts, outline }): Extent => {
      const root = new Container();
      for (const part of parts) root.addChild(part());
      const { x, y, width, height } = root.getLocalBounds();
      return { bounds: { x, y, w: width, h: height }, cuts, outline };
    });

  it('is sharp at every zoom on a normal screen, up to two wings', () => {
    // MB with the copy at half size, for no wing up to three: the plan allows 12 and 20 for everything on the floor.
    const limits = [8, 11.5, 14.5, 16];
    offices.forEach((office, i) => {
      const plan = planPage(extents(office), 1);
      expect(megabytes(plan)).toBeLessThanOrEqual(limits[Math.floor(i / 2)]);
      expect(sharpTo(plan, 1)).toBeGreaterThanOrEqual(office.people <= 24 ? 1.5 : 1.4);
    });
  });

  it('is sharp in the 1440 × 900 window at every zoom on a screen of density 2, and never above 42 MB', () => {
    // There the stage is 934 px wide and the room is drawn at 0.794 px per world px.
    const window = new Camera();
    window.fitToViewport(floorBounds(18, 13), 934, 624);
    const limits = [23, 32, 42, 42];
    offices.forEach((office, i) => {
      const plan = planPage(extents(office), 2);
      expect(megabytes(plan)).toBeLessThanOrEqual(limits[Math.floor(i / 2)]);
      if (office.people <= 24) expect(plan.scale).toBeGreaterThanOrEqual(window.base * ZOOM_MAX * 2);
    });
  });

  it('validates effectiveDensity and hostile inputs without hanging', () => {
    expect(effectiveDensity(1)).toBe(1);
    expect(effectiveDensity(1.5)).toBe(1.5);
    expect(effectiveDensity(2)).toBe(1.75);
    expect(effectiveDensity(3)).toBe(1.75);
    for (const bad of [0, -2, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => effectiveDensity(bad)).toThrow(RangeError);
      expect(() => planPage([{ bounds: { x: 0, y: 0, w: 100, h: 100 } }], bad)).toThrow(RangeError);
    }
    expect(planPage([], 1)).toMatchObject({ width: 2, height: 2, pieces: [] });
    expect(() => planPage([{ bounds: { x: 0, y: 0, w: Number.NaN, h: 10 } }], 1)).toThrow(RangeError);
    expect(() => planPage([{ bounds: { x: 0, y: 0, w: -5, h: 10 } }], 1)).toThrow(RangeError);
    expect(() => planPage([{ bounds: { x: 0, y: 0, w: 10, h: 10 } }], 1, 4)).toThrow(RangeError);

    // Unsorted / out-of-bounds cuts are clamped & sorted cleanly.
    const badCuts = planPage([{ bounds: { x: 100, y: 50, w: 100, h: 50 }, cuts: [180, 120, -50, 500, Number.NaN] }], 1);
    expect(badCuts.pieces[0].length).toBe(3);
    badCuts.pieces[0].slice(1).forEach((p, i) => expect(p.left).toBe(badCuts.pieces[0][i].left + badCuts.pieces[0][i].w));

    // Disjoint outline falls back to full bounds height instead of NaN.
    const disjoint = planPage([{ bounds: { x: 0, y: 0, w: 100, h: 50 }, outline: [[500, 500], [600, 500], [600, 600]] }], 1);
    expect(disjoint.pieces[0].every((p) => Number.isFinite(p.top) && p.h >= 2)).toBe(true);

    // Un-packable overflow throws RangeError instead of looping forever.
    const tooMany = Array.from({ length: 100_000 }, (_, i) => ({ bounds: { x: i * 10, y: 0, w: 10, h: 10 } }));
    expect(() => planPage(tooMany, 1)).toThrow(RangeError);
  });

  it('packs 0–3 wings cleanly within maxSide = 2048 with zero overlaps', () => {
    for (const people of [8, 16, 24, 32]) {
      const plan = planPage(extents({ people, mode: 'day' }), 1, 2048);
      expect(plan.width).toBeLessThanOrEqual(2048);
      expect(plan.height).toBeLessThanOrEqual(2048);
      const taken = plan.pieces.flat().map((p) => ({ x0: p.x - BORDER, y0: p.y - BORDER, x1: p.x + p.w + BORDER, y1: p.y + p.h + BORDER }));
      taken.forEach((a, i) => {
        expect(a.x0).toBeGreaterThanOrEqual(0);
        expect(a.y0).toBeGreaterThanOrEqual(0);
        expect(a.x1).toBeLessThanOrEqual(plan.width);
        expect(a.y1).toBeLessThanOrEqual(plan.height);
        for (const b of taken.slice(i + 1)) expect(a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1).toBe(false);
      });
    }
  });

  it('holds everything there is, also in the drawing’s own room', () => {
    const pictures = scenePictures(drawnLayout(), 'day');
    expect(pictures.map((p) => p.id)).toEqual(
      ['room', 'rack-1', 'rack-2', 'ceo-desk', 'ceo-desk-chair', 'glass-front', 'glass-side', 'shelf-1', 'shelf-2', 'table', 'sofa', 'lamp', 'plant-1', 'glass-door'],
    );
    expect(new Set(pictures.map((p) => p.id)).size).toBe(pictures.length);
  });
});
