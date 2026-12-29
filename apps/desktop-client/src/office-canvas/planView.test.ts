// @vitest-environment node
// The office from straight above (plan P3.11): the measures of the Floor artboard, where everything
// is in them, and what a click there finds.

import { describe, expect, it } from 'vitest';
import type { WalkInfo } from '../data/state';
import { shortRole } from '../stores/selectors';
import { Camera, ZOOM_MAX } from './camera';
import { floorLayout, OFFICE_SCENES, officeScene } from './fixtures';
import { floorModel, type FloorModel } from './floorModel';
import { hitTest, targetsOf } from './hitTest';
import { labelSize, nameLevel, spotsOf } from './overlayModel';
import type { Walker } from './pathfinding/walker';
import { PERSPECTIVES } from './perspective';
import {
  AVATAR,
  AVATAR_MIN,
  BEACON,
  BEACON_MIN,
  beaconAt,
  beaconBox,
  cardTurns,
  CHAIR,
  GRID,
  papersAt,
  PLAN,
  PLAN_WALL,
  planBounds,
  planDeskTarget,
  planHireAt,
  planLineEnd,
  planPersonTarget,
  planSpotAt,
  planText,
  presence,
  queueAt,
  TILE,
  tokenAt,
  tokenBoxes,
  wingNames,
  wingToCome,
  WORDS_FROM,
} from './planView';
import { contains, type Pt } from './projection';
import { floorArtboard, outside, random, repoFile } from './testing';

const NOW = Date.UTC(2026, 0, 5, 9);
const STAFF = [8, 16, 24, 32];
const { html, stateOf } = floorArtboard('live');
const live = officeScene('live', 8, NOW);
const modelOf = (scene: Parameters<typeof officeScene>[0], desks = 8): FloorModel =>
  floorModel(officeScene(scene, desks, NOW), { mode: 'day', perspective: 'plan', selectedId: null, reducedMotion: false });
const walker = (over: Partial<Walker>) => ({ x: 4.5, y: 7.6, away: 1, phase: 'out', ...over }) as Walker;

const css = repoFile('apps/desktop-client/src/office-canvas/plan-view.css');
/** The declarations of a rule of the plan's style sheet, as the artboard writes them. */
function rule(selector: string): string {
  let at = css.indexOf(`\n${selector} {`);
  // This is the last selector of another rule.
  while (at > 0 && css[at - 1] === ',') at = css.indexOf(`\n${selector} {`, at + 1);
  if (at < 0) throw new Error(`there is no rule for ${selector}`);
  return css
    .slice(css.indexOf('{', at) + 1, css.indexOf('}', at))
    .replace(/calc\((\d+) \* var\(--floor-token-px\)\)/g, '$1px')
    .replace(/(\d\.\d+)(?=\))/g, (v) => Number(v).toFixed(2))
    .replace(/\s+/g, ' ')
    .replace(/, (?=[\d.]+[,)])/g, ',');
}

