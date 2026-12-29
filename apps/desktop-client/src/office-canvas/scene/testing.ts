// Test-only helpers for the scene. What PixiJS was told to draw and what the artboard's SVG paths
// draw become the same plain shapes, so that a test can hold one against the other.

import { Container, Graphics, Mesh, Sprite, Texture, type GraphicsContext, type GraphicsPath, type Matrix, type MeshGeometry, type Renderer } from 'pixi.js';
import { parseColor } from '../palette';
import { contains, type Pt } from '../projection';
import type { ArtboardShape } from '../testing';
import { Bake, type Picture } from './bake';
import { ellipse } from './glows';
import { Prints } from './prints';

export interface Shape {
  kind: 'polygon' | 'line' | 'ellipse' | 'pill' | 'ring' | 'soft';
  /**
   * Corners; a line's points; middle and half axes; x, y, w, h and r; middle, inner and outer half
   * axes; or the middle of a soft shape, which is compared as a picture elsewhere.
   */
  at: number[];
  /** 0xRRGGBB, or `texture` for the sky. */
  colour: number | 'texture';
  opacity: number;
  /** Of a line or an outline; 0 when the shape is filled. */
  width: number;
  /**
   * One dash of a dashed line, which may be a little further off: the artboard's rounding adds up
   * along the line.
   */
  dash?: true;
}

type Place = Pick<Shape, 'kind' | 'at' | 'dash'>;

/** Everything a drawing, or a tree of them, was told to draw. */
export function drawnBy(node: Container): Shape[] {
  const own: Shape[] = [];
  if (node instanceof Sprite) own.push({ kind: 'soft', at: middleOf(node), colour: node.tint, opacity: node.alpha, width: 0 });
  if (node instanceof Graphics) {
    for (const instruction of node.context.instructions) {
      if (instruction.action === 'texture') throw new Error('unexpected texture');
      const { style, path } = instruction.data;
      const colour: Shape['colour'] = style.texture === Texture.WHITE ? style.color : 'texture';
      const width = instruction.action === 'stroke' ? instruction.data.style.width : 0;
      own.push(...placesOf(path).map((place) => ({ ...place, colour, opacity: style.alpha, width })));
    }
  }
  return [...own, ...node.children.flatMap((child) => drawnBy(child as Container))];
}

/**
 * The middle of what a soft sprite covers, weighed by how much it covers it. Baked pictures have no
 * px to look at here.
 */
function middleOf({ texture, x, y, width, height }: Sprite): number[] {
  const { width: columns, resource } = texture.source as { width: number; resource?: Uint8Array };
  if (!resource) return [];
  let [sum, across, down] = [0, 0, 0];
  for (let i = 0; i < resource.length; i += 4) {
    sum += resource[i];
    across += resource[i] * (((i / 4) % columns) + 0.5);
    down += resource[i] * (Math.floor(i / 4 / columns) + 0.5);
  }
  return [x + (across / sum / columns) * width, y + (down / sum / texture.source.height) * height];
}

function placesOf(path: GraphicsPath): Place[] {
  const places: Place[] = [];
  for (const { action, data } of path.instructions) {
    if (action === 'poly') places.push({ kind: 'polygon', at: [...(data[0] as number[])] });
    else if (action === 'ellipse') places.push({ kind: 'ellipse', at: data.slice(0, 4) as number[] });
    else if (action === 'roundRect') places.push({ kind: 'pill', at: data.slice(0, 5) as number[] });
    else if (action === 'moveTo') places.push({ kind: 'line', at: data.slice(0, 2) as number[] });
    else if (action === 'lineTo') places[places.length - 1].at.push(...(data.slice(0, 2) as number[]));
    else throw new Error(`unexpected ${action}`);
  }
  // PixiJS puts its pen down after everything it has painted. That alone is no line.
  return places.filter(({ kind, at }) => kind !== 'line' || at.length > 2);
}

/** What each of these pictures draws. */
export const shapesOf = (pictures: readonly Picture[]): Map<string, Shape[]> => new Map(pictures.map(({ id, parts }) => [id, parts.flatMap((part) => drawnBy(part()))]));

