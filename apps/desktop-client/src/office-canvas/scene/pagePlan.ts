// Where everything goes on a baked page (plan P3.3). Seen from its corner a room is a diamond: with
// three wings, 60 % of the rectangle around it is empty. So the room is cut into narrow columns,
// each only as high as the room is there, and the furniture fills up the rest. That is 11 MB
// instead of 14 with one wing, and larger offices stay sharp for longer.

import { SCALE_MAX } from '../camera';
import { reach, type Bounds, type Outline, type Pt } from '../projection';

/** Something that needs a place on the page. */
export interface Extent {
  /** World px it covers. */
  readonly bounds: Bounds;
  /** World x of the vertical cuts that divide it into pieces, from left to right. */
  readonly cuts?: readonly number[];
  /** A convex outline it stays inside. Without cuts of its own, it is cut into columns to save space. */
  readonly outline?: Outline;
}

/** One piece of a picture. Everything is in px of the page and, apart from `left` and `top`, even. */
export interface Piece {
  /** What it shows: the world at the page's scale, from this px on. */
  readonly left: number;
  readonly top: number;
  readonly w: number;
  readonly h: number;
  /** Its place on the page. Around it, `BORDER` px more of the picture are drawn. */
  readonly x: number;
  readonly y: number;
}

export interface PagePlan {
  /** Px per world px. */
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  /** The pieces of every picture, from left to right. */
  readonly pieces: readonly (readonly Piece[])[];
}

/**
 * Px around each piece, drawn but never shown. Filtering looks a little past the edge of a piece:
 * it finds the rest of the picture there and not a neighbour on the page.
 */
export const BORDER = 2;
/** Widest column of a picture with an outline, in px. */
const COLUMN = 256;
/**
 * Pictures are as sharp as the largest zoom needs, on screens up to this density. A denser one shows
 * them 14 % enlarged, and only there: nobody sees it, and it saves a quarter of the memory.
 */
const DENSITY_MAX = 1.75;
/** Px of a page, at density 1 and the ceiling on sharp screens. With its half-size copy: 16 and 42 MB. */
const PIXELS = 3_200_000;
const PIXELS_SHARP = 8_400_000;
/** Longest side of a page. Every graphics card can do more. */
export const SIDE = 4096;
const MIN_SIDE = 2 * (BORDER + 1);
const MAX_ITERS = 64;
const MIN_SCALE = 1e-4;

/** Validated screen density capped to `DENSITY_MAX`. */
export function effectiveDensity(density: number): number {
  if (!Number.isFinite(density) || density <= 0) {
    throw new RangeError(`Invalid screen density: ${density}`);
  }
  return Math.min(density, DENSITY_MAX);
}

/** The smallest page that holds these pictures, as sharp as the limits allow. O(n²) per width tried. */
export function planPage(pictures: readonly Extent[], density: number, maxSide = SIDE): PagePlan {
  const effDensity = effectiveDensity(density);
  if (!Number.isFinite(maxSide) || maxSide < MIN_SIDE) {
    throw new RangeError(`Invalid atlas side limit: ${maxSide}`);
  }
  const sideLimit = Math.min(Math.floor(maxSide / 2) * 2, SIDE);
  for (const { bounds } of pictures) {
    if (
      !Number.isFinite(bounds.x) ||
      !Number.isFinite(bounds.y) ||
      !Number.isFinite(bounds.w) ||
      !Number.isFinite(bounds.h) ||
      bounds.w < 0 ||
      bounds.h < 0
    ) {
      throw new RangeError(`Invalid picture bounds: ${JSON.stringify(bounds)}`);
    }
  }
  let scale = SCALE_MAX * effDensity;
  if (pictures.length === 0) {
    return { scale, width: 2, height: 2, pieces: [] };
  }
  const limit = Math.min(PIXELS_SHARP, Math.round(PIXELS * effDensity * effDensity), sideLimit * sideLimit);
  // Every picture produces at least one piece of minimum padded size (2 + 2*BORDER)².
  const minPieceArea = (2 + 2 * BORDER) ** 2;
  if (pictures.length * minPieceArea > limit) {
    throw new RangeError(`Static scene pieces (${pictures.length} pictures) cannot fit within ${sideLimit}x${sideLimit} atlas limit`);
  }
  for (let iter = 0; iter < MAX_ITERS && scale >= MIN_SCALE; iter++) {
    const cuts = pictures.map((p) => cutUp(p, scale));
    const flat = cuts.flat();
    if (flat.length * minPieceArea > limit) {
      throw new RangeError(`Static scene pieces (${flat.length} pieces) cannot fit within ${sideLimit}x${sideLimit} atlas limit`);
    }
    const totalArea = flat.reduce((sum, p) => sum + (p.w + 2 * BORDER) * (p.h + 2 * BORDER), 0);
    if (flat.length > 64 && totalArea > limit) {
      // Shrink smoothly from the exact packed-area lower bound instead of running O(n²) packing or coarse 0.9× steps.
      scale *= Math.min(0.99, Math.sqrt(limit / totalArea));
      continue;
    }
    const page = pack(flat, sideLimit);
    if (page && page.width * page.height <= limit) {
      let n = 0;
      const pieces = cuts.map((piece) => piece.map((p): Piece => ({ ...p, x: page.places[n][0] + BORDER, y: page.places[n++][1] + BORDER })));
      return { scale, width: page.width, height: page.height, pieces };
    }
    scale *= page ? Math.min(0.99, Math.sqrt(limit / (page.width * page.height))) : 0.9;
  }
  throw new RangeError(`Static scene pieces (${pictures.length} pictures) cannot fit within ${sideLimit}x${sideLimit} atlas limit`);
}

