// @vitest-environment node
// What lies over the canvas (plan P3.6): the three levels of a name, where things hang, what they say
// and in which order. Places and words are compared with what Office-Iso's own script makes of them.

import { describe, expect, it } from 'vitest';
import type { OfficeData, WalkInfo } from '../data/state';
import { AGENT_STATE_TO_VISIBLE } from '../design/status';
import type { Agent, Consult, Task, Turn } from '../protocol';
import { boxAt, type Box } from './boxes';
import { Camera, ZOOM_MAX } from './camera';
import { floorLayout, OFFICE_SCENES, officeScene } from './fixtures';
import { floorModel, type FloorModel, type PersonModel } from './floorModel';
import {
  awaitedBy,
  chipFoot,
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
  lineToHead,
  lineToPlace,
  nameAt,
  nameBoxes,
  nameDetails,
  nameLevel,
  nameText,
  openConsults,
  readingOrder,
  spotAcross,
  spotAt,
  spotLabel,
  spotsOf,
  stuckText,
} from './overlayModel';
import type { Walker, WalkPhase } from './pathfinding/walker';
import { floorBounds, type Pt } from './projection';
import { artboard, floorArtboard, random, WALKING_MIA, type Artboard } from './testing';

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
    // In the drawing's own words.
    const sandbox = spots[3];
    for (const scene of ['live', 'done'] as const) {
      const words = artboard(scene, 'day').spots.map((s) => s.label);
      expect(words).toContain(spotLabel(sandbox, officeScene(scene).sandbox));
    }
    expect(spotLabel(sandbox, { ...live.sandbox, runners_busy: 3, runners_max: 4 })).toBe('Sandbox · 3 of 4 busy');
    expect(spotsOf(floorLayout(32).hotspots)).toHaveLength(4);
  });

  it('of the board and the sandbox part before they touch', () => {
    // As wide as the browser draws them, and some px for the sandbox of a stronger machine.
    const [board, sandbox] = [82, 148];
    const [a, b] = spotsOf(live.layout.hotspots).filter((s) => s.kind === 'SPRINT_BOARD' || s.kind === 'SANDBOX');
    expect((spotAt(b)[0] - spotAt(a)[0]) * CHIPS_TOUCH_BELOW).toBeGreaterThan((board + sandbox) / 2);
    /** The room between them on a floor of so many CSS px per world px. */
    const gap = (scale: number, tight: boolean) => {
      const box = (spot: typeof a, width: number) => boxAt(spotAt(spot), [width, 24], 1 / scale, spotAcross(spot.kind, tight));
      return (box(b, sandbox)[0] - box(a, board)[2]) * scale;
    };
    expect(Math.min(gap(CHIPS_TOUCH_BELOW, false), gap(CHIPS_TOUCH_BELOW, true), gap(0.35, true))).toBeGreaterThan(0);
    expect(gap(0.6, false)).toBeLessThan(0);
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

  it('stays off names and heads, and its line goes with it', () => {
    // At the size of the reference window.
    const px = 1 / 0.788;
    expect(nameBoxes(person('kai'), [10, 100], 2, [30, 12])).toEqual([
      [-20, 74, 40, 98],
      [0, 100, 20, 124],
    ]);
    const [kai, omar] = ['kai', 'omar'].map((id) => headOf(person(id), undefined));
    /** Everybody's name and head, with names this wide. */
    const taken = (width: number) => [...people.values()].flatMap((p) => nameBoxes(p, headOf(p, undefined), px, [width, 24]));
    const drawn = between(kai, omar, [], px);
    // Names as short as the drawing's leave it where it is, but for a px or two.
    expect(Math.hypot(...between(kai, omar, taken(60), px).bubble.map((v, i) => v - drawn.bubble[i]))).toBeLessThan(3 * px);
    for (const width of [90, 120, 175, 222]) {
      const { path, bubble, box } = between(kai, omar, taken(width), px);
      // As large as a target has to be, with a gap around it, and all of it is free.
      expect([(box[2] - box[0]) / px, (box[3] - box[1]) / px]).toEqual([expect.closeTo(26, 9), expect.closeTo(26, 9)]);
      expect([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]).toEqual(bubble.map((v) => expect.closeTo(v, 9)));
      expect(taken(width).filter(([left, top, right, bottom]) => Math.min(right, box[2]) - Math.max(left, box[0]) > 1e-9 && Math.min(bottom, box[3]) - Math.max(top, box[1]) > 1e-9)).toEqual([]);
      // Still a curve from head to head. Its middle goes as far as the bubble does.
      const middle = (d: string) => {
        const [x0, y0, x1, y1, x2, y2] = d.match(/-?[\d.]+/g)!.map(Number);
        return [(x0 + 2 * x1 + x2) / 4, (y0 + 2 * y1 + y2) / 4];
      };
      const [was, is] = [middle(drawn.path), middle(path)];
      expect([is[0] - was[0], is[1] - was[1]]).toEqual(bubble.map((v, i) => expect.closeTo(v - drawn.bubble[i], 0)));
      expect(path.split(/[MQ ]/).filter((_, i) => i !== 3 && i !== 4)).toEqual(drawn.path.split(/[MQ ]/).filter((_, i) => i !== 3 && i !== 4));
    }
  });

  it('makes room for names as large as they are, or get while it stays where it is', () => {
    // Fitted, which an office is most of the time.
    expect([labelSize('tag', 1), labelSize('token', 0.7316), labelSize('dot', 0.4759)]).toEqual([1, 1 / 0.7316, 1 / 0.4759]);
    // Closer than that, or farther away.
    expect([labelSize('tag', 0.7316), labelSize('token', 0.4759)]).toEqual([1 / 0.75, 2]);
    expect([labelSize('token', 1), labelSize('tag', 0.4759)]).toEqual([2, 1 / 0.75]);
  });

  it('comes after those that were asked before it', () => {
    const third = ask({ id: 'cns_3', from_agent_id: 'sam', to_agent_id: 'kai', asked_at: question.asked_at + 1 });
    const second = ask({ id: 'cns_2', from_agent_id: 'mia', to_agent_id: 'kai', asked_at: question.asked_at });
    expect(open([third, question, second])).toEqual(['cns_1', 'cns_2', 'cns_3']);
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

// ADR-0004: "The floor draws a dotted link from a waiting agent to whatever it waits on (a colleague,
// a slot or you)."
describe('the line of somebody who waits', () => {
  const { sara, kai } = live.agents;
  const [hers] = Object.values(live.tasks).filter((t) => t.assigned_agent_id === 'sara');
  const stuck = live.tasks[live.agents.ravi.current_task_id!];
  /** The office with some of its tasks as they are not. */
  const withTasks = (...tasks: Task[]): OfficeData => ({ ...live, tasks: { ...live.tasks, ...Object.fromEntries(tasks.map((t) => [t.id, t])) } });

  it('leads to you, or to the racks, whatever else there is to do', () => {
    for (const agent of [sara, kai]) {
      expect(awaitedBy(live, { ...agent, state: 'PAUSED_HITL' })).toEqual({ place: 'YOUR_DESK' });
      expect(awaitedBy(live, { ...agent, state: 'WAITING_SLOT' })).toEqual({ place: 'SANDBOX' });
    }
  });

  it('leads to whoever has the task that comes before theirs', () => {
    expect([hers.depends_on, stuck.assigned_agent_id, awaitedBy(live, sara)]).toEqual([[stuck.id], 'ravi', { agentId: 'ravi' }]);
    // As in the golden project, where Sara is not at any task yet.
    const waiting = { ...sara, current_task_id: null };
    expect(awaitedBy(live, waiting)).toEqual({ agentId: 'ravi' });
    // What is done holds up nobody, and neither does what nobody does, or what she does herself.
    const others = ['tsk_1', 'tsk_5'];
    for (const agent of [sara, waiting]) {
      expect(awaitedBy(withTasks({ ...stuck, status: 'DONE' }), agent)).toBeNull();
      expect(awaitedBy(withTasks({ ...stuck, assigned_agent_id: null }), agent)).toBeNull();
      expect(awaitedBy(withTasks({ ...stuck, assigned_agent_id: 'sara' }), agent)).toBeNull();
      const [first, second] = others.map((id, i): Task => ({ ...live.tasks[id], assigned_agent_id: [null, 'omar'][i] }));
      expect(awaitedBy(withTasks(first, second, { ...hers, depends_on: [first.id, second.id, stuck.id] }), agent)).toEqual({ agentId: 'omar' });
    }
  });

  it('is only drawn when somebody knows where to', () => {
    // Kai asked somebody something. This page has not heard whom: what his next task waits for is
    // not it.
    const next: Task = { ...hers, id: 'next', assigned_agent_id: 'kai', status: 'READY' };
    const office = withTasks(next);
    expect(awaitedBy(office, { ...kai, state: 'WAITING_FOR_PEER' })).toBeNull();
    expect(awaitedBy(office, { ...kai, state: 'WAITING_FOR_PEER', current_task_id: null })).toEqual({ agentId: 'ravi' });
    expect(awaitedBy(withTasks({ ...next, status: 'DONE' }), { ...kai, state: 'WAITING_FOR_PEER', current_task_id: null })).toBeNull();
    expect(awaitedBy(live, { ...sara, current_task_id: 'gone' })).toBeNull();
    // Whoever does not wait has none.
    const states = Object.entries(AGENT_STATE_TO_VISIBLE) as [Agent['state'], string][];
    for (const [state, visible] of states) expect([state, awaitedBy(live, { ...sara, state }) !== null]).toEqual([state, visible === 'waiting']);
  });

  it('is the arc of a question between two heads, and comes to a chip from below', () => {
    const [from, to] = ['sara', 'ravi'].map((id) => headOf(person(id), undefined));
    expect(lineToHead(from, to, levelOf(from, to))).toBe(consultLine(from, to, levelOf(from, to)).path);
    for (const spot of spotsOf(live.layout.hotspots)) {
      const [x, y] = spotAt(spot);
      // A chip is 24 px high.
      expect(chipFoot(spot, 1.3)).toEqual([x, y + 12 * 1.3]);
      const [x0, y0, x1, y1, x2, y2] = lineToPlace(from, chipFoot(spot, 1.3)).match(/-?[\d.]+/g)!.map(Number);
      expect([x0, y0, x2, y2]).toEqual([from[0], from[1] + 4, x, y + 12 * 1.3].map((v) => expect.closeTo(v, 0)));
      expect(x1 - x2).toBeCloseTo(0, 0);
      expect(y1).toBeGreaterThan(y2);
    }
  });
});

describe('the sign over the desk of somebody who is stuck', () => {
  it('says so in the artboard’s words', () => {
    const [, label] = /aria-label="(Ravi is stuck[^"]*)"/.exec(floorArtboard('live').html)!;
    expect(stuckText(live, live.agents.ravi)).toBe(label.replace('TSK-108', 'TSK-11'));
    expect(stuckText(live, { ...live.agents.ravi, current_task_id: null })).toBe('Ravi is stuck. Open alerts');
    expect(stuckText(live, { ...live.agents.ravi, current_task_id: 'gone' })).toBe('Ravi is stuck. Open alerts');
  });
});
