// @vitest-environment node
// What lies over the canvas (plan P3.6): the three levels of a name, where things hang, what they say
// and in which order. Places and words are compared with what Office-Iso's own script makes of them.

import { describe, expect, it } from 'vitest';
import type { OfficeData, WalkInfo } from '../data/state';
import type { Consult, Turn } from '../protocol';
import { Camera, ZOOM_MAX } from './camera';
import { floorLayout, OFFICE_SCENES, officeScene } from './fixtures';
import { floorModel, type FloorModel, type PersonModel } from './floorModel';
import {
  CHIPS_TOUCH_BELOW,
  consultLine,
  consultText,
  errandOf,
  floorSummary,
  headOf,
  hireAt,
  labelSize,
  layerStyle,
  levelOf,
  nameAt,
  nameBoxes,
  nameDetails,
  nameLevel,
  nameText,
  openConsults,
  readingOrder,
  spotAt,
  spotLabel,
  spotsOf,
  type Box,
} from './overlayModel';
import type { Walker, WalkPhase } from './pathfinding/walker';
import { floorBounds, type Pt } from './projection';
import { artboard, random, WALKING_MIA, type Artboard } from './testing';

const NOW = Date.UTC(2026, 0, 5, 9);
const SETTINGS = { mode: 'day', perspective: 'iso', selectedId: null, reducedMotion: false } as const;
const live = officeScene('live', 8, NOW);
const byId = (model: FloorModel) => new Map(model.people.map((p) => [p.id, p]));
const people = byId(floorModel(live, SETTINGS));
const person = (id: string): PersonModel => people.get(id)!;

/** Somebody on their way, as far as names care. */
const walker = (over: Partial<Walker> = {}) => ({ walk: live.walks[0], phase: 'out', ...WALKING_MIA, away: 1, ...over }) as Walker;
/** A point of the floor as the drawing writes it: in % of its 1200 × 760 px, to two places. */
const written = ([x, y]: Pt) => ({ left: `${(x / 12).toFixed(2)}%`, top: `${(y / 7.6).toFixed(2)}%` });
const places = (things: Artboard['tags'] | Artboard['spots']) => things.map(({ left, top }) => ({ left, top }));