/** These pictures, baked as on the floor. */
export function printsOf(pictures: readonly Picture[]): Prints {
  const bake = new Bake(new RecordingRenderer().pixi, pictures, 1);
  while (!bake.step(1000));
  const prints = new Prints();
  prints.load(bake.baked);
  return prints;
}

/**
 * The half axes of a ring around (0, 0), inside and outside. It has to be made of nothing but
 * corners on these two.
 */
function ringOf({ geometry }: Mesh): number[] {
  const { positions, indices } = geometry as MeshGeometry;
  const corners = pointsOf(Array.from(positions));
  const [inner, outer] = [0, 1].map((edge) => corners.filter((_, i) => i % 2 === edge));
  const axes = [inner, outer].map((edge) => [Math.max(...edge.map(([x]) => x)), Math.max(...edge.map(([, y]) => y))]);
  [inner, outer].forEach((edge, i) => {
    const [rx, ry] = axes[i];
    if (rx > 0 && edge.some(([x, y]) => Math.abs((x / rx) ** 2 + (y / ry) ** 2 - 1) > 1e-5)) throw new Error('a ring with a dent');
  });
  // The triangles cover everything between the two edges, and that once.
  const area = (points: readonly Pt[]) => points.reduce((sum, [x, y], i) => sum + (x * points[(i + 1) % points.length][1] - points[(i + 1) % points.length][0] * y) / 2, 0);
  const triangles = Array.from({ length: indices.length / 3 }, (_, i) => Math.abs(area([0, 1, 2].map((k) => corners[indices[3 * i + k]]))));
  if (Math.abs(triangles.reduce((sum, a) => sum + a, 0) - (area(outer) - area(inner))) > 0.01) throw new Error('a ring with a gap');
  return axes.flat();
}

/**
 * What a part of the floor shows: each sprite its picture, where the sprite is, in its tint and as
 * faded as it is.
 */
export function shownBy(node: Container, pictures: ReadonlyMap<string, readonly Shape[]>): Shape[] {
  if (!node.visible || node.alpha === 0) return [];
  let own: readonly Shape[] = [];
  if (node instanceof Graphics) own = drawnBy(node);
  else if (node instanceof Mesh) {
    const [rx, ry, outerX, outerY] = ringOf(node);
    // A ring without any width cannot be seen.
    if (outerX > rx) own = [{ kind: 'ring', at: [0, 0, rx, ry, outerX, outerY], colour: node.tint, opacity: 1, width: 0 }];
  } else if (node instanceof Sprite) {
    const { tint, texture } = node;
    const picture = pictures.get(texture.label ?? '');
    if (!picture) throw new Error(`there is no picture "${texture.label}"`);
    // Only what is white can take any colour.
    if (tint !== 0xffffff && picture.some((s) => s.colour !== 0xffffff)) throw new Error(`"${texture.label}" has colours of its own`);
    own = picture.map((s) => (tint === 0xffffff ? s : { ...s, colour: tint }));
  } else if (node.scale.x !== node.scale.y || node.rotation !== 0) throw new Error('nothing on the floor is turned or stretched');
  const { position, pivot, scale, alpha } = node;
  // A sprite is as large as its picture.
  const size = node instanceof Sprite ? 1 : scale.x;
  const [x, y] = [position.x - pivot.x * size, position.y - pivot.y * size];
  return [...own, ...node.children.flatMap((child) => shownBy(child, pictures))].map((s) => ({ ...moved(s, x, y, size), opacity: s.opacity * alpha }));
}

/** The same shape somewhere else, and maybe in another size. */
export function moved(shape: Shape, dx: number, dy: number, size = 1): Shape {
  const corners = shape.kind === 'polygon' || shape.kind === 'line' ? shape.at.length : 2;
  return { ...shape, at: shape.at.map((v, i) => v * size + (i >= corners ? 0 : i % 2 ? dy : dx)), width: shape.width * size };
}

