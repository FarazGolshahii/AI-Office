// Test-only helpers for the office canvas. The drawing is checked against `design/Office-Iso.dc.html`
// itself: its script runs here, so a test compares with what the designers drew and not with a copy
// of it. Nothing in the app imports this file.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));

/** A file of this repository, by its path from the root. */
export const repoFile = (path: string): string => readFileSync(join(REPO, path), 'utf8');

/** One painted path of the artboard, in paint order (fill, stroke, dashes, filter and class). */
export interface ArtboardShape {
  d: string;
  f: string;
  s: string;
  w: number;
  o: number;
  da: string;
  fl: string;
  c: string;
}

export interface Artboard {
  shapes: ArtboardShape[];
  tags: { left: string; top: string; label: string; ring: string; glyph: string; gc: string; aria: string }[];
  spots: { left: string; top: string; label: string; aria: string }[];
  consult: boolean;
  bubbleLeft: string;
  bubbleTop: string;
}

/** The same shapes, sorted by what they show. */
export interface ArtboardParts {
  /** The slab and its shadow, the floor and its grid. */
  base: ArtboardShape[];
  /** On the floor: light from the windows, your office, the rug, then halos and routes. */
  dec: ArtboardShape[];
  /** Walls, windows and the sprint board with its cards. */
  wl: ArtboardShape[];
  /** What stands on the floor, with its painter's key, in the order the script makes it. */
  objs: { k: number; sh: ArtboardShape[] }[];
}

/** The tables and constants inside the artboard's script. */
export interface ArtboardTables {
  C: Record<string, string | number | string[]>;
  ST: Record<string, { ring: string; scr: string; glyph: string; gc: string; label: string }>;
  PPL: Record<string, { name: string; shirt: string; hi: string; lo: string; skin: string; hair: string; style: string }>;
  P: (x: number, y: number, z?: number) => [number, number];
  FW: number;
  FD: number;
  HW: number;
}

export type ArtboardScene = 'live' | 'tap' | 'frozen' | 'kickoff' | 'done';
export type ArtboardTheme = 'day' | 'night';

interface Component {
  props: Record<string, unknown>;
  renderVals(): unknown;
}

function loadComponent(): new () => Component {
  const script = /<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/.exec(repoFile('design/Office-Iso.dc.html'))?.[1];
  // The tables and lists are locals of `renderVals`; this hands them out just before it starts
  // drawing, and just before it sorts what it has drawn.
  let code = script ?? '';
  for (const [at, wanted, names] of [
    ['const base = [], dec = []', 'tables', 'C, ST, PPL, P, FW, FD, HW'],
    ['objs.sort(', 'parts', 'base, dec, wl, objs'],
  ]) {
    if (code.split(at).length !== 2) throw new Error('Office-Iso.dc.html no longer has the script these tests read');
    code = code.replace(at, `if (this.props.${wanted}) return { ${names} }; ${at}`);
  }
  return new Function('DCLogic', `${code}; return Component;`)(class {}) as new () => Component;
}

const Component = loadComponent();

function run(props: Record<string, unknown>): unknown {
  const component = new Component();
  component.props = props;
  return component.renderVals();
}

/** Everything the artboard paints for one scene. */
export function artboard(scene: ArtboardScene, theme: ArtboardTheme, selected = ''): Artboard {
  return run({ scene, theme, selected }) as Artboard;
}

export function artboardParts(scene: ArtboardScene, theme: ArtboardTheme): ArtboardParts {
  return run({ scene, theme, parts: true }) as ArtboardParts;
}

export function artboardTables(theme: ArtboardTheme): ArtboardTables {
  return run({ theme, tables: true }) as ArtboardTables;
}

/** A small seeded generator (mulberry32) for values in [0, 1): property tests replay exactly. */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
