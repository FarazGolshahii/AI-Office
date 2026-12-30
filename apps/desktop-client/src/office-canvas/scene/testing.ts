// Test-only helpers for the scene. What PixiJS was told to draw and what the artboard's SVG paths
// draw become the same plain shapes, so that a test can hold one against the other.

import { Container, Graphics, Sprite, Texture, type GraphicsPath, type Matrix, type Renderer } from 'pixi.js';
import { parseColor } from '../palette';
import type { Pt } from '../projection';
import type { ArtboardShape } from '../testing';

export interface Shape {
  kind: 'polygon' | 'line' | 'ellipse' | 'pill' | 'soft';
  /** Corners; end points; middle and half axes; or x, y, w, h and r. Soft shapes are compared as pictures. */
  at: number[];
  /** 0xRRGGBB, or `texture` for the sky. */
  colour: number | 'texture';
  opacity: number;
  /** Of a line or an outline; 0 when the shape is filled. */
  width: number;
}

type Place = Pick<Shape, 'kind' | 'at'>;

/** Everything a drawing, or a tree of them, was told to draw. */
export function drawnBy(node: Container): Shape[] {
  const own: Shape[] = [];
  if (node instanceof Sprite) own.push({ kind: 'soft', at: [], colour: node.tint, opacity: node.alpha, width: 0 });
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

function placesOf(path: GraphicsPath): Place[] {
  const places: Place[] = [];
  let from: number[] = [];
  for (const { action, data } of path.instructions) {
    if (action === 'poly') places.push({ kind: 'polygon', at: [...(data[0] as number[])] });
    else if (action === 'ellipse') places.push({ kind: 'ellipse', at: data.slice(0, 4) as number[] });
    else if (action === 'roundRect') places.push({ kind: 'pill', at: data.slice(0, 5) as number[] });
    else if (action === 'moveTo') from = data.slice(0, 2) as number[];
    else if (action === 'lineTo') {
      const to = data.slice(0, 2) as number[];
      places.push({ kind: 'line', at: [...from, ...to] });
      from = to;
    } else throw new Error(`unexpected ${action}`);
  }
  return places;
}

/** What the artboard paints. A path with several lines gives a shape for each. */
export function paintedBy(shapes: readonly ArtboardShape[]): Shape[] {
  return shapes.flatMap((s): Shape[] => {
    const css = s.f === 'none' ? s.s : s.f;
    const { hex, alpha } = css.startsWith('url') ? { hex: 'texture' as const, alpha: 1 } : parseColor(css);
    const style = { colour: hex, opacity: alpha * s.o, width: s.f === 'none' ? s.w : 0 };
    if (s.fl !== 'none') return [{ kind: 'soft', at: [], ...style }];
    return placesIn(s.d).map((place) => ({ ...place, ...style }));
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
  if (/^(ML)+$/.test(names)) return Array.from({ length: n.length / 2 }, (_, i) => ({ kind: 'line', at: [...n[2 * i], ...n[2 * i + 1]] }));
  throw new Error(`cannot read the path ${d}`);
}

/** The artboard rounds to a tenth of a px. */
const NEAR = 0.0501;

function same(a: Shape, b: Shape): boolean {
  if (a.kind !== b.kind || a.colour !== b.colour || Math.abs(a.opacity - b.opacity) > 0.002 || Math.abs(a.width - b.width) > 0.001) return false;
  if (a.at.length !== b.at.length) return false;
  if (a.kind !== 'polygon' && a.kind !== 'line') return a.at.every((v, i) => Math.abs(v - b.at[i]) <= NEAR);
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

/** What only one of two lists has. Both are empty when they draw the same, in whatever order. */
export function difference(drawn: readonly Shape[], wanted: readonly Shape[]): { extra: Shape[]; missing: Shape[] } {
  const extra = [...drawn];
  const missing = wanted.filter((w) => {
    const i = extra.findIndex((d) => same(d, w));
    if (i >= 0) extra.splice(i, 1);
    return i < 0;
  });
  return { extra, missing };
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

/** Stands in for PixiJS's renderer, which needs a graphics card: it only writes down what it is asked to draw. */
export class RecordingRenderer {
  readonly draws: Draw[] = [];
  /** Called with every draw, before it is written down. */
  onDraw: () => void = () => {};

  render(options: { container: Container; target: Texture; transform?: Matrix; clear?: boolean }): void {
    this.onDraw();
    const { width, height, source } = options.target;
    const { children } = options.container;
    this.draws.push({ ...options, children: children.length, at: [children[0]?.x ?? 0, children[0]?.y ?? 0], width, height, antialias: source.antialias });
  }

  /** Everything it has ever drawn into or drawn, without repeats. */
  get used(): { targets: Texture[]; containers: Container[] } {
    return { targets: [...new Set(this.draws.map((d) => d.target))], containers: [...new Set(this.draws.map((d) => d.container))] };
  }

  get pixi(): Renderer {
    return this as unknown as Renderer;
  }
}