/** What the artboard paints. A path with several lines gives a shape for each. */
export function paintedBy(shapes: readonly ArtboardShape[]): Shape[] {
  return shapes.flatMap((s): Shape[] => {
    const css = s.f === 'none' ? s.s : s.f;
    const { hex, alpha } = css.startsWith('url') ? { hex: 'texture' as const, alpha: 1 } : parseColor(css);
    const style = { colour: hex, opacity: alpha * s.o, width: s.f === 'none' ? s.w : 0 };
    let places = placesIn(s.d);
    if (s.fl !== 'none') places = places.map(({ kind, at }) => ({ kind: 'soft', at: kind === 'polygon' ? centreOf(at) : at.slice(0, 2) }));
    if (s.da !== 'none') {
      const [on, off] = s.da.split(' ').map(Number);
      places = places.flatMap((place) => dashed(lineOf(place), on, off));
    }
    return places.map((place) => ({ ...place, ...style }));
  });
}

const pointsOf = (at: readonly number[]): Pt[] => Array.from({ length: at.length / 2 }, (_, i) => [at[2 * i], at[2 * i + 1]]);

/** The centre of a parallelogram. */
function centreOf(corners: readonly number[]): Pt {
  const [x, y] = [0, 1].map((axis) => corners.filter((_, i) => i % 2 === axis));
  return [(Math.min(...x) + Math.max(...x)) / 2, (Math.min(...y) + Math.max(...y)) / 2];
}

/**
 * The line a pen follows around a shape. The artboard's ellipses begin at the left and go on below.
 */
function lineOf({ kind, at }: Place): Pt[] {
  const points = pointsOf(at);
  if (kind === 'line') return points;
  if (kind === 'polygon') return [...points, points[0]];
  if (kind !== 'ellipse') throw new Error(`no artboard has a dashed ${kind}`);
  const [cx, cy, rx, ry] = at;
  return Array.from({ length: 721 }, (_, i) => [cx - rx * Math.cos((i * Math.PI) / 360), cy + ry * Math.sin((i * Math.PI) / 360)]);
}

/**
 * `stroke-dasharray`, measured along the whole line: a dash from every multiple of `on + off`, `on`
 * px long.
 */
function dashed(line: readonly Pt[], on: number, off: number): Place[] {
  const length = [0];
  for (let i = 1; i < line.length; i++) length.push(length[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const end = length[line.length - 1];
  const pointAt = (s: number): Pt => {
    const i = Math.max(1, length.findIndex((l) => l >= s));
    const t = (s - length[i - 1]) / (length[i] - length[i - 1]);
    return [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t];
  };
  return Array.from({ length: Math.ceil(end / (on + off)) }, (_, k): Place => {
    const [from, to] = [k * (on + off), Math.min(end, k * (on + off) + on)];
    const corners = line.filter((_, i) => length[i] > from && length[i] < to);
    return { kind: 'line', dash: true, at: [pointAt(from), ...corners, pointAt(to)].flat() };
  });
}

/** Reads the few kinds of path the artboard's own helpers write. */
function placesIn(d: string): Place[] {
  const commands = [...d.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)].map((m) => ({ name: m[1], n: m[2].trim().split(/\s+/).filter(Boolean).map(Number) }));
  const names = commands.map((c) => c.name).join('');
  const n = commands.map((c) => c.n);
  if (names === 'MaaZ') return [{ kind: 'ellipse', at: [n[0][0] + n[1][0], n[0][1], n[1][0], n[1][1]] }];
  if (names === 'MhavahavaZ') {
    const r = n[2][0];
    return [{ kind: 'pill', at: [n[0][0] - r, n[0][1], n[1][0] + 2 * r, n[3][0] + 2 * r, r] }];
  }
  if (/^ML+Z$/.test(names)) return [{ kind: 'polygon', at: n.flat() }];
  if (/^(M[Lh]+)+$/.test(names)) {
    const places: Place[] = [];
    commands.forEach(({ name, n: [x, y] }) => {
      if (name === 'M') places.push({ kind: 'line', at: [x, y] });
      const { at } = places[places.length - 1];
      if (name === 'L') at.push(x, y);
      if (name === 'h') at.push(at[at.length - 2] + x, at[at.length - 1]);
    });
    return places;
  }
  throw new Error(`cannot read the path ${d}`);
}

/** The artboard rounds to a tenth of a px. */
const NEAR = 0.0501;
/** Along a dashed line that adds up, and the middle of a soft shape is measured on its few points. */
const ABOUT = 0.35;

const lengthOf = (line: readonly Pt[]) => line.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - line[i][0], y - line[i][1]), 0);

