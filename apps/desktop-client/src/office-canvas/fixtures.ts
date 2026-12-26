// Offices for tests and for the dev-only floor lab, without the office service: the engine's layout
// generator (crates/office-engine/src/floor.rs) in TypeScript, and the golden project's team in the
// five scenes of `design/Office-Iso.dc.html`. `fixtures.test.ts` holds both against their sources.

import { emptyData, emptySandbox, type OfficeData } from '../data/state';
import type { Agent, AgentState, DeskSlot, FloorLayout, FloorPoint, Furniture, FurnitureKind, Hotspot, Task, TaskStatus, Zone } from '../protocol';
import { JUST_HIRED_MS } from './growth';

export const WING_CAPACITY = 8;
const BASE_W = 18;
const ROOM_H = 13;
export const ROWS = [5.0, 8.6];
export const BASE_COLUMNS = [3.0, 6.0, 9.0, 12.0];
export const WING_START_X = 15.2;
export const WING_WIDTH = 12.0;
export const BOARD_STATION: FloorPoint = { x: 1.35, y: 3.85 };
export const CEO_DESK: FloorPoint = { x: 15.5, y: 2.6 };
/** The windows on the north wall, from x to x. */
export const WINDOWS: readonly (readonly [number, number])[] = [
  [3.2, 5.8],
  [6.6, 9.2],
  [10.0, 12.6],
  [14.4, 17.0],
];

function slot(id: string, x: number, y: number, wing: number): DeskSlot {
  return { id, x, y, wing, facing: 'SOUTH', seat: { x: x + 1.0, y: y + 1.55 }, access: { x: x + 1.0, y: y + 1.55 }, agent_id: null };
}

function slotsFor(staff: number): { slots: DeskSlot[]; wings: number } {
  const slots = ROWS.flatMap((y, r) => BASE_COLUMNS.map((x, c) => slot(`${r === 0 ? 'A' : 'B'}${c + 1}`, x, y, 0)));
  const wings = Math.ceil(Math.max(0, staff - 8) / WING_CAPACITY);
  let e = 1;
  for (let w = 1; w <= wings; w++) {
    for (let i = 0; i < WING_CAPACITY; i++) {
      const x = WING_START_X + Math.floor(i / 2) * 3.0 + (w - 1) * WING_WIDTH;
      slots.push(slot(`E${e++}`, x, ROWS[i % 2], w));
    }
  }
  // The next wing's first two desks are drawn as open ghost desks.
  for (const y of ROWS) slots.push(slot(`E${e++}`, WING_START_X + wings * WING_WIDTH, y, wings + 1));
  return { slots, wings };
}

const item = (id: string, kind: FurnitureKind, x: number, y: number, w: number, h: number, blocks: boolean): Furniture => ({ id, kind, x, y, w, h, blocks });

