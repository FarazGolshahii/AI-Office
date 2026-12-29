// @vitest-environment node
// Walks from the event to the last step home (plan P3.7), on a clock the tests move.

import { describe, expect, it } from 'vitest';
import { WALK_MS_PER_TILE } from '../../data/state';
import type { FloorPoint } from '../../protocol';
import { floorLayout } from '../fixtures';
import { repoFile } from '../testing';
import { audit, drawn, office, walkTo, type TestFloor, type Walked } from './testing';
import { BURST_MS, LATE_MS, packetColour, packetTone, PAUSE_MS, STALE_MS, STOP_FADE_MS, VISIT_FADE_MS, WalkController, type Walker, type WalkPhase } from './walker';

const FRAME = 16;

function controller(floor: TestFloor, stepMs?: number): WalkController {
  const c = new WalkController(stepMs);
  c.setFloor(floor.layout, floor.places, 0);
  return c;
}

/** Runs frame by frame until nobody walks any more; gives every frame to `see`. */
function run(c: WalkController, from: number, see: (now: number, due: number) => void = () => {}, frame = FRAME): number {
  for (let now = from; ; now += frame) {
    if (now > from + 600_000) throw new Error('somebody never came home');
    const due = c.update(now);
    see(now, due);
    if (due === Infinity) return now;
  }
}

/** The walker, who has to be on the floor. */
function walkerOf(c: WalkController, id: string): Walker {
  const w = c.walker(id);
  if (!w) throw new Error(`${id} is not walking`);
  return w;
}

const line = () => drawn(['a....b', '......']);