function same(a: Shape, b: Shape): boolean {
  if (a.kind !== b.kind || a.colour !== b.colour || Math.abs(a.opacity - b.opacity) > 0.002 || Math.abs(a.width - b.width) > 0.001) return false;
  if (b.dash) {
    // Bends may be made of fewer corners: the same ends and the same length are the same dash.
    const [ours, theirs] = [pointsOf(a.at), pointsOf(b.at)];
    const ends = [ours[0], ours[ours.length - 1]].flat();
    return [theirs[0], theirs[theirs.length - 1]].flat().every((v, i) => Math.abs(v - ends[i]) <= ABOUT) && Math.abs(lengthOf(ours) - lengthOf(theirs)) <= ABOUT;
  }
  if (a.at.length !== b.at.length) return false;
  if (a.kind !== 'polygon' && a.kind !== 'line') return a.at.every((v, i) => Math.abs(v - b.at[i]) <= (a.kind === 'soft' ? ABOUT : NEAR));
  // The same corners from another one on, or the other way round, are the same outline.
  const n = a.at.length / 2;
  const corner = (s: Shape, i: number) => s.at.slice(2 * i, 2 * i + 2);
  return Array.from({ length: 2 * n }, (_, turn) => turn).some((turn) =>
    Array.from({ length: n }, (_, i) => i).every((i) => {
      const [x, y] = corner(b, turn < n ? (turn + i) % n : (2 * n + (turn - n) - i) % n);
      return Math.abs(corner(a, i)[0] - x) <= NEAR && Math.abs(corner(a, i)[1] - y) <= NEAR;
    }),
  );
}

export interface Difference {
  /** What only one of two lists has. */
  extra: Shape[];
  missing: Shape[];
  /** What both have, but painted over one another the other way round. */
  swapped: [under: Shape, over: Shape][];
}

/** Two lists that paint the same picture. */
export const NONE: Difference = { extra: [], missing: [], swapped: [] };

/**
 * How a picture differs from the one that is wanted. The order counts only where shapes of two
 * colours overlap.
 */
export function difference(drawn: readonly Shape[], wanted: readonly Shape[]): Difference {
  const left = drawn.map((_, i) => i);
  const found = wanted.map((w) => {
    const at = left.findIndex((i) => same(drawn[i], w));
    return at < 0 ? -1 : left.splice(at, 1)[0];
  });
  const swapped: Difference['swapped'] = [];
  wanted.forEach((over, j) => {
    for (let i = 0; i < j; i++) if (found[j] >= 0 && found[i] > found[j] && wanted[i].colour !== over.colour && overlap(wanted[i], over)) swapped.push([wanted[i], over]);
  });
  return { extra: left.map((i) => drawn[i]), missing: wanted.filter((_, i) => found[i] < 0), swapped };
}

/** Whether a filled shape covers a point. */
export function covers({ kind, at }: Shape, x: number, y: number): boolean {
  const [left, top, w, h, r] = at;
  if (kind === 'ellipse') return ((x - left) / w) ** 2 + ((y - top) / h) ** 2 <= 1;
  if (kind === 'pill') {
    const [dx, dy] = [Math.max(left + r - x, 0, x - (left + w - r)), Math.max(top + r - y, 0, y - (top + h - r))];
    return dx ** 2 + dy ** 2 <= r ** 2;
  }
  return kind === 'polygon' && contains(pointsOf(at), x, y);
}

/** A convex outline around a shape. Soft ones have no edge: they reach everywhere. */
function around({ kind, at }: Shape): Pt[] {
  const [x, y, w, h] = at;
  if (kind === 'ellipse') return ellipse([x, y], [w, h]);
  if (kind === 'pill') return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  if (kind === 'soft') return [[-1e6, -1e6], [1e6, -1e6], [1e6, 1e6], [-1e6, 1e6]];
  return pointsOf(at);
}