/** The empty floor for `staff` desks (the Scrum Master has the board station, not a desk). */
export function floorLayout(staff: number): FloorLayout {
  const { slots, wings } = slotsFor(staff);
  const far = Math.max(...slots.map((s) => s.x + 2.0));
  const tiles_w = Math.max(Math.ceil(far + 0.5), BASE_W);
  const tiles_h = ROOM_H;

  const zones: Zone[] = [
    { id: 'base', kind: 'BASE', label: 'Office', x: 0.0, y: 0.0, w: BASE_W, h: ROOM_H },
    { id: 'ceo', kind: 'CEO_OFFICE', label: 'Your desk', x: 13.0, y: 0.0, w: 5.0, h: 3.6 },
    { id: 'board', kind: 'BOARD', label: 'Sprint board', x: 0.0, y: 2.0, w: 1.8, h: 3.6 },
    { id: 'library', kind: 'LIBRARY', label: 'Library', x: 0.0, y: 8.0, w: 2.0, h: 4.4 },
    { id: 'sandbox', kind: 'SANDBOX', label: 'Sandbox', x: 0.0, y: 0.0, w: 2.2, h: 1.4 },
  ];
  for (let w = 1; w <= wings; w++) {
    zones.push({ id: `wing-${w}`, kind: 'WING', label: `Wing ${w}`, x: WING_START_X - 0.6 + (w - 1) * WING_WIDTH, y: 3.8, w: WING_WIDTH, h: 8.4 });
  }

  const furniture: Furniture[] = [
    item('board', 'SPRINT_BOARD', 0.0, 2.0, 0.2, 3.6, false),
    item('rack-1', 'RACK', 0.3, 0.3, 0.8, 0.8, true),
    item('rack-2', 'RACK', 1.2, 0.3, 0.8, 0.8, true),
    item('ceo-desk', 'CEO_DESK', 14.8, 1.0, 2.0, 1.0, true),
    item('glass-front', 'GLASS_WALL', 14.4, 3.5, 3.6, 0.1, true),
    item('glass-side', 'GLASS_WALL', 13.0, 0.0, 0.1, 3.6, true),
    item('shelf-1', 'SHELF', 0.05, 8.1, 0.8, 1.8, true),
    item('shelf-2', 'SHELF', 0.05, 10.25, 0.8, 1.8, true),
    item('table', 'ROUND_TABLE', 2.3, 10.9, 1.4, 1.4, true),
    item('sofa', 'SOFA', 4.6, 11.6, 2.2, 0.9, true),
    item('lamp', 'LAMP', 7.2, 11.8, 0.5, 0.5, true),
    item('plant-1', 'PLANT', 0.3, 6.6, 0.6, 0.6, true),
    item('plant-2', 'PLANT', 17.2, 4.3, 0.6, 0.6, true),
    item('plant-3', 'PLANT', 17.2, 12.2, 0.6, 0.6, true),
    ...WINDOWS.map(([x0, x1], i) => item(`window-${i + 1}`, 'WINDOW', x0, 0.0, x1 - x0, 0.1, false)),
    ...slots.flatMap((s) => [item(`desk-${s.id}`, 'DESK', s.x, s.y, 2.0, 1.0, true), item(`chair-${s.id}`, 'CHAIR', s.x + 0.6, s.y + 1.2, 0.8, 0.7, false)]),
  ];

  const walkable = new Array<number>(tiles_w * tiles_h).fill(1);
  for (const f of furniture.filter((f) => f.blocks)) {
    for (let ty = Math.floor(f.y); ty < Math.min(tiles_h, Math.ceil(f.y + f.h)); ty++) {
      for (let tx = Math.floor(f.x); tx < Math.min(tiles_w, Math.ceil(f.x + f.w)); tx++) {
        // A tile is blocked only when the footprint covers a real part of it.
        const ox = Math.min(f.x + f.w, tx + 1) - Math.max(f.x, tx);
        const oy = Math.min(f.y + f.h, ty + 1) - Math.max(f.y, ty);
        if (ox > 0.15 && oy > 0.15) walkable[ty * tiles_w + tx] = 0;
      }
    }
  }
  // The glass office door stays open.
  walkable[3 * tiles_w + 13] = 1;
  walkable[3 * tiles_w + 14] = 1;

  const hotspots: Hotspot[] = [
    { id: 'your-desk', kind: 'YOUR_DESK', label: 'Your desk', x: 15.5, y: 1.8, route: '/desk' },
    { id: 'sprint-board', kind: 'SPRINT_BOARD', label: 'Sprint board', x: 0.6, y: 3.8, route: '/board' },
    { id: 'library', kind: 'LIBRARY', label: 'Library', x: 0.6, y: 9.6, route: '/library' },
    { id: 'sandbox', kind: 'SANDBOX', label: 'Sandbox', x: 0.9, y: 0.7, route: '/settings#sandbox' },
    ...slots.map((s): Hotspot => ({ id: `hire-${s.id}`, kind: 'HIRE', label: '+ Hire', x: s.seat.x, y: s.seat.y, route: `/office?dialog=hire&step=1&slot=${s.id}` })),
  ];

  return {
    tiles_w,
    tiles_h,
    wing_capacity: WING_CAPACITY,
    wings,
    zones,
    furniture,
    walkable,
    desk_slots: slots,
    hotspots,
    board_station: BOARD_STATION,
    ceo_desk: CEO_DESK,
  };
}