describe('the plan', () => {
  // Acceptance of #12: "`32 px` tiles, zones, `128 x 64` desks, `46 px` avatars".
  it('has the measures of the Floor artboard', () => {
    expect(html).toContain(`background-size: ${GRID}px ${GRID}px`);
    expect(html).toContain(`width: ${2 * TILE}px; height: ${TILE}px; box-sizing: border-box; background: #FFFFFF`);
    expect(html).toContain(`width: ${AVATAR}px; height: ${AVATAR}px; box-sizing: border-box; border-radius: 999px; border: 3px solid`);
    expect(html).toContain(`width: ${CHAIR}px; height: ${CHAIR}px; box-sizing: border-box; border-radius: 999px; border: 1.5px dashed`);
    expect(html).toContain(`<rect x="0" y="0" width="1024" height="${PLAN_WALL}" fill="#2B2D33">`);
    expect([GRID, 2 * TILE, TILE, AVATAR]).toEqual([32, 128, 64, 46]);
  });

  // Names and tokens are real HTML. Here is what their style sheet has from the drawing.
  it('has tokens, names and cards that look as they do on the artboard', () => {
    const token = rule('.floor-token,\n.floor-seat');
    for (const part of [`width: ${AVATAR}px`, `height: ${AVATAR}px`]) expect(token).toContain(part);
    const ring = 'border: 3px solid ';
    expect(html).toContain(`${ring}${stateOf('kai').ring}; padding: 2px; background: #FFFFFF; box-shadow: ${stateOf('kai').halo}`);
    expect(rule('.floor-token__ring')).toMatch(new RegExp(`padding: 2px; ${ring}var\\(--floor-ring\\)`));
    for (const [state, person] of [['working', 'kai'], ['waiting', 'sara'], ['error', 'ravi']]) {
      expect(rule(`.floor-token[data-state='${state}']`)).toBe(` --floor-halo: ${stateOf(person).halo}; `);
    }
    // All of whoever is paused is faint there. Here it is the colour behind their letter, and
    // `palette.test.ts` has how faint.
    expect(Number(stateOf('theo').dim)).toBeLessThan(1);
    expect(rule(".floor-token[data-state='paused'] .floor-token__disc")).toBe(' background-image: linear-gradient(var(--floor-fade), var(--floor-fade)); ');
    expect(html).toContain(`box-shadow: 0 4px 10px rgba(23,24,28,0.16), ${stateOf('mia').halo}`);
    expect(rule('.floor-person[data-walking] .floor-token')).toBe(' --floor-lift: 0 4px 10px rgba(23,24,28,0.16); ');
    const same: [selector: string, there: string, parts: string[]][] = [
      ['.floor-token__name', '<strong style="font-weight: 600">Kai</strong>', ['height: 22px', 'padding: 0 9px', 'box-shadow: 0 1px 2px rgba(23,24,28,0.06)']],
      ['.floor-token__card', '<strong style="font-weight: 600">Bug report</strong>', ['height: 24px', 'padding: 0 9px 0 7px', 'gap: 6px', 'box-shadow: 0 2px 6px rgba(23,24,28,0.10)']],
    ];
    for (const [selector, there, parts] of same) {
      const [drawn] = html.slice(0, html.indexOf(there)).split('<span style="').slice(-1);
      for (const part of parts) expect([selector, part, rule(selector).includes(`${part};`), drawn.includes(`${part};`)]).toEqual([selector, part, true, true]);
    }
    // The sign over a desk. `OverlayLayer.test.tsx` has the same measures in its picture.
    const [, halo, lamp, glyph] = /aria-label="Ravi is stuck[^"]*" style="([^"]*)">\s*<span style="([^"]*)"><svg ([\s\S]*?)<\/svg>/.exec(html)!;
    expect(halo).toContain('width: 34px; height: 34px; border-radius: 999px; background: rgba(214,48,48,0.16)');
    expect(lamp).toContain('width: 22px; height: 22px; border-radius: 999px; background: #D63030; box-shadow: 0 0 0 2px #FFFFFF');
    expect(glyph).toMatch(/^width="14" height="14" viewBox="0 0 12 12".*<path d="M6 2\.8V6\.8M6 9h\.01" fill="none" stroke="#FFFFFF" stroke-width="1\.8" stroke-linecap="round">/);
    expect(rule('.floor-beacon__lamp circle:first-child')).toBe(' fill-opacity: 0.16; ');
    expect(rule('.floor-beacon__lamp circle + circle')).toBe(' stroke: var(--floor-selected-bg); stroke-width: 2; ');
    expect(rule('.floor-beacon__lamp path')).toBe(' stroke: #ffffff; stroke-width: 1.8; stroke-linecap: round; ');
    // It is as large as it is drawn, and one can press it where it would be smaller.
    expect(rule('.floor-beacon')).toContain(`width: max(${BEACON_MIN}px, ${BEACON} * var(--floor-px)); height: max(${BEACON_MIN}px, ${BEACON} * var(--floor-px));`);
    expect(html).toContain('border: 2px dashed #A8A397; background: rgba(255,255,255,0.4)');
    expect(rule('.floor-seat')).toContain('border: 2px dashed var(--floor-chip-dash)');
  });

  // The browser needs time for whatever it draws for the first time. TC-UI-02 measures that.
  it('has drawn everything once that comes with a walk before somebody sets out', () => {
    /** Those declarations of a rule that make a difference to how something is drawn, but for its colours. */
    const look = (selector: string) => {
      const all = [...rule(selector).matchAll(/ (border|border-radius|background|box-shadow): ([^;]+);/g)];
      return Object.fromEntries(all.map(([, what, value]) => [what, value.replace(/ (?:#\w+|var\([\w-]+\))$/, '')]));
    };
    const [, lift] = / --floor-lift: ([^;]+);/.exec(rule('.floor-person[data-walking] .floor-token'))!;
    const [, seat] = / --floor-seat-bg: ([^;]+);/.exec(rule(".floor-overlay[data-view='plan']"))!;
    expect(look('.floor-seat')).toEqual({ border: '2px dashed', background: 'var(--floor-seat-bg)' });
    expect(look('.floor-rehearsal')).toEqual({ border: '2px dashed', 'border-radius': 'var(--radius-full)', background: seat, 'box-shadow': lift });
    expect(rule('.floor-token,\n.floor-seat')).toContain('border-radius: var(--radius-full)');
    expect(look('.floor-rehearsal::before')).toEqual({ ...look('.floor-token__card'), background: '#ffffff' });
    // It is as good as invisible while it lasts, and then it is gone.
    expect(rule('.floor-rehearsal')).toMatch(/ opacity: 0; .* animation: floor-rehearsal \d+ms; /);
    expect(css).toMatch(/@keyframes floor-rehearsal \{\s+from \{\s+opacity: 0\.001;\s+\}\s+\}/);
  });

  it('has every tile twice as large as a square of the grid, and finds it again', () => {
    expect([PLAN.project(0, 0), PLAN.project(1, 0), PLAN.project(4.5, 13)]).toEqual([[0, 0], [2 * GRID, 0], [9 * GRID, 26 * GRID]]);
    const rnd = random(12);
    for (let i = 0; i < 500; i++) {
      const [x, y] = [rnd() * 60 - 3, rnd() * 16 - 2];
      const back = PLAN.unproject(...PLAN.project(x, y));
      expect(Math.hypot(back[0] - x, back[1] - y)).toBeLessThan(1e-9);
    }
  });

  it('has walls around all tiles, and is never smaller than the base room', () => {
    expect(planBounds(18, 13)).toEqual({ x: -8, y: -8, w: 18 * 64 + 16, h: 13 * 64 + 16 });
    expect(PLAN.room).toEqual(planBounds(18, 13));
    for (const [wings, staff] of STAFF.entries()) {
      const { tiles_w, tiles_h } = floorLayout(staff);
      expect(planBounds(tiles_w, tiles_h).w).toBe((18 + 12 * wings) * 64 + 16);
    }
    expect(planBounds(4, 2)).toEqual(PLAN.room);
  });
});

// Acceptance of #12: "Unit tests covering top-down projection and hit-testing."
describe('a click in the plan', () => {
  const [mia, desk] = [planPersonTarget('mia', 10, 10.15), planDeskTarget('agent', 'mia', 9, 8.6)];

  it('finds somebody by their token, all around its middle and no further', () => {
    const [x, y] = PLAN.project(10, 10.15);
    const at = (angle: number, r: number): Pt => [x + r * Math.cos(angle), y + r * Math.sin(angle)];
    for (let i = 0; i < 100; i++) {
      const angle = (i / 100) * 2 * Math.PI;
      expect(hitTest([mia], ...at(angle, AVATAR / 2 - 0.2))?.id).toBe('mia');
      expect(hitTest([mia], ...at(angle, AVATAR / 2 + 0.01))).toBeNull();
    }
  });

  it('finds a desk on its 128 × 64 px', () => {
    const [x, y] = PLAN.project(9, 8.6);
    const near = 0.01;
    for (const [px, py] of [[near, near], [128 - near, near], [near, 64 - near], [128 - near, 64 - near], [64, 32]]) expect(hitTest([desk], x + px, y + py)?.id).toBe('mia');
    for (const [px, py] of [[-near, 32], [128 + near, 32], [64, -near], [64, 64 + near]]) expect(hitTest([desk], x + px, y + py)).toBeNull();
  });

  it('finds whoever passes a desk, and not the desk under them', () => {
    const omar = planDeskTarget('agent', 'omar', 6, 5);
    const passing = planPersonTarget('mia', 7, 5.5);
    for (const targets of [[omar, passing], [passing, omar]]) {
      expect(hitTest(targets, ...PLAN.project(7, 5.5))?.id).toBe('mia');
      expect(hitTest(targets, ...PLAN.project(6.2, 5.5))?.id).toBe('omar');
    }
  });

  it('answers as brute force does: the token nearest to it, or else the desk below', () => {
    const rnd = random(1212);
    const wrong: string[] = [];
    const seen = { agent: 0, 'open-desk': 0, nothing: 0 };
    for (const staff of STAFF) {
      const model = modelOf('live', staff);
      const { w, h } = planBounds(model.layout.tiles_w, model.layout.tiles_h);
      const targets = targetsOf(model, (id) => (id === 'mia' ? walker({ x: 6.2, y: 5.4 }) : undefined), PERSPECTIVES.plan);
      const tokens = model.people.map((p) => ({ id: p.id, at: tokenAt(p, p.id === 'mia' ? walker({ x: 6.2, y: 5.4 }) : undefined) }));
      for (let i = 0; i < 4000; i++) {
        const [x, y]: Pt = [rnd() * (w + 40) - 28, rnd() * (h + 40) - 28];
        const far = ({ at }: (typeof tokens)[0]) => Math.hypot(x - at[0], y - at[1]);
        const token = tokens.find((t) => far(t) < AVATAR / 2);
        // The outline of a token has corners: right at its edge both answers are right.
        if (tokens.some((t) => Math.abs(far(t) - AVATAR / 2) < 0.15)) continue;
        const under = model.desks.find((d) => x > d.x * 64 && x < d.x * 64 + 128 && y > d.y * 64 && y < d.y * 64 + 64);
        const owner = under && model.people.find((p) => p.desk === under.id)?.id;
        const expected = token ? `agent ${token.id}` : under ? (owner ? `agent ${owner}` : `open-desk ${under.id}`) : 'nothing';
        const hit = hitTest(targets, x, y);
        const found = hit ? `${hit.kind} ${hit.id}` : 'nothing';
        seen[hit?.kind ?? 'nothing']++;
        if (found !== expected) wrong.push(`${x.toFixed(1)} ${y.toFixed(1)}: ${found}, not ${expected}`);
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(Math.min(...Object.values(seen))).toBeGreaterThan(100);
  });

  // "sharing the exact same entity state": there is nothing one can reach in one view only.
  it.each(OFFICE_SCENES)('finds everybody and every desk that a click in the room finds: %s', (scene) => {
    for (const staff of STAFF) {
      const model = modelOf(scene, staff);
      const walks = (id: string) => (id === 'mia' ? walker({ x: 6.5, y: 7.6 }) : undefined);
      const [room, plan] = (['iso', 'plan'] as const).map((view) => targetsOf(model, walks, PERSPECTIVES[view]));
      expect(plan.map(({ kind, id }) => [kind, id])).toEqual(room.map(({ kind, id }) => [kind, id]));
      // The middle of everything is what it is, in both.
      for (const view of ['iso', 'plan'] as const) {
        const targets = targetsOf(model, walks, PERSPECTIVES[view]);
        const middles = targets.map(({ outlines: [outline], at: [x, y] }): Pt => {
          const span = (axis: 0 | 1) => (Math.min(...outline.map((p) => p[axis])) + Math.max(...outline.map((p) => p[axis]))) / 2;
          return [x + span(0), y + span(1)];
        });
        const missed = targets.filter(({ id, kind }, i) => {
          const hit = hitTest(targets, ...middles[i]);
          return hit?.id !== id || hit.kind !== kind;
        });
        expect(missed.map((t) => `${view}: ${t.id}`)).toEqual([]);
      }
    }
  });
});

describe('people in the plan', () => {
  const [mia, sam] = [{ at: { x: 10, y: 10.15 }, desk: 'B3' }, { at: { x: 1.35, y: 3.85 }, desk: null }];

  it('are where they are in the room', () => {
    expect(tokenAt(mia, undefined)).toEqual(PLAN.project(10, 10.15));
    expect(tokenAt(mia, walker({ x: 6.5, y: 7.6 }))).toEqual(PLAN.project(6.5, 7.6));
    expect(tokenAt(sam, undefined)).toEqual(PLAN.project(1.35, 3.85));
  });

  it('fade out where they were, and then in where they are', () => {
    const steps = [1, 0.75, 0.5, 0.25, 0];
    const seen = steps.map((away) => [presence(walker({ away })), tokenAt(mia, walker({ away }))]);
    const [there, home] = [PLAN.project(4.5, 7.6), PLAN.project(10, 10.15)];
    expect(seen).toEqual([[1, there], [0.5, there], [0, there], [0.5, home], [1, home]]);
    expect(presence(undefined)).toBe(1);
  });

  it('cover their token and their name', () => {
    // At this size a CSS px of the name is 1.25 world px.
    const [x, y] = [100, 200];
    expect(tokenBoxes(mia, [x, y], 1.25, [80, 22], 'tag')).toEqual([[77, 177, 123, 223], [50, 228, 150, 255.5]]);
    // Whoever stands at the board has theirs beside them.
    expect(tokenBoxes(sam, [x, y], 1.25, [80, 22], 'tag')).toEqual([[77, 177, 123, 223], [128, 186.25, 228, 213.75]]);
    // Where there is no room for words there are none.
    for (const level of ['token', 'dot'] as const) expect(tokenBoxes(mia, [x, y], 1.25, [80, 22], level)).toEqual([[77, 177, 123, 223]]);
    // Tokens stop getting smaller at 26 px.
    const [[left, , right]] = tokenBoxes(mia, [x, y], 4, [80, 22], 'token');
    expect((right - left) / 4).toBe(AVATAR_MIN);
  });

  it('say who they are at any time, and what they carry on their way', () => {
    const { mia, sam } = live.agents;
    const walk = (over: Partial<WalkInfo>): WalkInfo => ({ ...live.walks[0], ...over });
    const role = shortRole(mia);
    expect(planText(mia, undefined)).toEqual({ name: 'Mia', role, bubble: null, parcel: null });
    expect(planText(mia, null)).toEqual(planText(mia, undefined));
    expect(planText(mia, walk({}))).toEqual({ name: 'Mia', role, bubble: null, parcel: { what: 'Bug report', which: 'TSK-11 → Ravi', tone: 'error' } });
    expect(planText(mia, walk({ label: 'Escalation · TSK-9', escalation: true })).parcel).toEqual({ what: 'Escalation', which: 'TSK-9', tone: 'decision' });
    expect(planText(sam, walk({ label: 'For your approval · TSK-3 · v2', handoffType: 'CODE_SUBMIT' })).parcel).toEqual({ what: 'For your approval', which: 'TSK-3 · v2', tone: 'action' });
    expect(planText(mia, walk({ label: 'Stand-up' })).parcel?.which).toBeNull();
  });

  it('have what they carry on their other side where the east wall is near', () => {
    // At zoom 1 in the reference window, in the base room and with a wing.
    const px = 1 / 0.7358;
    const turnsFrom = (tiles: number, px: number) => {
      const steps = Array.from({ length: tiles * 10 }, (_, i) => i / 10);
      const turned = steps.map((x) => cardTurns(PLAN.project(x, 7), px, tiles));
      const from = turned.indexOf(true);
      // From there on to the wall.
      expect(turned.slice(from).every(Boolean)).toBe(true);
      return steps[from];
    };
    // Six px beside the token there are 220 px for the card, and the wall is at 18 tiles.
    expect(turnsFrom(18, px)).toBeCloseTo(18 - (23 + 226 * px) / 64, 0);
    expect(turnsFrom(30, px)).toBeCloseTo(30 - (23 + 226 * px) / 64, 0);
    // The room around a smaller office is as large as the base one.
    expect(cardTurns(PLAN.project(12, 7), px, 12)).toBe(false);
    // However small the floor is, it stays on it.
    expect(turnsFrom(18, 6)).toBeGreaterThan(9);
    expect(cardTurns([0, 0], 20, 18)).toBe(false);
  });
});

describe('places in the plan', () => {
  const layout = floorLayout(8);
  const inside = ([x, y]: Pt, { x: left, y: top, w, h }: { x: number; y: number; w: number; h: number }) => x > left * 64 && x < (left + w) * 64 && y > top * 64 && y < (top + h) * 64;

  it('have their chips beside them, and never on top', () => {
    const spots = new Map(spotsOf(layout.hotspots).map((spot) => [spot.kind, planSpotAt(spot)]));
    const thing = (kind: string) => layout.furniture.find((f) => f.kind === kind)!;
    const zone = (kind: string) => layout.zones.find((z) => z.kind === kind)!;
    // Over the board and over the shelves, from the west wall on: a chip has its lower left corner there.
    for (const [kind, below] of [['SPRINT_BOARD', thing('SPRINT_BOARD')], ['LIBRARY', thing('SHELF')]] as const) {
      const [x, y] = spots.get(kind)!;
      expect(outside({ [`${kind} x`]: [0, x, 16], [`${kind} y`]: [below.y * 64 - 16, y, below.y * 64] })).toEqual([]);
    }
    // Right of the racks.
    const racks = layout.furniture.filter((f) => f.kind === 'RACK');
    const [x, y] = spots.get('SANDBOX')!;
    expect(x).toBeGreaterThan(Math.max(...racks.map((r) => r.x + r.w)) * 64);
    expect(outside({ y: [racks[0].y * 64, y, (racks[0].y + 1) * 64] })).toEqual([]);
    // You sit south of the middle of your desk, as everybody does.
    const desk = thing('CEO_DESK');
    const you = spots.get('YOUR_DESK')!;
    expect(you[0]).toBeCloseTo((desk.x + desk.w / 2) * 64, 6);
    const [slot] = layout.desk_slots;
    expect(you[1] / 64 - desk.y).toBeCloseTo(slot.seat.y - slot.y, 6);
    expect(inside(you, zone('CEO_OFFICE'))).toBe(true);
  });

  // ADR-0004: "The floor draws a dotted link from a waiting agent to whatever it waits on (a colleague,
  // a slot or you)."
  it('are where the line of whoever waits for them ends, at every zoom of every floor', () => {
    const css = repoFile('apps/desktop-client/src/office-canvas/plan-view.css');
    const [, aside] = /data-kind='SANDBOX'\] {\s+margin-left: calc\(\(var\(--floor-label-scale\) - 1\) \* (\d+)px\)/.exec(css)!.map(Number);
    for (const staff of STAFF) {
      const { tiles_w, tiles_h, hotspots } = floorLayout(staff);
      const camera = new Camera();
      camera.setFloor(planBounds(tiles_w, tiles_h), 0, PLAN);
      camera.resize(934, 624);
      const { base, fitZoom } = camera;
      const [racks, desk] = ['SANDBOX', 'YOUR_DESK'].map((kind) => spotsOf(hotspots).find((spot) => spot.kind === kind)!);
      for (let zoom = fitZoom; zoom < ZOOM_MAX; zoom += 0.01) {
        const px = labelSize(nameLevel(zoom), fitZoom) / base;
        // How large the chip is, and how far it has moved aside: in the layer, which is `base` times
        // as large as the floor.
        const scale = Math.max(1, 1 / zoom);
        const [corner, foot] = planSpotAt(racks);
        const [x, y] = planLineEnd(racks, px);
        const along = ((x - corner) * base - (scale - 1) * aside) / scale;
        // "Sandbox · idle" is 90 px wide or more.
        expect(outside({ [`${staff} people at ${zoom.toFixed(2)}`]: [5, along, 85] })).toEqual([]);
        expect(y).toBe(foot);
        expect(planLineEnd(desk, px)).toEqual(planSpotAt(desk));
      }
    }
  });

  it('are the middle of an open desk, and the corner of the papers that wait on one', () => {
    const slot = { x: 6, y: 8.6 };
    expect(planHireAt(slot)).toEqual([6 * 64 + 64, 8.6 * 64 + 32]);
    // "+ Open desk" is 78.4 px wide. The smallest desk that says so has 3 px more on both sides.
    expect((WORDS_FROM * 128 - 78.4) / 2).toBeCloseTo(3, 0);
    const [x, y] = queueAt(slot);
    // Ravi's on the artboard, inside of the 1 px border of his desk: the number's circle of 15 px at
    // (22, 3) while his papers are at (13, 12).
    expect([x - 6 * 64, y - 8.6 * 64].map((v) => +v.toFixed(6))).toEqual([1 + 22 + 15 / 2, 1 + 3 + 15 / 2 + 18]);
    // A packet lands on the papers: their upper sheet is 15 × 19 px large.
    expect(html).toContain('left: 13px; top: 12px; width: 15px; height: 19px;');
    const papers = papersAt(slot);
    expect([papers[0] - 6 * 64, papers[1] - 8.6 * 64].map((v) => +v.toFixed(6))).toEqual([1 + 13 - 1.5 + 15 / 2, 1 + 12 - 1 + 19 / 2 + 18]);
  });

  // DS-Floor-Kit: "Beacon. Over a desk that needs you; also shown in the side panel."
  it('are the other corner of a desk for the sign that whoever works there needs you', () => {
    // Ravi's desk is at (584, 372).
    const [, left, top, size] = /aria-label="Ravi is stuck[^"]*" style="position: absolute; left: (\d+)px; top: (\d+)px; width: (\d+)px;/.exec(html)!.map(Number);
    const slot = { x: 6, y: 5 };
    const [x, y] = beaconAt(slot);
    expect([BEACON, x - 6 * 64, y - 5 * 64]).toEqual([size, left - 584 + size / 2, top - 372 + size / 2]);
    // It shrinks with the floor until it would be too small to press.
    const width = (px: number) => {
      const [from, up, to, down] = beaconBox(slot, px);
      expect([(from + to) / 2, (up + down) / 2, down - up]).toEqual([x, y, to - from].map((v) => expect.closeTo(v, 9)));
      return to - from;
    };
    expect([width(0.5), width(1), width(BEACON / BEACON_MIN)]).toEqual([34, 34, 34].map((v) => expect.closeTo(v, 9)));
    expect(width(2)).toBeCloseTo(2 * 24, 9);
  });
});

describe('wings in the plan', () => {
  it.each(STAFF.map((staff, wings) => [wings, staff]))('are named, and the one to come is outlined: %i of them', (wings, staff) => {
    const layout = floorLayout(staff);
    const next = wingToCome(layout)!;
    const [left, top, right, bottom] = [next.x, next.y, next.x + next.w, next.y + next.h];
    // Its open desks and their chairs are inside, and no other desk is.
    for (const { x, y, seat, wing } of layout.desk_slots) {
      const corners: Pt[] = [PLAN.project(x, y), PLAN.project(x + 2, y + 1), [seat.x * 64 - CHAIR / 2, seat.y * 64 + CHAIR / 2]];
      const within = corners.map(([cx, cy]) => cx > left && cx < right && cy > top && cy < bottom);
      expect(within).toEqual(corners.map(() => wing === wings + 1));
    }
    const [wide, high] = [layout.tiles_w * 64, layout.tiles_h * 64];
    expect(outside({ left: [0, left, wide], top: [0, top, high], right: [0, right, wide], bottom: [0, bottom, high] })).toEqual([]);

    const names = wingNames(layout);
    expect(names.map((w) => w.name)).toEqual([...Array.from({ length: wings }, (_, i) => `Wing ${i + 1}`), 'Expansion wing']);
    expect(names.map((w) => w.coming)).toEqual(names.map((_, i) => i === wings));
    layout.zones
      .filter((zone) => zone.kind === 'WING')
      .forEach(({ x, y, w, h }, i) => {
        // Its lower left corner, where there are no desks.
        const { at, width } = names[i];
        const [west, east, south] = [x * 64, (x + w) * 64, (y + h) * 64];
        expect(outside({ start: [west, at[0], east], end: [west, at[0] + width, east], y: [south - 32, at[1], south] }), names[i].name).toEqual([]);
        expect(layout.desk_slots.every((slot) => slot.seat.y * 64 + AVATAR / 2 < at[1] - 14)).toBe(true);
      });
    const coming = names[wings];
    const desks = layout.desk_slots.filter((slot) => slot.wing > wings);
    expect(outside({ start: [left, coming.at[0], right], end: [left, coming.at[0] + coming.width, right], y: [top, coming.at[1], bottom] })).toEqual([]);
    // Beside the base room one of its plants stands there, and the whole name fits before it: it is
    // 110.2 px wide.
    const plants = layout.furniture.filter((f) => f.kind === 'PLANT' && (f.x + f.w) * 64 > left && f.x * 64 < right && (f.y + f.h) * 64 > coming.at[1] && f.y * 64 < coming.at[1] + 14 / 0.7358);
    expect(plants.map((f) => f.id)).toEqual(wings === 0 ? ['plant-2'] : []);
    for (const plant of plants) expect(coming.at[0] + coming.width).toBeLessThanOrEqual(plant.x * 64);
    expect(coming.width * 0.7358).toBeGreaterThan(110.2);
    // 14 px high at zoom 1, its name ends above the desks.
    expect(coming.at[1] + 14 / 0.7358).toBeLessThan(Math.min(...desks.map((slot) => slot.y)) * 64);
  });

  it('have their name end where something stands beside it, and nowhere else', () => {
    const layout = floorLayout(8);
    const { x, y, w } = wingToCome(layout)!;
    const { width: all, at } = wingNames({ ...layout, furniture: [] })[0];
    expect([at[0] - x, all]).toEqual([12, w - 24]);
    /** With a lamp there, in world px from the corner of the wing. */
    const roomWith = (dx: number, dy: number) => wingNames({ ...layout, furniture: [{ ...layout.furniture[0], kind: 'LAMP', x: (x + dx) / 64, y: (y + dy) / 64, w: 0.25, h: 0.25 }] })[0].width;
    expect([roomWith(100, 0), roomWith(100, 50)]).toEqual([88, 88]);
    // Above the wing, beside its desks, west of it and east of it.
    expect([roomWith(100, -20), roomWith(100, 60), roomWith(-40, 10), roomWith(w + 5, 10)]).toEqual([all, all, all, all]);
  });

  it('come to nothing in an office that cannot grow', () => {
    const layout = floorLayout(8);
    const full = { ...layout, desk_slots: layout.desk_slots.filter((slot) => slot.wing === 0) };
    expect([wingToCome(full), wingNames(full)]).toEqual([null, []]);
  });
});

describe('both ways to look at the office', () => {
  it('put people and places where the floor is', () => {
    for (const view of ['iso', 'plan'] as const) {
      const { projection, bounds, headOf, hireAt, spotAt } = PERSPECTIVES[view];
      for (const staff of STAFF) {
        const model = modelOf('live', staff);
        const { tiles_w, tiles_h, hotspots } = model.layout;
        const { x, y, w, h } = bounds(tiles_w, tiles_h);
        const points = [
          ...model.people.map((p) => headOf(p, undefined)),
          ...model.desks.map((d) => hireAt(d)),
          ...spotsOf(hotspots).map((spot) => spotAt(spot)),
          projection.project(0, 0),
          projection.project(tiles_w, tiles_h),
        ];
        const corners: Pt[] = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
        expect(points.filter((p) => !contains(corners, ...p)).map(String)).toEqual([]);
      }
      expect(bounds(18, 13)).toEqual(projection.room);
    }
  });
});
