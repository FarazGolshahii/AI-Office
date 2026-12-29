// What happens in the offices of the TC-UI-02 check (plan P3.10): who is there, who walks when, and
// what they write meanwhile; and what there is to say about the walks in the end. The check itself
// (scripts/tc-ui-02.mjs) plays it on the real Office screen and measures.

import type { OfficeData } from '../../src/data/state';
import { floorLayoutFor, officeScene } from '../../src/office-canvas/fixtures';
import { floorModel, type FloorPerspective } from '../../src/office-canvas/floorModel';
import type { FloorMode } from '../../src/office-canvas/palette';
import { audit, tcUi02Floor } from '../../src/office-canvas/pathfinding/testing';
import type { FloorWalk } from '../../src/office-canvas/telemetry';
import type { Agent, DeskSlot, FloorLayout, ServerEvent } from '../../src/protocol';

export interface StressStep {
  /** So many ms after the start. */
  at: number;
  /** The floor plan changes, something happens, or somebody switches the light. */
  office?: OfficeData;
  events?: ServerEvent[];
  lighting?: FloorMode;
}

export interface StressScene {
  title: string;
  /** How one looks at the floor. */
  view: FloorPerspective;
  /** The office before anybody gets up. */
  office: OfficeData;
  /** The people who walk, in the order of their desks. */
  walkers: readonly string[];
  /** Those who write code all the time. The engine lets eight people do so at once. */
  writers: readonly string[];
  /** Whose code the Inspector shows. */
  inspected?: string;
  steps: readonly StressStep[];
  /** How long to watch, in ms. Whoever is still on their way then gets home as well. */
  watch: number;
}

const TASK = 'tsk_7';
/** `max_active_streams` (QA plan, stress test A). */
const STREAMS = 8;
/** How fast a model answers somebody (QA plan, TC-WIRE-03), and how long a token is, in letters. */
const TOKENS_PER_SECOND = 50;
const TOKEN = 4;

/** Somebody sits at each of these desks and is busy. */
function atWork(layoutFor: (seated: Readonly<Record<string, string>>) => FloorLayout, desks: readonly string[], now: number): OfficeData {
  const office = officeScene('live', desks.length, now);
  const people = Object.values(office.agents).filter((a) => !a.is_fixed);
  const team = people.map((a, i): Agent => ({ ...a, desk_slot: desks[i], state: 'CODING', frozen_reason: null, current_task_id: TASK, status_bubble: `Writing part-${i + 1}.ts` }));
  const fixed = Object.values(office.agents).filter((a) => a.is_fixed);
  return {
    ...office,
    agents: Object.fromEntries([...team, ...fixed].map((a) => [a.id, a])),
    layout: layoutFor(Object.fromEntries(team.map((a) => [a.desk_slot, a.id]))),
    consults: {},
    walks: [],
  };
}

/** The same office with nothing to do. */
export const atRest = (office: OfficeData): OfficeData => ({
  ...office,
  agents: Object.fromEntries(Object.values(office.agents).map((a) => [a.id, { ...a, state: 'IDLE', status_bubble: null, current_task_id: null }])),
  sandbox: { ...office.sandbox, runners_busy: 0 },
});

const seated = ({ layout }: OfficeData) => layout.desk_slots.flatMap(({ agent_id, seat }) => (agent_id ? [{ id: agent_id, seat }] : []));

/** Everybody gets up at the same moment and brings something to the person so many desks further on. */
function everybody(office: OfficeData, further: number): ServerEvent[] {
  const people = seated(office);
  return people.map(({ id, seat }, i) => {
    const to = people[(i + further) % people.length];
    return {
      type: 'AgentWalkTriggered',
      agent_id: id,
      to_agent_id: to.id,
      from_desk: seat,
      to_desk: to.seat,
      handoff_id: null,
      handoff_type: 'CODE_SUBMIT',
      escalation: false,
      label: 'Code for review · TSK-7',
      path_nodes: null,
    };
  });
}

/** Who sits where on the floor of TC-UI-02, which has desks but no names for them. */
function named(layout: FloorLayout, people: Readonly<Record<string, string>>): DeskSlot[] {
  return layout.furniture
    .filter((f) => f.kind === 'DESK')
    .map(({ id, x, y }) => {
      const seat = { x: x + 1, y: y + 1.55 };
      return { id, x, y, wing: 0, facing: 'SOUTH', seat, access: seat, agent_id: people[id] ?? null };
    });
}

/** TC-UI-02: 12 people on 32 × 24 tiles. The desks in `missing` have not been put up yet. */
function grid(now: number, missing: readonly number[]): OfficeData {
  const { layout, places } = tcUi02Floor(12);
  const desks = layout.furniture.filter((f) => f.kind === 'DESK');
  const gone = missing.map((i) => desks[i]);
  const walkable = layout.walkable.slice();
  for (const { x, y } of gone) walkable[y * layout.tiles_w + x] = walkable[y * layout.tiles_w + x + 1] = 1;
  const plan = { ...layout, walkable, furniture: layout.furniture.filter((f) => !gone.includes(f)) };
  const taken = [...places.values()].map((seat) => desks.find((d) => d.x + 1 === seat.x && d.y + 1.55 === seat.y)!.id);
  const { agents, ...office } = atWork((people) => ({ ...plan, desk_slots: named(plan, people) }), taken, now);
  // The case is about twelve people, and there is no board on this floor.
  return { ...office, agents: Object.fromEntries(Object.entries(agents).filter(([, a]) => !a.is_fixed)) };
}