describe('WalkController', () => {
  it('is as fast as the design tokens say, and so is the time the office reckons with', () => {
    const token = (name: string) => Number(new RegExp(`--${name}: (\\d+)`).exec(repoFile('apps/desktop-client/src/design/tokens.css'))?.[1]);
    expect([WALK_MS_PER_TILE, VISIT_FADE_MS, STOP_FADE_MS]).toEqual(['walk-ms-per-tile', 'motion-instant', 'motion-fast'].map(token));
  });

  it('walks out, bursts for 400 ms, pauses and walks home, one tile every 280 ms', () => {
    const c = controller(line());
    c.add(walkTo('a', 'b', 0));
    const phases: [WalkPhase, number][] = [];
    const end = run(
      c,
      0,
      (now) => {
        const w = c.walker('a');
        if (w && phases[phases.length - 1]?.[0] !== w.phase) phases.push([w.phase, now]);
      },
      1,
    );
    // Four tiles out and four back.
    expect(phases).toEqual([
      ['waiting', 0],
      ['out', 1],
      ['burst', 1120],
      ['pause', 1120 + BURST_MS],
      ['home', 1121 + BURST_MS + PAUSE_MS],
    ]);
    expect(end).toBe(2 * 1120 + BURST_MS + PAUSE_MS);
    expect([c.walker('a'), c.holds]).toEqual([undefined, 0]);
  });

  it('moves evenly, and stands still beside the colleague', () => {
    const c = controller(line());
    c.add(walkTo('a', 'b', 0));
    c.update(0);
    const at = (now: number): FloorPoint & { away: number } => {
      c.update(now);
      const { x, y, away } = walkerOf(c, 'a');
      return { x, y, away };
    };
    expect(at(140)).toEqual({ x: 1, y: 0.5, away: 1 });
    expect(at(280)).toEqual({ x: 1.5, y: 0.5, away: 1 });
    expect(at(700)).toEqual({ x: 3, y: 0.5, away: 1 });
    expect(at(1120)).toEqual({ x: 4.5, y: 0.5, away: 1 });
    expect(walkerOf(c, 'a')).toMatchObject({ phase: 'burst', since: 0, walked: 4 });
    expect(at(1900)).toEqual({ x: 4.5, y: 0.5, away: 1 });
    expect(at(2060)).toEqual({ x: 4, y: 0.5, away: 1 });
  });

  it('takes the speed it is given', () => {
    const c = controller(line(), 100);
    c.add(walkTo('a', 'b', 0));
    expect(run(c, 0, undefined, 1)).toBe(800 + BURST_MS + PAUSE_MS);
  });

  it('jumps to where everybody is after the computer slept', () => {
    const c = controller(line());
    c.add(walkTo('a', 'b', 0));
    c.update(0);
    expect(c.update(1300)).toBe(1300);
    expect(walkerOf(c, 'a')).toMatchObject({ phase: 'burst', x: 4.5 });
    expect(c.update(8 * 3600_000)).toBe(Infinity);
    expect(c.holds).toBe(0);
  });

  // Plan P3.9: the canvas sleeps while everybody who is away stands still.
  it('says until when everybody looks just as they do now', () => {
    const c = controller(line());
    c.add(walkTo('a', 'b', 0));
    const due = (now: number) => [now, c.update(now)];
    // On the way and during the burst something moves all the time, in the pause nothing does.
    expect([0, 500, 1120, 1519, 1520, 1700, 1920, 2000, 3040].map(due)).toEqual([
      [0, 0],
      [500, 500],
      [1120, 1120],
      [1519, 1519],
      [1520, 1920],
      [1700, 1920],
      [1920, 1920],
      [2000, 2000],
      [3040, Infinity],
    ]);
  });

  it.each<[string, TestFloor, WalkPhase[]]>([
    ['a crowded office, where people let each other pass', office(16), ['pause', 'out', 'home']],
    ['a corridor, where one waits at their desk until the other is gone', drawn(['a....b', '###d##']), ['pause', 'waiting']],
  ])('keeps that promise in %s', (_, floor, rests) => {
    const c = controller(floor);
    const ids = [...floor.places.keys()].filter((id) => id !== 'b');
    ids.forEach((id, i) => c.add(walkTo(id, floor.places.has('b') ? 'b' : ids[(i + 5) % ids.length])));
    /** What there is to see of somebody. */
    const looks = ({ x, y, away, walked, phase, since }: Walker) => [x, y, away, walked, phase === 'burst' ? since : -1].join();
    let promised = new Map<string, { due: number; looks: string }>();
    const broken: string[] = [];
    /** Who had how many ms of rest, by phase. */
    const rested = new Map<WalkPhase, number>();
    run(
      c,
      0,
      (now, due) => {
        const before = promised;
        promised = new Map();
        // The first of them counts, unless somebody else has yet to set out.
        const all = [...c.walkers];
        if (due !== Math.min(...all.map((w) => w.due)) && all.length === ids.length) broken.push(`all at ${now}`);
        for (const w of all) {
          const { agentId } = w.walk;
          const was = before.get(agentId);
          if (was && now < was.due) {
            rested.set(w.phase, (rested.get(w.phase) ?? 0) + 1);
            if (looks(w) !== was.looks) broken.push(`${agentId} at ${now}, ${w.phase}`);
          }
          promised.set(agentId, { due: w.due, looks: looks(w) });
        }
      },
      1,
    );
    expect(broken).toEqual([]);
    expect([...rested.keys()].sort()).toEqual([...rests].sort());
    // Its first ms has just been promised. In a crowd it may last longer, until the way home is free.
    expect(rested.get('pause')).toBeGreaterThanOrEqual(ids.length * (PAUSE_MS - 1));
  });

  it('makes several walks of one person one after the other, and lets others go meanwhile', () => {
    const c = controller(office(8));
    c.add(walkTo('A1', 'A2'));
    c.add(walkTo('A1', 'B1'));
    c.add(walkTo('B4', 'A4'));
    const seen = new Set<string>();
    run(c, 0, () => {
      const now = [...c.walkers].map((w) => `${w.walk.agentId}→${w.walk.toAgentId}`);
      expect(new Set(now.map((s) => s.split('→')[0])).size).toBe(now.length);
      now.forEach((s) => seen.add(s));
      if (now.includes('A1→A2')) seen.add(now.includes('B4→A4') ? 'together' : '');
    });
    expect([...seen].filter(Boolean).sort()).toEqual(['A1→A2', 'A1→B1', 'B4→A4', 'together']);
  });

  it('plans one trip per frame', () => {
    const c = controller(office(8));
    for (const id of ['A1', 'A2', 'A3', 'A4']) c.add(walkTo(id, 'B1'));
    for (let frame = 1; frame <= 4; frame++) {
      // The next one wants the next frame.
      expect(c.update(frame)).toBe(frame);
      expect([...c.walkers]).toHaveLength(frame);
    }
  });

  describe('when many leave together', () => {
    /** How many of 24 who are asked at once have set out by each frame, if `length` gives how many ms each took. */
    const outAfter = (length: (frame: number) => number) => {
      const floor = office(24);
      const people = floor.layout.desk_slots.slice(0, 24).map((desk) => desk.id);
      const c = controller(floor);
      // All of them go far: nobody is home before the last one sets out.
      people.forEach((id, i) => c.add(walkTo(id, people[(i + 12) % people.length])));
      const trips = new Set<object>();
      let now = 0;
      return people.map((_, i) => {
        if (i) now += length(i);
        c.update(now);
        for (const { trip } of c.walkers) trips.add(trip);
        return trips.size;
      });
    };

    it('plans several in a frame where frames keep taking long, but no more than four', () => {
      expect(outAfter(() => FRAME)).toEqual(Array.from({ length: 24 }, (_, i) => i + 1));
      // As quickly with 30 and with 15 frames a second, once that is known.
      expect(outAfter(() => 1000 / 30).slice(0, 6)).toEqual([1, 2, 4, 6, 8, 10]);
      expect(outAfter(() => 1000 / 15).slice(0, 6)).toEqual([1, 2, 6, 10, 14, 18]);
      // Without a graphics card there are fewer than that.
      for (const length of [200, 1000]) expect(outAfter(() => length).slice(0, 9)).toEqual([1, 2, 6, 10, 14, 18, 22, 24, 24]);
    });

    it('plans no more than one because a single frame was late', () => {
      for (const late of [30, 90, 400]) {
        expect(outAfter((frame) => (frame % 3 === 2 ? late : FRAME)), `every third frame takes ${late} ms`).toEqual(Array.from({ length: 24 }, (_, i) => i + 1));
      }
      // Of two that come late one after the other the shorter one counts.
      expect(outAfter((frame) => [FRAME, 90, 33, FRAME][frame - 1] ?? FRAME).slice(0, 6)).toEqual([1, 2, 3, 5, 6, 7]);
    });
  });

  it('starts with one again when nobody had to wait', () => {
    const c = controller(office(8));
    c.add(walkTo('A1', 'B1'));
    c.update(0);
    // The floor drew nothing for a while, and then three want to set out.
    for (const id of ['A2', 'A3', 'A4']) c.add(walkTo(id, 'B2', 500));
    c.update(500);
    expect([...c.walkers].map((w) => w.walk.agentId)).toEqual(['A1', 'A2']);
    c.update(500 + FRAME);
    expect([...c.walkers].map((w) => w.walk.agentId)).toEqual(['A1', 'A2', 'A3']);
  });

  it('plans the next one in the next frame, also while everybody who is away stands still', () => {
    const c = controller(line());
    c.add(walkTo('a', 'b', 0));
    for (const now of [0, 1600]) c.update(now);
    expect(walkerOf(c, 'a')).toMatchObject({ phase: 'pause', due: 1920 });
    // The first of these leads nowhere, and the second one waits for its turn.
    c.add(walkTo('b', 'b', 1600));
    c.add(walkTo('b', 'a', 1600));
    expect(c.update(1616)).toBe(1616);
    expect(c.walker('b')).toBeUndefined();
    c.update(1632);
    expect(walkerOf(c, 'b').phase).toBe('waiting');
  });

  it('forgets where people were once nobody can set out at that time any more', () => {
    const floor = office(8);
    const people = [...floor.places.keys()];
    const c = controller(floor);
    // The next errands of whoever is on their way begin when they are back.
    for (const further of [1, 2, 3]) people.forEach((id, i) => c.add(walkTo(id, people[(i + further) % people.length])));
    const begun = new Set<object>();
    run(c, 0, () => {
      const trips = [...c.walkers].map(({ trip }) => trip);
      if (trips.every((trip) => begun.has(trip))) return;
      for (const trip of trips) begun.add(trip);
      // One hold for every stop of those who are away.
      expect(c.holds).toBeLessThanOrEqual(trips.reduce((n, { stops }) => n + stops.length - 2, 0));
    });
    expect(begun.size).toBeGreaterThan(20);
  });

  it('drops a walk that is old news or goes nowhere', () => {
    const c = controller(line());
    c.add(walkTo('a', 'b', 0));
    expect(c.update(STALE_MS + 1)).toBe(Infinity);
    c.add(walkTo('a', 'a', STALE_MS));
    c.add(walkTo('a', null, STALE_MS, { to: { x: 0.5, y: 0.5 } }));
    run(c, STALE_MS, () => expect([...c.walkers]).toEqual([]));
    // The colleague is not known, but the place is.
    c.add(walkTo('a', null, STALE_MS, { to: { x: 5.5, y: 0.5 } }));
    c.update(STALE_MS);
    expect(walkerOf(c, 'a').trip.goal).toBe(4);
  });

  it('drops all old news at once, however much came in while the window was hidden', () => {
    const c = controller(office(8));
    for (let i = 0; i < 500; i++) c.add(walkTo('A1', 'B1', i));
    c.add(walkTo('B4', 'A4', 3_600_000));
    c.update(3_600_000);
    expect(walkerOf(c, 'B4').phase).toBe('waiting');
    run(c, 3_600_000, () => expect(c.walker('A1')).toBeUndefined());
  });

  it('does not even keep old news until the window is seen again', () => {
    const c = controller(office(8));
    for (let i = 0; i < 500; i++) c.add(walkTo('A1', 'B1', i));
    c.add(walkTo('B4', 'A4', 3_600_000));
    // By a clock that was set back it would be news again.
    c.update(0);
    expect([...c.walkers].map((w) => w.walk.agentId)).toEqual(['B4']);
  });

  it('keeps the walks of people the floor does not know yet, and asks for no frame for them', () => {
    const base = office(8);
    const c = controller(base);
    // Their wing is still being built.
    c.add(walkTo('A1', 'E1', 0));
    c.add(walkTo('E2', 'A2', 0));
    c.add(walkTo('nobody', 'A2', 0));
    c.add(walkTo('A2', 'nobody', 0));
    expect(c.update(0)).toBe(Infinity);
    c.add(walkTo('A3', 'A4', 0));
    expect(c.update(16)).toBe(16);
    const grown = office(10);
    c.setFloor(grown.layout, grown.places, 400);
    for (const now of [400, 416, 432]) c.update(now);
    expect([...c.walkers].map((w) => w.walk.agentId)).toEqual(['A3', 'A1', 'E2']);
    // They have not come by the time it is old news.
    run(c, 448);
    const all = new Map([...grown.places, ['nobody', grown.layout.desk_slots[10].seat] as const]);
    c.setFloor(grown.layout, all, STALE_MS + 1);
    expect(c.update(STALE_MS + 1)).toBe(Infinity);
  });
});