/** Whether two shapes share any px: no line runs between their outlines. */
function overlap(a: Shape, b: Shape): boolean {
  const [p, q] = [around(a), around(b)];
  return [p, q].every((outline) =>
    outline.every(([x, y], i) => {
      const [nextX, nextY] = outline[(i + 1) % outline.length];
      const [nx, ny] = [y - nextY, nextX - x];
      const [ours, theirs] = [p, q].map((o) => o.map((c) => c[0] * nx + c[1] * ny));
      // Neighbours that only share an edge do not overlap. The artboard's rounding makes them do so
      // by a hair.
      return Math.min(Math.max(...ours) - Math.min(...theirs), Math.max(...theirs) - Math.min(...ours)) > 0.2 * Math.hypot(nx, ny) || (nx === 0 && ny === 0);
    }),
  );
}

/** One call of the renderer a bake draws with, as it was at that moment. */
export interface Draw {
  container: Container;
  /** How many things the container held, and where the first of them was. */
  children: number;
  at: Pt;
  target: Texture;
  width: number;
  height: number;
  antialias: boolean;
  transform?: Matrix;
  clear?: boolean;
}

/** Stands in for the part of WebGL that tells what became of a drawing. */
export class FakeGl {
  readonly NO_ERROR = 0;
  readonly INVALID_OPERATION = 0x0502;
  readonly OUT_OF_MEMORY = 0x0505;
  readonly SYNC_GPU_COMMANDS_COMPLETE = 0x9117;
  readonly ALREADY_SIGNALED = 0x911a;
  readonly TIMEOUT_EXPIRED = 0x911b;
  /** What it was asked, with everything it was given but the marks. */
  readonly calls: string[] = [];
  /** How often it is asked about a new mark before it has passed it. */
  late = 0;
  /** What went wrong since somebody last asked. */
  errors: number[] = [];
  /** Whether the context is gone. */
  lost = false;

  fenceSync(condition: number, flags: number): { late: number } | null {
    this.calls.push(`fenceSync ${condition === this.SYNC_GPU_COMMANDS_COMPLETE} ${flags}`);
    return this.lost ? null : { late: this.late };
  }

  flush(): void {
    this.calls.push('flush');
  }

  clientWaitSync(mark: { late: number }, flags: number, timeout: number): number {
    this.calls.push(`clientWaitSync ${flags} ${timeout}`);
    return mark.late-- > 0 ? this.TIMEOUT_EXPIRED : this.ALREADY_SIGNALED;
  }

  deleteSync(): void {
    this.calls.push('deleteSync');
  }

  getError(): number {
    this.calls.push('getError');
    return this.errors.shift() ?? this.NO_ERROR;
  }
}

/** The drawings in a picture. PixiJS keeps each one, cut into triangles, until it is destroyed. */
export const drawingsIn = (node: Container): GraphicsContext[] => [...(node instanceof Graphics ? [node.context] : []), ...node.children.flatMap(drawingsIn)];

/**
 * Stands in for PixiJS's renderer, which needs a graphics card: it only writes down what it is
 * asked to draw.
 */
export class RecordingRenderer {
  readonly gl = new FakeGl();
  readonly context = { webGLVersion: 2 };
  readonly draws: Draw[] = [];
  private readonly drawings = new Set<GraphicsContext>();
  /** Called with everything that is drawn, before it is written down. */
  onDraw: (container: Container) => void = () => {};

  render(options: { container: Container; target: Texture; transform?: Matrix; clear?: boolean }): void {
    this.onDraw(options.container);
    const { width, height, source } = options.target;
    const { children } = options.container;
    for (const drawing of drawingsIn(options.container)) this.drawings.add(drawing);
    this.draws.push({ ...options, children: children.length, at: [children[0].x, children[0].y], width, height, antialias: source.antialias });
  }

  /** Everything it has ever drawn into or drawn, without repeats. */
  get used(): { targets: Texture[]; containers: Container[]; drawings: GraphicsContext[] } {
    return { targets: [...new Set(this.draws.map((d) => d.target))], containers: [...new Set(this.draws.map((d) => d.container))], drawings: [...this.drawings] };
  }

  get pixi(): Renderer {
    return this as unknown as Renderer;
  }
}