/** The first letters of a text without end. */
function letters(line: (n: number) => string, count: number): string {
  let text = '';
  for (let n = 1; text.length < count; n++) text += line(n);
  return text.slice(0, count);
}
const code = (n: number) => `  const row${n} = rows.filter((row) => row.rank > ${n % 97} && row.owner === 'agent-${n % 8}');\n`;
const thought = (n: number) => `Step ${n}: the drop handler has to roll back on a 409 before the card moves.\n`;

/**
 * What the writers add between two moments, in ms since they began: code, and what they think. Each
 * does both as fast as a model answers, although a model does one after the other. No two of them get
 * their tokens at the same moment.
 */
export function written(writers: readonly string[], from: number, to: number): ServerEvent[] {
  return writers.flatMap((agent_id, i): ServerEvent[] => {
    const [first, last] = [from, to].map((ms) => Math.floor((ms / 1000) * TOKENS_PER_SECOND + i / writers.length) * TOKEN);
    if (first === last) return [];
    const about = { type: 'TokenStreamChunk', agent_id, task_id: TASK } as const;
    return [
      { ...about, stream_type: 'CODE', path: `src/office/part-${i + 1}.ts`, delta_text: letters(code, last).slice(first) },
      { ...about, stream_type: 'THOUGHT', path: null, delta_text: letters(thought, last).slice(first) },
    ];
  });
}

/** Two people on the grid are a tile apart, and never closer than this when they get up or sit down. */
const APART = 0.5;

/**
 * What is wrong with the walks people made in a scene, in words, and the closest two of them came,
 * in tiles. It looks at their trips, so it does not matter how many frames there were to draw them.
 */
export function auditWalks({ office, steps }: StressScene, walks: readonly FloorWalk[]): { wrong: string[]; closest: number } {
  const { layout, people } = floorModel(office, { mode: 'day', perspective: 'iso', selectedId: null, reducedMotion: false });
  const walked = walks.filter((w) => !w.fade);
  const found = audit({ layout, places: new Map(people.map((p) => [p.id, p.at])) }, walked);
  const wrong = [...found.problems];
  if (walked.length < walks.length) wrong.push(`${walks.length - walked.length} people faded over instead of walking`);
  if (found.vertexCollisions) wrong.push(`two people were on one tile ${found.vertexCollisions} times`);
  if (found.edgeSwaps) wrong.push(`two people walked through each other ${found.edgeSwaps} times`);
  if (found.closestOnGrid < 1 - 1e-9) wrong.push(`two people were ${found.closestOnGrid.toFixed(2)} tiles apart on the grid`);
  if (found.closest < APART) wrong.push(`two people were ${found.closest.toFixed(2)} tiles apart`);
  // Nobody stops unless a desk is put up in their way.
  const plans = steps.flatMap((step) => (step.office ? [step.office.layout] : []));
  for (const { id, trip, stoppedAt } of walked) {
    if (stoppedAt === null) continue;
    const ahead = trip.stops.slice(1, -1).filter((_, i) => trip.stops[i + 2].arrive > stoppedAt);
    if (!plans.some((plan) => ahead.some(({ x, y }) => !plan.walkable[Math.floor(y) * plan.tiles_w + Math.floor(x)]))) wrong.push(`${id} stopped although nothing was in the way`);
  }
  return { wrong, closest: found.closest };
}

function scene(title: string, office: OfficeData, steps: readonly StressStep[], watch: number, writers = STREAMS): StressScene {
  const walkers = seated(office).map((p) => p.id);
  return { title, view: 'iso', office, walkers, writers: walkers.slice(0, writers), steps, watch };
}

/** All of them, in an office where it is `now`. */
export function stressScenes(now: number) {
  const floor = atWork(floorLayoutFor, ['A1', 'A2', 'A3', 'A4', 'B1', 'B2', 'B3', 'B4'], now);
  // Three times three desks that are put up while people walk, in rows where they may want to pass.
  const [first, second, third] = [
    [2, 12, 23],
    [16, 30, 37],
    [9, 26, 40],
  ];
  const tcUi02 = grid(now, [...first, ...second, ...third]);
  const warRoom = atWork(floorLayoutFor, ['A1', 'A3', 'B2', 'B4', 'E1', 'E4', 'E5', 'E8', 'E9', 'E12', 'E13', 'E16', 'E17', 'E20', 'E21', 'E24'], now);
  const busy: StressScene = {
    ...scene(
      '8 people streaming and walking',
      floor,
      [
        { at: 0, events: everybody(floor, 3) },
        { at: 5000, events: everybody(floor, 5) },
      ],
      12_000,
    ),
    inspected: 'kai',
  };
  return {
    floor: busy,
    'tc-ui-02': scene(
      '12 people walking at once on 32 × 24 tiles while desks are put up',
      tcUi02,
      [
        { at: 0, events: everybody(tcUi02, 5) },
        { at: 2000, office: grid(now, [...second, ...third]) },
        { at: 4000, office: grid(now, third) },
        { at: 6000, office: grid(now, []) },
      ],
      15_000,
      0,
    ),
    'war-room': scene(
      '16 people in 3 wings walking, 8 of them streaming, and night falls',
      warRoom,
      [
        { at: 0, events: everybody(warRoom, 5) },
        { at: 8000, lighting: 'night' },
      ],
      15_000,
    ),
    plan: { ...busy, title: 'The same 8 people in the plan view', view: 'plan' },
  } as const satisfies Record<string, StressScene>;
}