// ADR-0031: "The office's clock decides what is seen. … Skipping frames, sleeping and waking
// therefore change nothing."
describe('a walk that is heard of late', () => {
  const errands = [walkTo('A1', 'A2', 0), walkTo('B4', 'A4', 0), walkTo('A1', 'B1', 0), walkTo('A1', 'B3', 900)];
  /** Everybody who is on their way at `now`, however many frames it takes to plan their trips. */
  const seen = (c: WalkController, now: number) => {
    for (let frame = 0; frame <= errands.length; frame++) c.update(now);
    return [...c.walkers].map(({ walk, x, y, away, walked, phase, since, trip }) => ({ to: walk.toAgentId, x, y, away, walked, phase, since, trip }));
  };

  it('goes on where the walker would be by now, also with the next one of the same person', () => {
    const watched = controller(office(8));
    for (const walk of errands) watched.add(walk);
    // Both of them can set out in the first ms.
    watched.update(0);
    let [compared, second, third] = [0, 0, 0];
    const end = run(
      watched,
      0,
      (now) => {
        const began = Math.max(...[...watched.walkers].map((w) => w.trip.stops[0].arrive));
        if (now - began <= LATE_MS || now % 97) return;
        const opened = controller(office(8));
        for (const walk of errands) opened.add(walk);
        const there = seen(opened, now);
        expect(there, `at ${now}`).toEqual(seen(watched, now));
        compared++;
        if (there.some((w) => w.to === 'B1' && w.away)) second++;
        if (there.some((w) => w.to === 'B3' && w.away)) third++;
      },
      1,
    );
    expect(compared).toBeGreaterThan(50);
    expect(Math.min(second, third)).toBeGreaterThan(20);
    // And there is nothing to be seen of it once everybody is home, not for a single frame.
    const opened = controller(office(8));
    for (const walk of errands) opened.add(walk);
    for (const due of [end, end, end, Infinity]) expect([opened.update(end), [...opened.walkers], opened.holds]).toEqual([due, [], 0]);
  });

  it('keeps clear of those who were on their way then, although they are home by now', () => {
    const { layout, places } = office(8);
    // Sara is not on the floor yet when somebody has something for her.
    const [sara, ...others] = places.keys();
    const before = new Map(others.map((id) => [id, places.get(id)!]));
    let met = 0;
    for (const first of others) {
      for (const second of others.filter((id) => id !== first)) {
        const c = controller({ layout, places: before });
        c.add(walkTo(first, second));
        c.add(walkTo(second, sara));
        c.update(0);
        const { trip } = walkerOf(c, first);
        const now = trip.stops[trip.stops.length - 1].arrive;
        expect(now).toBeGreaterThan(LATE_MS);
        expect([c.update(now), c.walker(first)]).toEqual([Infinity, undefined]);
        c.setFloor(layout, places, now);
        c.update(now);
        // Some would be home by now as well.
        const late = c.walker(second);
        if (!late) continue;
        const { closestOnGrid } = audit({ layout, places }, [{ id: first, trip }, { id: second, trip: late.trip }]);
        expect(closestOnGrid, `${first} and ${second}`).toBeGreaterThan(1 - 1e-9);
        met++;
      }
    }
    expect(met).toBeGreaterThan(20);
  });

  it('begins at their place when the news only took a moment', () => {
    const c = controller(line());
    c.add(walkTo('a', 'b', 0));
    c.update(LATE_MS);
    expect(walkerOf(c, 'a')).toMatchObject({ phase: 'waiting', x: 0.5, away: 0 });
    expect(walkerOf(c, 'a').trip.stops[0].arrive).toBe(LATE_MS);
  });

  it('begins at their place as well when the walk before it ended just now', () => {
    const at = (d: FloorPoint) => {
      const floor = drawn(['a....b', '#.#.##']);
      return { ...floor, places: floor.places.set('d', d) };
    };
    const c = controller(at({ x: 3.5, y: 1.5 }));
    c.add(walkTo('a', 'b', 0));
    for (const to of ['a', 'b', 'a']) c.add(walkTo('d', to, 0));
    // `d` can only get up onto the way that `a` takes, and waits until `a` is back.
    for (const now of [0, 16, LATE_MS + 50]) c.update(now);
    expect(walkerOf(c, 'd').phase).toBe('waiting');
    const moved = at({ x: 1.5, y: 1.5 });
    c.setFloor(moved.layout, moved.places, LATE_MS + 50);
    c.update(LATE_MS + 50);
    expect(walkerOf(c, 'd').trip.stops[0].arrive).toBe(LATE_MS + 50);
    // The next time they are on their way when they get another desk, and fade.
    c.update(4000);
    expect(walkerOf(c, 'd').away).toBe(1);
    const back = at({ x: 3.5, y: 1.5 });
    c.setFloor(back.layout, back.places, 4000);
    c.update(4000 + STOP_FADE_MS);
    expect(walkerOf(c, 'd').trip.stops[0].arrive).toBe(4000 + STOP_FADE_MS);
  });
});