/**
 * A base floor with its furniture where `design/Office-Iso.dc.html` draws it, to lay a picture of
 * the canvas over the drawing.
 */
export function drawnLayout(layout = floorLayout(8)): FloorLayout {
  const moved: Readonly<Record<string, Partial<Furniture>>> = {
    'ceo-desk': { x: 15.1, y: 0.9 },
    'glass-front': { x: 14.9, w: 3.1 },
    table: { x: 1.2, y: 10.05 },
    sofa: { x: 1.5, y: 11.5, w: 0.8, h: 0.64 },
    lamp: { x: 0.45, y: 12.25 },
    'plant-1': { x: 2.45, y: 0.25 },
    'plant-2': { x: 17.15, y: 0.2 },
    'plant-3': { x: 17.15, y: 12.15 },
  };
  const furniture = layout.furniture.map((f) => ({ ...f, ...moved[f.id] }));
  // Left of its door the drawing has one more, narrow pane.
  return { ...layout, furniture: [...furniture, item('glass-door', 'GLASS_WALL', 13.0, 3.5, 0.9, 0.1, true)] };
}

/**
 * The floor with an agent at each of these desks (slot id → agent id), and hire hotspots only on
 * free ones.
 */
export function floorLayoutFor(seated: Readonly<Record<string, string>>): FloorLayout {
  // Room for everyone, including people seated in wing slots beyond the count.
  const taken = Object.keys(seated);
  const highestE = Math.max(0, ...taken.filter((id) => /^E\d+$/.test(id)).map((id) => Number(id.slice(1))));
  const l = floorLayout(Math.max(taken.length, highestE > 2 ? 8 + highestE : 0));
  return {
    ...l,
    desk_slots: l.desk_slots.map((s) => ({ ...s, agent_id: seated[s.id] ?? null })),
    hotspots: l.hotspots.filter((h) => !taken.includes(h.id.replace(/^hire-/, ''))),
  };
}

// ---------------------------------------------------------------- Offices with people in them

export const OFFICE_SCENES = ['kickoff', 'live', 'tap', 'frozen', 'done'] as const;
export type OfficeScene = (typeof OFFICE_SCENES)[number];

/** The golden project's team: id, name, title, role, tint, sprite and desk. */
const TEAM = [
  ['nora', 'Nora', 'Product Analyst', 'PM_ANALYST', '#DDE7FB', 'char_long_01', 'A1'],
  ['omar', 'Omar', 'System Architect', 'ARCHITECT', '#E6E0FA', 'char_short_02', 'A2'],
  ['lena', 'Lena', 'UI/UX Designer', 'UI_DESIGNER', '#FADFEA', 'char_bun_03', 'A3'],
  ['theo', 'Theo', 'Docs Writer', 'TECH_WRITER', '#E9E4D8', 'char_short_07', 'A4'],
  ['kai', 'Kai', 'Frontend Developer', 'FRONTEND_DEV', '#D8EEF1', 'char_short_04', 'B1'],
  ['ravi', 'Ravi', 'Backend Developer', 'BACKEND_DEV', '#E3EAD6', 'char_short_05', 'B2'],
  ['mia', 'Mia', 'QA Tester', 'QA_TESTER', '#F6E4CF', 'char_long_06', 'B3'],
  ['sara', 'Sara', 'Security & Auth Lead', 'SECURITY_AUDITOR', '#F6DADF', 'char_glasses_04', 'B4'],
  ['sam', 'Sam', 'Scrum Master', 'SCRUM_MASTER', '#26304D', 'char_short_00', 'BOARD'],
] as const;
/** Who fills the wings. They do what the team does, in turns. */
const NEWCOMERS = ['Ana', 'Ben', 'Chloe', 'Diego', 'Elif', 'Finn', 'Grace', 'Hugo', 'Ines', 'Jonas', 'Keiko', 'Leo', 'Maya', 'Nils', 'Olga', 'Pablo', 'Quinn', 'Rosa', 'Seb', 'Tara', 'Uma', 'Victor', 'Wendy', 'Yusuf'];

