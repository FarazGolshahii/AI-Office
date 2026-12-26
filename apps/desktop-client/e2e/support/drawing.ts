// `design/Office-Iso.dc.html` as an SVG, drawn by the browser itself, to hold against the canvas
// (plan P3.3 "matches Office-Iso", P3.4).

import type { Locator } from '@playwright/test';
import { Camera } from '../../src/office-canvas/camera';
import { drawnLayout, officeScene, type OfficeScene } from '../../src/office-canvas/fixtures';
import { floorModel } from '../../src/office-canvas/floorModel';
import { WalkController, type Walker } from '../../src/office-canvas/pathfinding/walker';
import { floorBounds, project, ROOM_H, ROOM_W, type Pt } from '../../src/office-canvas/projection';
import { artboardParts, artboardTables, artboardWalk, WALKING_MIA, type ArtboardShape, type ArtboardTheme } from '../../src/office-canvas/testing';

/** A shape of the artboard, perhaps not where the artboard has it. */
interface DrawnShape extends ArtboardShape {
  moved?: Pt;
}

const pathOf = (points: readonly Pt[]) => points.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('');

/**
 * A scene as the artboard paints it. Three things in it are the app's: how its people look, the way
 * Mia takes to Ravi, and how far she is on it `walked` ms after she got up.
 */
export function drawnOffice(scene: OfficeScene, theme: ArtboardTheme, selected = '', walked = 0): DrawnShape[] {
  const office = officeScene(scene);
  const { layout, people } = floorModel(office, { mode: theme, perspective: 'iso', selectedId: selected, reducedMotion: false });
  const parts = artboardParts(scene, theme, selected, Object.fromEntries(people.map((p) => [p.id, p.look])));
  const { room, route, halos, standing, mia } = artboardWalk(parts, selected);
  // Two plants have sizes of their own in the drawing; `drawnLayout` leaves them out.
  const things: { k: number; sh: DrawnShape[] }[] = standing.filter((_, i) => i !== 3 && i !== 4);
  const marks: DrawnShape[] = [...halos];

  const walks = new WalkController();
  walks.setFloor(drawnLayout(layout), new Map(people.map((p) => [p.id, p.at])), 0);
  for (const walk of office.walks) walks.add(walk);
  walks.update(0);
  walks.update(walked);
  for (const { x, y, trip } of walks.walkers) {
    const [from, to] = [project(WALKING_MIA.x, WALKING_MIA.y), project(x, y)];
    const hers = (shapes: readonly ArtboardShape[]) => shapes.map((s): DrawnShape => ({ ...s, moved: [to[0] - from[0], to[1] - from[1]] }));
    things.push({ k: x + y, sh: hers(mia.figure) });
    marks.unshift(...drawnRoute(route, trip));
    marks.push(...hers(mia.halo));
  }
  return [...parts.base, ...room, ...marks, ...parts.wl, ...things.sort((a, b) => a.k - b.k).flatMap((o) => o.sh)];
}

/**
 * The artboard's dots and chevron on a way of ours. The dots are as wide as DS-Floor-Kit has them.
 */
function drawnRoute([dots, chevron]: readonly ArtboardShape[], { stops, goal }: Walker['trip']): DrawnShape[] {
  const [before, end] = [stops[goal - 1], stops[goal]];
  const length = Math.hypot(end.x - before.x, end.y - before.y);
  const [dx, dy] = [(end.x - before.x) / length, (end.y - before.y) / length];
  const arm = (side: number) => project(end.x - 0.3 * dx - side * dy, end.y - 0.3 * dy + side * dx);
  return [
    { ...dots, w: 2.5, d: pathOf(stops.slice(0, goal + 1).map((s) => project(s.x, s.y))) },
    { ...chevron, d: pathOf([arm(0.19), project(end.x, end.y), arm(-0.19)]) },
  ];
}

export interface Difference {
  /**
   * Px that cannot come from smoothing an edge in another way: their red, green or blue is more than
   * 24 of 255 levels outside the range of the 3 × 3 px around the same place in the other picture.
   */
  wrong: number;
  /** Mean difference of all px, in levels. */
  mean: number;
  /**
   * The room is made of upright pieces. Where two of them do not meet exactly, a whole column of px
   * is off, but not the ones beside it: the largest share of a column of which that is true, in
   * percent.
   */
  seam: number;
}