describe('escalations', () => {
  it('walk through the glass door and stop beside the CEO’s chair', () => {
    const floor = office(8);
    const c = controller(floor);
    c.add(walkTo('B2', null, 0, { escalation: true, to: floor.layout.ceo_desk }));
    c.update(0);
    const { trip } = walkerOf(c, 'B2');
    const goal = trip.stops[trip.goal];
    const { x, y } = floor.layout.ceo_desk;
    expect(Math.hypot(goal.x - x, goal.y - y)).toBeGreaterThan(0.9);
    expect(Math.hypot(goal.x - x, goal.y - y)).toBeLessThan(1.5);
    expect(goal.y).toBeLessThan(3.5);
    expect(trip.stops.some((s) => s.x === 13.5 && s.y === 3.5)).toBe(true);
  });

  it('wait for each other or walk around the CEO’s desk, but never through the CEO', () => {
    const floor = office(8);
    const c = controller(floor);
    for (const id of ['A1', 'A2', 'B2', 'B4']) c.add(walkTo(id, null, 0, { escalation: true }));
    const trips = new Map<string, Walked>();
    run(c, 0, () => {
      for (const w of c.walkers) trips.set(w.walk.agentId, { id: w.walk.agentId, trip: w.trip });
    });
    expect(trips.size).toBe(4);
    expect(audit(floor, [...trips.values()])).toMatchObject({ problems: [], vertexCollisions: 0, edgeSwaps: 0 });
  });

  it('are carried in violet, bug reports in red and everything else in blue', () => {
    const colour = (handoffType: string | null, escalation = false) => packetColour({ handoffType, escalation });
    // Every type the role templates use, and the engine's own word for a bug report.
    const engine = repoFile('crates/office-engine/src/routing.rs');
    const bugReports: string[] = /((?:"\w+" \| )*"\w+") => "Bug report"/.exec(engine)?.[1].match(/\w+/g) ?? [];
    expect(bugReports).toHaveLength(2);
    const roles = ['ARCHITECT', 'BACKEND_DEV', 'DEVOPS', 'FRONTEND_DEV', 'PERF_OPTIMIZER', 'PM_ANALYST', 'QA_TESTER', 'SECURITY_AUDITOR', 'TECH_WRITER', 'UI_DESIGNER'];
    const types = new Set(roles.flatMap((r) => [...repoFile(`crates/office-engine/templates/roles/${r}.json`).matchAll(/"handoff_type": *"(\w+)"/g)].map((m) => m[1])));
    expect(types.size).toBeGreaterThan(5);
    for (const type of [...types, ...bugReports]) expect(colour(type), type).toBe(bugReports.includes(type) ? '#E5484D' : '#2F55D4');
    expect(colour(null)).toBe('#2F55D4');
    expect(colour('CODE_SUBMIT', true)).toBe('#7445D6');
    const tokens = repoFile('apps/desktop-client/src/design/tokens.css').toUpperCase();
    expect(tokens).toContain('--DECISION: #7445D6');
    expect(tokens).toContain('--ACTION: #2F55D4');
  });

  it('are called by the names of these colours, which there is an ink of by day and at night', () => {
    const tones = [packetTone({ handoffType: 'CODE_SUBMIT', escalation: true }), packetTone({ handoffType: 'QA_REJECT', escalation: false }), packetTone({ handoffType: null, escalation: false })];
    expect(tones).toEqual(['decision', 'error', 'action']);
    const tokens = repoFile('apps/desktop-client/src/design/tokens.css');
    for (const tone of tones) expect(tokens.split(`--${tone}-ink: #`), tone).toHaveLength(3);
  });
});

