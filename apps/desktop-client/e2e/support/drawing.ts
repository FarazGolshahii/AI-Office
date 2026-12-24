// `design/Office-Iso.dc.html` as an SVG, drawn by the browser itself, to hold against the canvas
// (plan P3.3 "matches Office-Iso", P3.4).

import type { Locator } from '@playwright/test';
import { Camera } from '../../src/office-canvas/camera';
import { floorBounds, ROOM_H, ROOM_W } from '../../src/office-canvas/projection';
import { artboardParts, artboardTables, type ArtboardShape, type ArtboardTheme } from '../../src/office-canvas/testing';

/** The empty room: what the artboard paints apart from people, their desks and their routes. */
export function drawnRoom(theme: ArtboardTheme): ArtboardShape[] {
  const { base, dec, wl, objs } = artboardParts('live', theme);
  // Two plants have sizes of their own in the drawing; `drawnLayout` leaves them out.
  const furniture = objs.slice(0, 14).filter((_, i) => i !== 3 && i !== 4);
  return [...base, ...dec.slice(0, 6), ...wl, ...furniture.sort((a, b) => a.k - b.k).flatMap((o) => o.sh)];
}

export interface Difference {
  /** Share of px whose red, green or blue is off by more than 32 of 255 levels, in percent. */
  clear: number;
  /** Mean difference of all px, in levels. */
  mean: number;
  /**
   * The room is made of upright pieces. Where two of them do not meet exactly, a whole column of px
   * is off, but not the ones beside it: the largest share of a column of which that is true, in percent.
   */
  seam: number;
}

/** The drawing as it would lie on a stage of this size, where the canvas shows the whole base room. */
export function drawingSvg(shapes: readonly ArtboardShape[], theme: ArtboardTheme, width: number, height: number): string {
  const camera = new Camera();
  camera.fitToViewport(floorBounds(ROOM_W, ROOM_H), width, height);
  const [x, y] = camera.screenToWorld(0, 0);
  const { sky1, sky2 } = artboardTables(theme).C;
  const paths = shapes.map(
    (s) =>
      `<path d="${s.d}" fill="${s.f}" stroke="${s.s}" stroke-width="${s.w}" opacity="${s.o}" stroke-dasharray="${s.da}" stroke-linecap="round" stroke-linejoin="round" filter="${s.fl}"/>`,
  );
  return `<svg viewBox="${x} ${y} ${width / camera.scale} ${height / camera.scale}" style="position:absolute;inset:0;width:100%;height:100%"><defs>
    <linearGradient id="oi-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sky1}"/><stop offset="1" stop-color="${sky2}"/></linearGradient>
    <filter id="oi-soft" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="9"/></filter>
    <filter id="oi-blur" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="16"/></filter></defs>${paths.join('')}</svg>`;
}

/** Shows the drawing in the place of the canvas and compares two pictures of the stage. */
export async function differenceFrom(stage: Locator, shapes: readonly ArtboardShape[], theme: ArtboardTheme): Promise<Difference> {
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
  return stage.evaluate(
    async (_, pictures) => {
      let width = 0;
      const [a, b] = await Promise.all(
        pictures.map(async (png) => {
          const image = new Image();
          image.src = `data:image/png;base64,${png}`;
          await image.decode();
          width = image.width;
          const canvas = new OffscreenCanvas(image.width, image.height);
          const context = canvas.getContext('2d')!;
          context.drawImage(image, 0, 0);
          return context.getImageData(0, 0, image.width, image.height).data;
        }),
      );
      const all = a.length / 4;
      const off = Array.from({ length: all }, (_, i) => Math.max(...[0, 1, 2].map((c) => Math.abs(a[i * 4 + c] - b[i * 4 + c]))));
      const alone = new Array<number>(width).fill(0);
      off.forEach((v, i) => {
        if (v > Math.max(off[i - 1], off[i + 1]) + 1) alone[i % width]++;
      });
      const share = (n: number, of: number) => (n / of) * 100;
      return { clear: share(off.filter((v) => v > 32).length, all), mean: off.reduce((sum, v) => sum + v) / all, seam: share(Math.max(...alone), all / width) };
    },
    [canvas, drawing].map((png) => png.toString('base64')),
  );
}