/** So long ago the team was hired: nobody of them is new, and nobody has been idle for minutes. */
const HERE_MS = 2 * JUST_HIRED_MS;

/** In the order of `TEAM`. Null for somebody who is not hired yet. */
const STATES: Readonly<Record<OfficeScene, readonly (AgentState | null)[]>> = {
  kickoff: ['IDLE', 'IDLE', 'IDLE', null, 'IDLE', 'IDLE', 'IDLE', null, 'IDLE'],
  live: ['IDLE', 'THINKING', 'IDLE', 'FROZEN', 'CODING', 'BLOCKED', 'MOVING', 'WAITING_FOR_PEER', 'THINKING'],
  tap: ['IDLE', 'THINKING', 'IDLE', 'FROZEN', 'PAUSED_HITL', 'BLOCKED', 'MOVING', 'WAITING_FOR_PEER', 'THINKING'],
  frozen: TEAM.map(() => 'FROZEN'),
  done: ['IDLE', 'IDLE', 'IDLE', 'FROZEN', 'IDLE', 'IDLE', 'IDLE', 'IDLE', 'IDLE'],
};
const COLUMNS: readonly TaskStatus[] = ['BACKLOG', 'READY', 'EXECUTING', 'IN_REVIEW', 'BLOCKED', 'DONE'];
/** Tasks in each of them. */
const CARDS: Readonly<Record<OfficeScene, readonly number[]>> = {
  kickoff: [0, 0, 0, 0, 0, 0],
  live: [4, 2, 2, 2, 1, 6],
  tap: [4, 2, 2, 2, 1, 6],
  frozen: [1, 1, 2, 0, 0, 13],
  done: [0, 0, 0, 0, 0, 17],
};
/**
 * Whose the first tasks in a column are: what they are at, and what waits for them while the office
 * runs. Sara cannot begin hers before Ravi's stuck one is done.
 */
const CURRENT: Partial<Record<TaskStatus, readonly string[]>> = { EXECUTING: ['kai', 'omar'], BLOCKED: ['ravi'] };
const QUEUED: Partial<Record<TaskStatus, readonly string[]>> = { BACKLOG: ['ravi', 'ravi', 'omar', 'sara'], READY: ['ravi', 'kai'] };

/**
 * The few words over somebody's head, as the engine writes them. `stuck` is the task that holds
 * others up.
 */
function bubbleOf(state: AgentState, reason: Agent['frozen_reason'], role: string, task: string, stuck: string): string | null {
  switch (state) {
    case 'IDLE':
      return null;
    case 'MOVING':
      return `Bug report · ${stuck} → Ravi`;
    case 'BLOCKED':
      return `${stuck} needs you`;
    case 'WAITING_FOR_PEER':
      return `Waiting on ${stuck}`;
    case 'PAUSED_HITL':
      return 'Paused for you';
    case 'FROZEN':
      return reason === 'BENCHED' ? 'Benched' : 'Paused · budget cap';
    default:
      return role === 'SCRUM_MASTER' ? 'Watching the board' : `Working on ${task}`;
  }
}

/**
 * The office of one of the artboard's scenes at `now`, with `desks` desks in use: those of the base
 * room, and more people in the wings beyond them. After them somebody was hired at each of the times
 * in `hires`. In "live" and "tap" Mia sets out to bring Ravi a bug report, and in "live" Kai has a
 * question for Omar.
 */