describe('stopping', () => {
  const started = (now: number) => {
    const floor = drawn(['a....b', '......', '......']);
    const c = controller(floor);
    c.add(walkTo('a', 'b', 0));
    c.update(0);
    c.update(now);
    return { c, floor };
  };

  it('fades home in 140 ms where the walker stands, and gives the tiles ahead back at once', () => {
    const { c } = started(700);
    const before = walkerOf(c, 'a');
    const [x, holds] = [before.x, c.holds];
    c.interrupt('a', 700);
    expect(c.holds).toBeLessThan(holds);
    expect(walkerOf(c, 'a')).toMatchObject({ phase: 'stopped', x, away: 1 });
    c.update(700 + STOP_FADE_MS / 2);
    expect(walkerOf(c, 'a')).toMatchObject({ x, away: 0.5, due: 700 + STOP_FADE_MS / 2 });
    expect(c.update(700 + STOP_FADE_MS)).toBe(Infinity);
    expect([c.walker('a'), c.holds]).toEqual([undefined, 0]);
  });

  it('keeps the tile under the walker theirs until they have faded away', () => {
    // `d` can only get up onto the tile that `a` is stepping onto at 700.
    const c = controller(drawn(['a....b', '###d##']));
    c.add(walkTo('a', 'b', 0));
    c.update(0);
    c.interrupt('a', 700);
    c.add(walkTo('d', 'b', 700));
    c.update(710);
    expect(walkerOf(c, 'd').trip.stops[0].leave).toBe(700 + STOP_FADE_MS);
  });

  it('drops the walks that wait, and somebody who has not left their desk just stays', () => {
    const { c } = started(0);
    c.add(walkTo('a', 'b', 0));
    c.interrupt('a', 0);
    expect(c.update(0)).toBe(Infinity);
    expect(c.holds).toBe(0);
  });

  it('leaves somebody who is home by now at home, although no frame showed it yet', () => {
    // The office was in the background: the last frame saw them at 700, the walk was over at 3040.
    const { c } = started(700);
    c.interrupt('a', 5000);
    expect([c.walker('a'), c.holds]).toEqual([undefined, 0]);
  });

  it('keeps the fade steady when the clock is set back', () => {
    const { c } = started(700);
    c.interrupt('a', 700);
    c.update(650);
    expect(walkerOf(c, 'a')).toMatchObject({ phase: 'stopped', since: 0, away: 1 });
    expect(c.update(700 + STOP_FADE_MS)).toBe(Infinity);
  });

  it('sends everybody home on a fresh snapshot', () => {
    const c = controller(office(8));
    for (const id of ['A1', 'A2', 'B3']) c.add(walkTo(id, 'B1', 0));
    for (let now = 0; now < 900; now += FRAME) c.update(now);
    c.add(walkTo('B4', 'A1', 900));
    c.reset(900);
    expect([...c.walkers].map((w) => w.phase)).toEqual(['stopped', 'stopped', 'stopped']);
    expect(c.update(900 + STOP_FADE_MS)).toBe(Infinity);
    expect(c.holds).toBe(0);
  });

  it('sends everybody home when the clock was set back, also whoever was fading home by the old one', () => {
    const HOUR = 3_600_000;
    const c = controller(office(8));
    for (const [id, to] of [['A1', 'B2'], ['B3', 'A2']]) c.add(walkTo(id, to, HOUR));
    for (let now = HOUR; now < HOUR + 600; now += FRAME) c.update(now);
    c.interrupt('A1', HOUR + 600);
    c.update(HOUR + 670);
    c.reset(50);
    expect(c.update(50 + STOP_FADE_MS)).toBe(Infinity);
    expect(c.holds).toBe(0);
  });

  it('stops whoever left the office or moved to another desk, and nobody else', () => {
    const floor = office(8);
    const c = controller(floor);
    for (const id of ['A1', 'A3', 'B3']) c.add(walkTo(id, 'B1', 0));
    for (let now = 0; now < 900; now += FRAME) c.update(now);
    const places = new Map(floor.places);
    places.delete('A1');
    places.set('A3', { x: 16.2, y: 6.55 });
    c.setFloor(floor.layout, places, 900);
    expect([...c.walkers].map((w) => [w.walk.agentId, w.phase === 'stopped'])).toEqual([
      ['A1', true],
      ['A3', true],
      ['B3', false],
    ]);
  });

  it('stops whoever has a new desk or a new colleague in the way', () => {
    const { c, floor } = started(300);
    const rest = floor.places;
    // Somebody sits down where the walk leads, and somebody else where it does not.
    c.setFloor(floor.layout, new Map(rest).set('d', { x: 3.5, y: 2.5 }), 300);
    expect(walkerOf(c, 'a').phase).toBe('out');
    c.setFloor(floor.layout, new Map(rest).set('c', { x: 3.5, y: 0.5 }), 310);
    expect(walkerOf(c, 'a').phase).toBe('stopped');
    // A desk on the tile under the walker counts as well; one behind them does not.
    const under = started(700);
    const blocked = (x: number) => ({ ...under.floor.layout, walkable: under.floor.layout.walkable.map((v, i) => (i === x ? 0 : v)) });
    expect(walkerOf(under.c, 'a').x).toBe(3);
    under.c.setFloor(blocked(2), under.floor.places, 700);
    expect(walkerOf(under.c, 'a').phase).toBe('stopped');
  });

  it('lets walks go on when a wing is added, and new ones go into it', () => {
    const base = office(8);
    const c = controller(base);
    for (const id of ['A1', 'A4', 'B2']) c.add(walkTo(id, 'B3', 0));
    for (let now = 0; now < 900; now += FRAME) c.update(now);
    const before = [...c.walkers].map((w) => [w.walk.agentId, w.x, w.y, w.trip]);
    const grown = office(14);
    c.setFloor(grown.layout, grown.places, 900);
    c.update(900);
    expect(before).toHaveLength(3);
    expect([...c.walkers].map((w) => w.phase)).not.toContain('stopped');
    expect([...c.walkers].map((w) => w.trip)).toEqual(before.map((b) => b[3]));
    c.add(walkTo('B1', 'E6', 900));
    c.update(916);
    const { trip } = walkerOf(c, 'B1');
    expect(trip.stops[trip.goal].x).toBeGreaterThan(18);
  });

  it('starts afresh on a floor with another depth, where the tiles have other numbers', () => {
    const { c } = started(700);
    const other = drawn(['a....b', '......', '......', '......']);
    c.setFloor(other.layout, other.places, 700);
    expect([walkerOf(c, 'a').phase, c.holds]).toEqual(['stopped', 0]);
    run(c, 700 + STOP_FADE_MS);
    c.add(walkTo('a', 'b', 2000));
    c.update(2000);
    expect(walkerOf(c, 'a').trip.goal).toBe(4);
  });
});