describe('a name', () => {
  it('gives way to a token below 75% and to a dot below 50%', () => {
    expect([1.5, 1, 0.75].map(nameLevel)).toEqual(['tag', 'tag', 'tag']);
    expect([0.7499, 0.6, 0.5].map(nameLevel)).toEqual(['token', 'token', 'token']);
    expect([0.4999, 0.46, 0.1].map(nameLevel)).toEqual(['dot', 'dot', 'dot']);
  });

  it('keeps its size on the screen below 100%, and grows with the floor above', () => {
    const camera = new Camera();
    camera.fitToViewport(floorBounds(54, 13), 934, 624);
    const rnd = random(8);
    for (let i = 0; i < 200; i++) {
      camera.zoomTo(rnd() * ZOOM_MAX);
      const [, transform, base, scale] = /^transform: (.+); --floor-base: (.+); --floor-label-scale: (.+);$/.exec(layerStyle(camera)) ?? [];
      expect(transform).toBe(camera.toCssTransform());
      expect(Number(base)).toBeCloseTo(camera.base, 5);
      expect(Number(scale) * camera.zoom).toBeCloseTo(Math.max(1, camera.zoom), 4);
    }
  });

  it.each(OFFICE_SCENES)('hangs where the drawing has it: %s', (scene) => {
    const office = officeScene(scene, 8, NOW);
    // The drawing starts at the desks, the farthest first. Whoever walks comes after them, and Sam
    // last.
    const mia = office.walks.map(() => 'mia');
    const seated = floorModel(office, SETTINGS).people.filter((p) => ![...mia, 'sam'].includes(p.id));
    const hung = [...seated, ...mia.map(person), person('sam')].map((p) => written(nameAt(headOf(p, mia.includes(p.id) ? walker() : undefined))));
    expect(hung).toEqual(places(artboard(scene, 'day').tags));
  });

  it('goes with the larger half of somebody who fades from one place to another', () => {
    const at = (away: number) => headOf(person('mia'), walker({ away }));
    expect(at(0.49)).toEqual(headOf(person('mia'), undefined));
    expect(at(0.5)).toEqual(at(1));
    expect(at(1)).not.toEqual(at(0));
    // On their feet people are taller than in a chair, unless they never sit.
    const sam = person('sam');
    expect(headOf(sam, walker({ ...sam.at }))).toEqual(headOf(sam, undefined));
  });

  it.each(['', 'kai', 'mia', 'sam'])('says what the drawing says, with “%s” selected', (selected) => {
    const said = [...Object.values(live.agents)].map((a) => {
      const { name, role } = nameText(live, a, a.id === selected, a.id === 'mia' ? live.walks[0] : undefined);
      return role ? `${name} · ${role}` : name;
    });
    expect(said.sort()).toEqual(
      artboard('live', 'day', selected)
        .tags.map((t) => t.label)
        .sort(),
    );
  });

  it('adds what they are doing, but not of people who are free', () => {
    const bubbles = Object.values(live.agents).map((a) => [a.id, nameText(live, a, false, undefined).bubble]);
    expect(Object.fromEntries(bubbles)).toEqual({
      nora: null,
      omar: 'Working on TSK-8',
      lena: null,
      theo: 'Benched',
      kai: 'Working on TSK-7',
      ravi: 'TSK-11 needs you',
      mia: 'Bug report · TSK-11 → Ravi',
      sara: 'Waiting on TSK-11',
      sam: 'Watching the board',
    });
    // Whatever the office still says about somebody who is free is out of date.
    expect(nameText(live, { ...live.agents.nora, status_bubble: 'Working on TSK-1' }, false, undefined).bubble).toBeNull();
    expect(nameText(live, { ...live.agents.kai, status_bubble: null }, false, undefined).bubble).toBeNull();
  });

  it('says once where somebody is going, and nothing about it on the way back', () => {
    const { mia, ravi } = live.agents;
    const [walk] = live.walks;
    expect(nameText(live, mia, false, walk)).toEqual({ name: 'Mia → Ravi', role: null, bubble: null, parcel: null });
    expect(nameText(live, mia, true, walk)).toEqual({ name: 'Mia', role: 'QA Tester', bubble: 'Bug report · TSK-11 → Ravi', parcel: null });
    for (const selected of [true, false]) expect(nameText(live, mia, selected, null)).toMatchObject({ name: 'Mia', bubble: null });
    // Escalations and approvals name nobody: they come to you.
    const escalation: WalkInfo = { ...walk, agentId: 'ravi', toAgentId: null, escalation: true };
    expect(nameText(live, ravi, false, escalation)).toEqual({ name: 'Ravi → You', role: null, bubble: null, parcel: null });
    // A walk that leads to nobody leaves the bubble to say so. A colleague may have left meanwhile.
    expect(nameText(live, mia, false, { ...walk, toAgentId: null })).toMatchObject({ name: 'Mia', bubble: 'Bug report · TSK-11 → Ravi' });
    expect(nameText(live, mia, false, { ...walk, toAgentId: 'gone' }).name).toBe('Mia → Someone');
  });

  it('knows an errand from the way back and from staying', () => {
    const errand = (phase: WalkPhase) => errandOf(walker({ phase }));
    expect((['out', 'burst', 'pause'] as const).map(errand)).toEqual([live.walks[0], live.walks[0], live.walks[0]]);
    expect(errand('home')).toBeNull();
    expect([errand('waiting'), errand('stopped'), errandOf(undefined)]).toEqual([undefined, undefined, undefined]);
  });

  it('tells role, state and work to whoever cannot see the glyph', () => {
    const details = (id: string) => nameDetails(live, live.agents[id], NOW + 5 * 60_000);
    expect(details('kai')).toBe(', Frontend, Working. TSK-7 · Task 7. Show in the inspector');
    expect(details('ravi')).toBe(', Backend, Needs you. TSK-11 · blocked. Show in the inspector');
    expect(details('theo')).toBe(', Docs, Paused. Benched by you. Show in the inspector');
    expect(details('nora')).toMatch(/^, Analyst, Idle\. Free.*5.* Show in the inspector$/);
  });
});

describe('chips', () => {
  it('hang where the drawing has them', () => {
    const { spots } = artboard('kickoff', 'day');
    const model = floorModel(officeScene('kickoff', 8, NOW), SETTINGS);
    expect(spotsOf(model.layout.hotspots).map((s) => written(spotAt(s)))).toEqual(places(spots.slice(0, 4)));
    // Its fifth chip is one for both desks of the next wing. Here each open desk has one.
    const open = model.desks.filter((desk) => desk.state === null && !desk.id.startsWith('E'));
    expect(open.map((desk) => written(hireAt(desk)))).toEqual(places(spots.slice(5)));
    expect(open.map((desk) => desk.id)).toEqual(['A4', 'B4']);
  });

  it('say where they lead, and how busy the sandbox is', () => {
    const spots = spotsOf(live.layout.hotspots);
    expect(spots.map((s) => [spotLabel(s, live.sandbox), s.route])).toEqual([
      ['Your desk', '/desk'],
      ['Sprint board', '/board'],
      ['Library', '/library'],
      ['Sandbox · 1 of 2 busy', '/settings#sandbox'],
    ]);
    expect(spotsOf(floorLayout(32).hotspots)).toHaveLength(4);
  });

  it('of the board and the sandbox part before they touch', () => {
    // As wide as the browser draws them, and some px for the sandbox of a stronger machine.
    const [board, sandbox] = [82, 148];
    const [a, b] = spotsOf(live.layout.hotspots).filter((s) => s.kind === 'SPRINT_BOARD' || s.kind === 'SANDBOX');
    expect((spotAt(b)[0] - spotAt(a)[0]) * CHIPS_TOUCH_BELOW).toBeGreaterThan((board + sandbox) / 2);
  });
});