/**
 * The drawing as it would lie on a stage of this size, where the canvas shows the whole base room.
 */
function drawingSvg(shapes: readonly DrawnShape[], theme: ArtboardTheme, width: number, height: number): string {
  const camera = new Camera();
  camera.fitToViewport(floorBounds(ROOM_W, ROOM_H), width, height);
  const [x, y] = camera.screenToWorld(0, 0);
  const { sky1, sky2 } = artboardTables(theme).C;
  const paths = shapes.map(
    (s) =>
      `<path d="${s.d}" fill="${s.f}" stroke="${s.s}" stroke-width="${s.w}" opacity="${s.o}" stroke-dasharray="${s.da}" stroke-linecap="round" stroke-linejoin="round" filter="${s.fl}" transform="translate(${s.moved ?? '0 0'})"/>`,
  );
  return `<svg viewBox="${x} ${y} ${width / camera.scale} ${height / camera.scale}" style="position:absolute;inset:0;width:100%;height:100%"><defs>
    <linearGradient id="oi-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sky1}"/><stop offset="1" stop-color="${sky2}"/></linearGradient>
    <filter id="oi-soft" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="9"/></filter>
    <filter id="oi-blur" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="16"/></filter></defs>${paths.join('')}</svg>`;
}

/** Shows the drawing in the place of the canvas and compares two pictures of the stage. */
export async function differenceFrom(stage: Locator, shapes: readonly DrawnShape[], theme: ArtboardTheme): Promise<Difference> {
  const canvas = await stage.screenshot();
  const { width, height } = (await stage.boundingBox())!;
  await stage.evaluate((el, svg) => {
    el.querySelector('canvas')!.style.visibility = 'hidden';
    el.insertAdjacentHTML('beforeend', svg);
  }, drawingSvg(shapes, theme, width, height));
  const drawing = await stage.screenshot();
  await stage.evaluate((el) => {
    el.querySelector('canvas')!.style.visibility = '';
    el.querySelector('svg')!.remove();
  });
  return differenceOf(stage, canvas, drawing);
}

/** Compares two pictures of the stage. */
export function differenceOf(stage: Locator, one: Buffer, other: Buffer): Promise<Difference> {
  return stage.evaluate(
    async (_, pictures) => {
      let [width, height] = [0, 0];
      const [a, b] = await Promise.all(
        pictures.map(async (png) => {
          const image = new Image();
          image.src = `data:image/png;base64,${png}`;
          await image.decode();
          ({ width, height } = image);
          const context = new OffscreenCanvas(width, height).getContext('2d')!;
          context.drawImage(image, 0, 0);
          return context.getImageData(0, 0, width, height).data;
        }),
      );
      const all = a.length / 4;
      const apart = (at: number) => Math.abs(a[at] - b[at]);
      const off = Uint8Array.from({ length: all }, (_, i) => Math.max(apart(i * 4), apart(i * 4 + 1), apart(i * 4 + 2)));
      /**
       * How far a px of one picture is outside the range of the px around its place in the other
       * one.
       */
      const outside = (one: Uint8ClampedArray, other: Uint8ClampedArray, x: number, y: number, channel: number) => {
        let [least, most] = [255, 0];
        for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v++) {
          for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u++) {
            const level = other[(v * width + u) * 4 + channel];
            least = Math.min(least, level);
            most = Math.max(most, level);
          }
        }
        const level = one[(y * width + x) * 4 + channel];
        return Math.max(least - level, level - most);
      };
      const alone = new Array<number>(width).fill(0);
      let [wrong, sum] = [0, 0];
      off.forEach((v, i) => {
        const [x, y] = [i % width, Math.floor(i / width)];
        sum += v;
        if (v > Math.max(off[i - 1], off[i + 1]) + 1) alone[x]++;
        // Few px are off by that much at all.
        if (v > 24 && [0, 1, 2].some((c) => outside(a, b, x, y, c) > 24 || outside(b, a, x, y, c) > 24)) wrong++;
      });
      return { wrong, mean: sum / all, seam: (Math.max(...alone) / height) * 100 };
    },
    [one, other].map((png) => png.toString('base64')),
  );
}