export function officeScene(scene: OfficeScene, desks = WING_CAPACITY, now = 0, hires: readonly number[] = []): OfficeData {
  const running = scene === 'live' || scene === 'tap';
  const project_id = 'prj_floor';
  const tasks = CARDS[scene].flatMap((count, column) => Array.from({ length: count }, (_, i) => ({ status: COLUMNS[column], i }))).map(({ status, i }, n): Task => {
    const [current, queued] = [CURRENT[status]?.[i], running ? QUEUED[status]?.[i] : undefined];
    return {
      id: `tsk_${n + 1}`,
      project_id,
      seq: n + 1,
      key: `TSK-${n + 1}`,
      kind: 'WORK',
      phase: 'BUILD',
      title: `Task ${n + 1}`,
      description: '',
      assigned_role: 'CUSTOM',
      holder_role: 'CUSTOM',
      assigned_agent_id: current ?? queued ?? null,
      previous_sender_id: null,
      status,
      priority: 2,
      board_rank: `a${n + 1}`,
      rework_count: 0,
      git_branch: null,
      acceptance_criteria: [],
      progress: null,
      spend_cap_usd: null,
      spent_usd: 0,
      depends_on: [],
      created_at: now,
      updated_at: now,
      started_at: null,
      completed_at: null,
    };
  });

  const team = TEAM.map((member, i) => ({ member, state: STATES[scene][i], created_at: now - HERE_MS + i }));
  const wings = NEWCOMERS.slice(0, desks - WING_CAPACITY + hires.length).map((name, i) => {
    const [, , title, role, tint, sprite] = TEAM[i % WING_CAPACITY];
    const hired = hires[i - (desks - WING_CAPACITY)];
    // Nobody in the wings has a walk of their own to be on, and a new colleague has nothing to do
    // yet.
    const state = hired === undefined ? (STATES[scene][i % WING_CAPACITY] ?? 'IDLE') : 'IDLE';
    return {
      member: [name.toLowerCase(), name, title, role, tint, sprite, `E${i + 1}`] as const,
      state: state === 'MOVING' ? 'TESTING' : state,
      created_at: hired ?? now - HERE_MS + TEAM.length + i,
    };
  });
  const stuck = tasks.find((t) => t.status === 'BLOCKED');
  const hers = tasks.find((t) => t.assigned_agent_id === 'sara');
  if (stuck && hers) hers.depends_on = [stuck.id];
  const agents = [...team, ...wings].flatMap(({ member: [id, name, title, role, avatar_tint, avatar_sprite, desk_slot], state, created_at }, i): Agent[] => {
    if (!state) return [];
    const frozen_reason = state !== 'FROZEN' ? null : scene === 'frozen' ? 'BUDGET_CAP' : 'BENCHED';
    const current = tasks.find((t) => (CURRENT[t.status] || t === hers) && t.assigned_agent_id === id);
    return [
      {
        id,
        project_id,
        name,
        title,
        role,
        category_tag: null,
        avatar_sprite,
        avatar_tint,
        desk_slot,
        desk_x: 0,
        desk_y: 0,
        state,
        frozen_reason,
        is_fixed: role === 'SCRUM_MASTER',
        current_task_id: current?.id ?? null,
        current_rev: 1,
        primary_model: 'deepseek/deepseek-v4',
        fallback_model: null,
        allowed_tools: [],
        status_bubble: bubbleOf(state, frozen_reason, role, (current ?? tasks[i % tasks.length])?.key ?? '', stuck?.key ?? ''),
        created_at,
        dismissed_at: null,
      },
    ];
  });
  const layout = floorLayoutFor(Object.fromEntries(agents.filter((a) => !a.is_fixed).map((a) => [a.desk_slot, a.id])));
  const seat = (id: string) => layout.desk_slots.find((s) => s.agent_id === id)!.seat;
  const [mia, ravi] = [seat('mia'), seat('ravi')];
  return {
    ...emptyData(),
    agents: Object.fromEntries(agents.map((a) => [a.id, a])),
    tasks: Object.fromEntries(tasks.map((t) => [t.id, t])),
    layout,
    sandbox: { ...emptySandbox(), runners_busy: running ? 1 : 0 },
    consults:
      scene === 'live'
        ? { cns_1: { id: 'cns_1', project_id, from_agent_id: 'kai', to_agent_id: 'omar', task_id: null, question: 'is task.status an enum?', answer: null, asked_at: now, answered_at: null, cost_usd: 0 } }
        : {},
    // The daemon's own end of it: 280 ms for each of three tiles, there and back, and 400 ms in
    // between.
    walks: running ? [{ agentId: 'mia', toAgentId: 'ravi', from: mia, to: ravi, label: 'Bug report · TSK-11 → Ravi', handoffType: 'QA_REJECT', escalation: false, startedAt: now, until: now + 2080 }] : [],
  };
}