describe('reduced motion', () => {
  it('fades over to the colleague and back instead of walking', () => {
    const c = controller(drawn(['a....b', '......']));
    c.setReducedMotion(true, 0);
    c.add(walkTo('a', 'b', 0));
    c.update(0);
    expect(c.holds).toBe(1);
    const spots = new Set<string>();
    const away: number[] = [];
    const dues: number[] = [];
    const end = run(
      c,
      0,
      () => {
        const w = c.walker('a');
        if (!w) return;
        spots.add(`${w.x},${w.y}`);
        away.push(w.away);
        dues.push(w.due);
      },
      1,
    );
    // One place for the whole visit: nobody slides across the floor.
    expect(spots.size).toBe(1);
    expect(dues.filter((due, now) => due > now)).toEqual(Array(BURST_MS + PAUSE_MS).fill(VISIT_FADE_MS + BURST_MS + PAUSE_MS));
    expect(away[VISIT_FADE_MS / 2]).toBeCloseTo(0.5, 9);
    expect(away.filter((a) => a === 1)).toHaveLength(BURST_MS + PAUSE_MS + 1);
    expect(end).toBe(2 * VISIT_FADE_MS + BURST_MS + PAUSE_MS);
    expect(c.holds).toBe(0);
  });

  it('lets a visitor who is fading home already finish that', () => {
    const c = controller(drawn(['a....b', '......']));
    c.setReducedMotion(true, 0);
    c.add(walkTo('a', 'b', 0));
    c.update(0);
    const back = VISIT_FADE_MS + BURST_MS + PAUSE_MS;
    c.update(back + 20);
    c.interrupt('a', back + 20);
    expect(walkerOf(c, 'a')).toMatchObject({ phase: 'home', away: 0.75 });
    // Gone when the tile is free for the next visitor, not 140 ms after the stop.
    expect(c.update(back + VISIT_FADE_MS)).toBe(Infinity);
    // On the way there it is a stop like any other.
    c.add(walkTo('a', 'b', 2000));
    c.update(2000);
    c.update(2040);
    c.interrupt('a', 2040);
    expect(walkerOf(c, 'a')).toMatchObject({ phase: 'stopped', away: 0.5 });
  });

  it('sends whoever is walking home when it is turned on, and later walks fade', () => {
    const c = controller(drawn(['a....b', '......']));
    c.add(walkTo('a', 'b', 0));
    c.add(walkTo('a', 'b', 0));
    c.update(0);
    c.update(700);
    c.setReducedMotion(true, 700);
    c.setReducedMotion(true, 701);
    expect(walkerOf(c, 'a').phase).toBe('stopped');
    c.update(700 + STOP_FADE_MS);
    expect(walkerOf(c, 'a').trip.stops).toHaveLength(3);
  });

  it('is also how somebody visits who cannot get up', () => {
    const c = controller(drawn(['a#..b', '##...']));
    c.add(walkTo('a', 'b', 0));
    c.update(0);
    c.update(40);
    expect(walkerOf(c, 'a')).toMatchObject({ phase: 'out', x: 3.5, y: 0.5, away: 0.5 });
  });
});

describe('an office without a floor', () => {
  it('keeps walks until it knows the floor, and asks for no frame until then', () => {
    const c = new WalkController();
    c.add(walkTo('sam', 'A1', 0));
    expect(c.update(0)).toBe(Infinity);
    const layout = floorLayout(8);
    c.setFloor(layout, new Map([['sam', layout.board_station], ['A1', layout.desk_slots[0].seat]]), 10);
    c.update(16);
    expect(walkerOf(c, 'sam').phase).toBe('waiting');
  });
});