type Cut = Omit<Piece, 'x' | 'y'>;

/** Even numbers of px, so that the page can be halved. */
const even = (v: number) => 2 * Math.ceil(v / 2);

function cutUp({ bounds, cuts, outline }: Extent, scale: number): Cut[] {
  const left = Math.floor(bounds.x * scale);
  const width = Math.max(2, even((bounds.x + bounds.w) * scale - left));
  const columns = outline ? Math.ceil(width / COLUMN) : 1;
  const inner = cuts
    ? [...cuts].filter((x) => Number.isFinite(x) && x > bounds.x && x < bounds.x + bounds.w).sort((a, b) => a - b).map((x) => x * scale - left)
    : Array.from({ length: columns - 1 }, (_, i) => ((i + 1) * width) / columns);
  const edges = [0];
  // No piece is empty, however close two cuts are.
  for (const x of [...inner, width]) edges.push(Math.max(even(x), edges[edges.length - 1] + 2));
  return edges.slice(1).map((to, i): Cut => {
    const from = edges[i];
    let [first, last] = [bounds.y, bounds.y + bounds.h];
    if (outline) {
      const [lo, hi] = reach(outline, 0, (left + from) / scale, (left + to) / scale);
      if (Number.isFinite(lo) && Number.isFinite(hi) && lo <= hi) [first, last] = [lo, hi];
    }
    // One px more on each side for the soft edge of what is drawn there.
    const top = Math.floor(first * scale) - 1;
    return { left: left + from, top, w: to - from, h: Math.max(2, even(last * scale + 1 - top)) };
  });
}

interface Page {
  width: number;
  height: number;
  places: Pt[];
}

/** Tries pages from narrow to wide and keeps the one with the fewest px. Null if none is short enough. */
function pack(pieces: readonly Cut[], sideLimit: number): Page | null {
  if (pieces.length === 0) return { width: 2, height: 2, places: [] };
  const sizes = pieces.map((p): Pt => [p.w + 2 * BORDER, p.h + 2 * BORDER]);
  const minWidth = Math.max(...sizes.map((s) => s[0]));
  if (!Number.isFinite(minWidth) || minWidth > sideLimit) return null;
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[b][1] - sizes[a][1] || sizes[b][0] - sizes[a][0]);
  let best: Page | null = null;
  for (let width = minWidth; width <= sideLimit; ) {
    const page = fill(sizes, order, width);
    if (page.height <= sideLimit && (!best || page.width * page.height < best.width * best.height)) best = page;
    const next = even(width * 1.15);
    width = next > width ? next : width + 2;
  }
  return best;
}

/** Puts rectangles on a page of a given width, one after the other, each as far up as it fits ("skyline"). */
function fill(sizes: readonly Pt[], order: readonly number[], limit: number): Page {
  const places: Pt[] = [];
  let [width, height] = [0, 0];
  // How far down the page is taken: from each x to the next one, as far as y.
  const skyline: Pt[] = [[0, 0]];
  for (const i of order) {
    const [w, h] = sizes[i];
    let at = 0;
    let y = Infinity;
    for (let n = 0; n < skyline.length && skyline[n][0] + w <= limit; n++) {
      let taken = 0;
      for (let k = n; k < skyline.length && skyline[k][0] < skyline[n][0] + w; k++) taken = Math.max(taken, skyline[k][1]);
      if (taken < y) [at, y] = [n, taken];
    }
    const x = skyline[at][0];
    const end = x + w;
    places[i] = [x, y];
    let last = at;
    while (last + 1 < skyline.length && skyline[last + 1][0] <= end) last++;
    const rest: Pt[] = end < limit ? [[end, skyline[last][1]]] : [];
    skyline.splice(at, last - at + 1, [x, y + h], ...rest);
    width = Math.max(width, end);
    height = Math.max(height, y + h);
  }
  return { width, height, places };
}