describe('the order of the Tab key', () => {
  it('goes from desk to desk as one reads them, into the wings', () => {
    const { desks } = floorModel(officeScene('live', 24, NOW), SETTINGS);
    const expected = ['A1', 'A2', 'A3', 'A4', 'B1', 'B2', 'B3', 'B4', ...Array.from({ length: 18 }, (_, i) => `E${i + 1}`)];
    const rnd = random(5);
    for (let i = 0; i < 50; i++) {
      const shuffled = desks.map((desk) => ({ desk, by: rnd() })).sort((a, b) => a.by - b.by);
      const mixed = shuffled.map(({ desk }) => desk);
      const before = [...mixed];
      expect(readingOrder(mixed).map((desk) => desk.id)).toEqual(expected);
      expect(mixed).toEqual(before);
    }
  });
});

describe('a question', () => {
  const [question] = Object.values(live.consults);
  const ask = (over: Partial<Consult> = {}): Consult => ({ ...question, ...over });
  const turn = (over: Partial<Turn>) => ({ agent_id: 'kai', started_at: NOW - 60_000, ended_at: null, ...over }) as Turn;
  const open = (consults: Consult[], over: Partial<OfficeData> = {}) => {
    const office = { ...live, ...over, consults: Object.fromEntries(consults.map((c) => [c.id, c])) };
    return openConsults(office, byId(floorModel(office, SETTINGS))).map((c) => c.id);
  };
  const inState = (id: string, state: OfficeData['agents'][string]['state']) => ({ agents: { ...live.agents, [id]: { ...live.agents[id], state } } });

  const between = (from: Pt, to: Pt, names?: Box[], px?: number) => consultLine(from, to, levelOf(from, to), names, px);

  it('hangs between two heads as in the drawing', () => {
    const drawn = artboard('live', 'day');
    const line = between(headOf(person('kai'), undefined), headOf(person('omar'), undefined));
    expect(written(line.bubble)).toEqual({ left: drawn.bubbleLeft, top: drawn.bubbleTop });
    const path = drawn.shapes.find((s) => s.da === '2 6')?.d;
    expect(line.path).toBe(path);
    expect(consultText(live, question)).toBe('Kai asked Omar: is task.status an enum?');
  });

  it('goes up as far as the names around it need, and its line with it', () => {
    // At the size of the reference window, where the names of Kai and Omar are this wide.
    const px = 1 / 0.788;
    expect(nameBoxes(person('kai'), [10, 100], 2, [30, 12])).toEqual([[-20, 74, 40, 98]]);
    const [kai, omar, nora] = ['kai', 'omar', 'nora'].map((id) => headOf(person(id), undefined));
    const name = (head: Pt, width: number) => nameBoxes(person('kai'), head, px, [width, 24])[0];
    const drawn = between(kai, omar);
    // Omar's covers its edge. That is how the drawing would have it, too.
    expect(between(kai, omar, [name(kai, 165), name(omar, 175), name(nora, 60)], px)).toEqual(drawn);
    // Selected, Kai's is wider. The next gap is between it and Nora's.
    const names = [name(kai, 222), name(omar, 175), name(nora, 60)];
    const { path, bubble } = between(kai, omar, names, px);
    expect(bubble[0]).toBe(drawn.bubble[0]);
    expect(bubble[1]).toBeCloseTo(Math.min(names[0][1], names[1][1]) - 9 * px, 9);
    expect(bubble[1] - 9 * px).toBeGreaterThan(names[2][3]);
    // Still a curve from head to head: its middle rises as far as the bubble does.
    const middle = (d: string) => {
      const [, y0, , y1, , y2] = d.match(/-?[\d.]+/g)!.map(Number);
      return (y0 + 2 * y1 + y2) / 4;
    };
    expect(middle(drawn.path) - middle(path)).toBeCloseTo(drawn.bubble[1] - bubble[1], 0);
  });

  it('finds the lowest gap there is, however names hang', () => {
    const rnd = random(88);
    const seen = { stays: 0, moves: 0 };
    const mistakes: string[] = [];
    for (let round = 0; round < 400; round++) {
      const px = 1 + rnd();
      const names = Array.from({ length: Math.floor(rnd() * 12) }, (): Box => {
        const size = [20 + rnd() * 200, 10 + rnd() * 20] as const;
        return nameBoxes(person('kai'), [rnd() * 400 - 200, rnd() * -300 + 20], px, size)[0];
      });
      const free = (y: number, room: number) => names.every(([left, top, right, bottom]) => left >= room * px || right <= -room * px || top >= y + room * px - 1e-9 || bottom <= y - room * px + 1e-9);
      const { bubble } = between([-50, 0], [50, 0], names, px);
      if (free(-14, 6)) {
        seen.stays++;
        if (bubble[1] !== -14) mistakes.push(`${round}: left its place`);
        continue;
      }
      seen.moves++;
      if (!free(bubble[1], 9)) mistakes.push(`${round}: hidden`);
      for (let y = -14; y > bubble[1] + 0.25; y -= 0.25) if (free(y, 9)) mistakes.push(`${round}: there is room at ${y}, not only at ${bubble[1]}`);
    }
    expect(mistakes.slice(0, 5)).toEqual([]);
    expect(Math.min(seen.stays, seen.moves)).toBeGreaterThan(100);
  });

  it('makes room for names as large as they are, or get while it stays where it is', () => {
    // Fitted, which an office is most of the time.
    expect([labelSize('tag', 1), labelSize('token', 0.7316), labelSize('dot', 0.4759)]).toEqual([1, 1 / 0.7316, 1 / 0.4759]);
    // Closer than that, or farther away.
    expect([labelSize('tag', 0.7316), labelSize('token', 0.4759)]).toEqual([1 / 0.75, 2]);
    expect([labelSize('token', 1), labelSize('tag', 0.4759)]).toEqual([2, 1 / 0.75]);
  });

  it.each(OFFICE_SCENES)('is only open where the drawing has one: %s', (scene) => {
    const office = officeScene(scene, 8, NOW);
    expect(openConsults(office, byId(floorModel(office, SETTINGS)))).toHaveLength(artboard(scene, 'day').consult ? 1 : 0);
  });

  it('is over with the answer, or once whoever asked no longer works', () => {
    expect(open([ask()])).toEqual(['cns_1']);
    expect(open([ask({ answer: 'Yes', answered_at: NOW + 5 })])).toEqual([]);
    // An answer may be empty. The time says that there is one.
    expect(open([ask({ answer: '', answered_at: NOW + 5 })])).toEqual([]);
    expect(open([ask()], inState('kai', 'WAITING_FOR_PEER'))).toEqual(['cns_1']);
    for (const state of ['IDLE', 'BLOCKED', 'FROZEN'] as const) expect(open([ask()], inState('kai', state))).toEqual([]);
    // Whoever is asked may be doing anything.
    for (const state of ['IDLE', 'BLOCKED', 'FROZEN'] as const) expect(open([ask()], inState('omar', state))).toEqual(['cns_1']);
  });

  it('is over with the turn it was asked in, even if it never got an answer', () => {
    expect(open([ask()], { turns: { kai: turn({}) } })).toEqual(['cns_1']);
    expect(open([ask()], { turns: { kai: turn({ ended_at: NOW + 1 }) } })).toEqual([]);
    expect(open([ask()], { turns: { kai: turn({ started_at: NOW + 1 }) } })).toEqual([]);
    // The last turn this page has seen ended before: the question belongs to one it has not.
    expect(open([ask()], { turns: { kai: turn({ ended_at: NOW - 1 }) } })).toEqual(['cns_1']);
    expect(open([ask()], { turns: { omar: turn({ agent_id: 'omar', ended_at: NOW + 1 }) } })).toEqual(['cns_1']);
  });

  it('is the last of whoever asks, and everybody may ask one', () => {
    const later = ask({ id: 'cns_2', to_agent_id: 'lena', asked_at: NOW + 1 });
    expect(open([ask(), later])).toEqual(['cns_2']);
    expect(open([later, ask()])).toEqual(['cns_2']);
    // Kai would not have asked again without giving up on the first question.
    expect(open([ask(), { ...later, answered_at: NOW + 2 }])).toEqual([]);
    expect(open([ask(), ask({ id: 'cns_3', from_agent_id: 'omar', to_agent_id: 'kai' })])).toEqual(['cns_1', 'cns_3']);
  });

  it('needs both of them in the office', () => {
    expect(open([ask({ from_agent_id: 'gone' }), ask({ id: 'cns_2', to_agent_id: 'gone' })])).toEqual([]);
  });
});

describe('the floor', () => {
  it('says in one line who and what is there', () => {
    expect(floorSummary(floorModel(live, SETTINGS))).toBe('Office floor with 9 people at 10 desks');
    expect(floorSummary(floorModel(officeScene('kickoff', 8, NOW), SETTINGS))).toBe('Office floor with 7 people at 10 desks');
  });
});
