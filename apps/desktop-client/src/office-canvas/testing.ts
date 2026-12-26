// Test-only helpers for the office canvas. The drawing is checked against `design/Office-Iso.dc.html`
// itself, and the plan against `design/Floor.dc.html`: their scripts run here, so a test compares with
// what the designers drew and not with a copy of it. Nothing in the app imports this file.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { VisibleState } from '../design/status';
import { parseColor } from './palette';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));

/** A file of this repository, by its path from the root. */
export const repoFile = (path: string): string => readFileSync(join(REPO, path), 'utf8');

/**
 * Which of these are not between their two limits, in words: a test that expects none says what is
 * wrong, and by how much.
 */
export const outside = (values: Readonly<Record<string, readonly [least: number, value: number, most: number]>>): string[] =>
  Object.entries(values).flatMap(([what, [least, value, most]]) => (value > least && value < most ? [] : [`${what}: ${value} is not between ${least} and ${most}`]));

/** How well one opaque colour can be told from another, 1 … 21 (WCAG 2.2, "contrast ratio"). */
export function contrast(a: string, b: string): number {
  const luminance = (css: string) => {
    const { hex } = parseColor(css);
    const [r, g, b] = [16, 8, 0].map((shift) => ((hex >> shift) & 255) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
}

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
  /** Who is in which state, how many papers lie on their desks, and the cards on the board. */
  st: Record<string, VisibleState>;
  queue: Record<string, number>;
  BOARD: number[];
}

/** How somebody in the drawing looks. */
export interface ArtboardLook {
  shirt: string;
  hi: string;
  lo: string;
  skin: string;
  hair: string;
  style: string;
}

/** The tables and constants inside the artboard's script. */
export interface ArtboardTables {
  C: Record<string, string | number | string[]>;
  ST: Record<string, { ring: string; scr: string; glyph: string; gc: string; label: string }>;
  PPL: Record<string, ArtboardLook & { name: string }>;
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

const scriptOf = (html: string): string => /<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
/** The component that an artboard's script defines. */
const componentOf = (code: string) => new Function('DCLogic', `${code}; return Component;`)(class {}) as new () => Component;

function loadComponent(): new () => Component {
  // The tables and lists are locals of `renderVals`; this hands them out just before it starts
  // drawing, and just before it sorts what it has drawn. People may be given other looks first.
  let code = scriptOf(repoFile('design/Office-Iso.dc.html'));
  for (const [at, first] of [
    ['const live = {', 'for (const id in this.props.looks) Object.assign(PPL[id], this.props.looks[id]);'],
    ['const base = [], dec = []', 'if (this.props.tables) return { C, ST, PPL, P, FW, FD, HW };'],
    ['objs.sort(', 'if (this.props.parts) return { base, dec, wl, objs, st, queue, BOARD };'],
  ]) {
    if (code.split(at).length !== 2) throw new Error('Office-Iso.dc.html no longer has the script these tests read');
    code = code.replace(at, `${first} ${at}`);
  }
  return componentOf(code);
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

/** What it paints, sorted, with one person selected and people in shirts or looks of their own. */
export function artboardParts(scene: ArtboardScene, theme: ArtboardTheme, selected = '', looks: Readonly<Record<string, Partial<ArtboardLook>>> = {}): ArtboardParts {
  return run({ scene, theme, selected, looks, parts: true }) as ArtboardParts;
}

/**
 * This many of `objs` are the room's own. After them come the desks, each with its chair, then
 * whoever is on their feet.
 */
export const ROOM_THINGS = 14;
/** Where the drawing has Mia in "live" and "tap", with a packet for Ravi. */
export const WALKING_MIA = { x: 9.2, y: 11.05 };

/** `dec` and `objs` taken apart: what belongs to the walking Mia, and the rest. */
export function artboardWalk({ dec, objs }: ArtboardParts, selected = '') {
  const isMia = ({ k }: { k: number }) => k === WALKING_MIA.x + WALKING_MIA.y;
  const walks = objs.some(isMia);
  // Six shapes of the room, a route and its chevron, then the halos: two shapes for each person and
  // one more for whoever is selected. Mia comes last but one.
  const from = walks ? 8 : 6;
  const sam = dec.length - (selected === 'sam' ? 3 : 2);
  const mia = walks ? sam - (selected === 'mia' ? 3 : 2) : sam;
  return {
    room: dec.slice(0, 6),
    route: dec.slice(6, from),
    halos: [...dec.slice(from, mia), ...dec.slice(sam)],
    standing: objs.filter((o) => !isMia(o)),
    mia: { halo: dec.slice(mia, sam), figure: objs.filter(isMia).flatMap((o) => o.sh) },
  };
}

export function artboardTables(theme: ArtboardTheme): ArtboardTables {
  return run({ theme, tables: true }) as ArtboardTables;
}

/** How somebody's state looks on the Floor artboard: colours, shadows and opacities, as CSS has them. */
export interface FloorArtboardState {
  ring: string;
  halo: string;
  dim: string;
  screen: string;
  glow: string;
  desk: string;
}

/** The Floor artboard in one of its scenes. */
export interface FloorArtboard {
  /** Its HTML with everything in its place, apart from the sprint board. */
  html: string;
  /** The columns of the sprint board, with a bar for each card. */
  cols: { head: string; bg: string; bd: string; bars: number[] }[];
  /** Somebody in this state. */
  stateOf(person: string): FloorArtboardState;
}

export function floorArtboard(scene: ArtboardScene): FloorArtboard {
  const source = repoFile('design/Floor.dc.html');
  const component = new (componentOf(scriptOf(source)))();
  component.props = { scene };
  const values = component.renderVals() as Record<string, Record<string, string>>;
  const html = source
    .replace(/<sc-for [\s\S]*<\/sc-for>/, '')
    .replace(/<sc-if value="{{(\w+)}}"[^>]*>([\s\S]*?)<\/sc-if>/g, (_, name: string, inside: string) => (values[name] ? inside : ''))
    .replace(/{{(\w+)\.(\w+)}}/g, (_, person: string, key: string) => values[person][key]);
  if (/{{|<sc-/.test(html)) throw new Error('Floor.dc.html has something in it that these tests do not know');
  return { html, cols: values.cols as unknown as FloorArtboard['cols'], stateOf: (person) => values[person] as unknown as FloorArtboardState };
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
