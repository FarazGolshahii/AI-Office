// @vitest-environment node
// TC-UI-02: "Trigger simultaneous AgentWalkTriggered handoff animations for 12 agents across a 32x24
// office grid with dynamic obstacle desks. Verify zero path collisions." The 58 FPS half of the case
// is measured in a real browser (scripts/tc-ui-02.mjs).

import { describe, expect, it } from 'vitest';
import { random } from '../testing';
import { audit, office, randomFloor, tcUi02Floor, walkTo, type Findings, type TestFloor, type Walked } from './testing';
import { LATE_MS, WalkController } from './walker';

const FRAME = 16;
/** How many random floors people walk on. OFFICE_FLOORS=7500 takes a few minutes. */
const FLOORS = Number(process.env.OFFICE_FLOORS ?? 100);

/** Somebody's trip, and when they were first seen on it. */
type Seen = Walked & { readonly from: number };

/**
 * Lets people walk and collects every trip that was made, stopped ones as far as they got. `length`
 * gives how many ms a frame takes.
 */
function simulate(c: WalkController, frames: number, eachFrame: (now: number, frame: number) => void, length = () => FRAME): Seen[] {
  const trips = new Map<object, Seen>();
  let now = 0;
  for (let frame = 0; ; frame++, now += length()) {
    if (frame < frames) eachFrame(now, frame);
    const due = c.update(now);
    for (const { walk, trip, phase, since } of c.walkers) trips.set(trip, { id: walk.agentId, trip, stoppedAt: phase === 'stopped' ? now - since : null, from: trips.get(trip)?.from ?? now });
    if (due === Infinity && frame >= frames) break;
    if (frame > frames + 20_000) throw new Error('somebody never came home');
  }
  expect(c.holds).toBe(0);
  return [...trips.values()];
}

const clean = (found: Findings) => {
  expect(found.problems).toEqual([]);
  expect([found.vertexCollisions, found.edgeSwaps]).toEqual([0, 0]);
  // Not only on ticks: two walkers on the grid are a tile apart at every instant.
  expect(found.closestOnGrid).toBeGreaterThan(1 - 1e-9);
};

function controller(floor: TestFloor): WalkController {
  const c = new WalkController();
  c.setFloor(floor.layout, floor.places, 0);
  return c;
}

describe('TC-UI-02', { timeout: 30_000 }, () => {
  it('12 simultaneous walkers on a 32 × 24 grid with desks: no tile shared, no swap', () => {
    const floor = tcUi02Floor(12);
    expect([floor.layout.tiles_w, floor.layout.tiles_h, floor.places.size]).toEqual([32, 24, 12]);
    const c = controller(floor);
    let together = 0;
    const trips = simulate(c, 1, () => {
      for (let i = 0; i < 12; i++) c.add(walkTo(`p${i}`, `p${(i + 5) % 12}`, 0));
    });
    for (const t of [2000, 3000, 4000]) together = Math.max(together, trips.filter(({ trip }) => trip.stops[0].leave <= t && trip.stops[trip.stops.length - 1].arrive >= t).length);
    expect(trips).toHaveLength(12);
    expect(together).toBe(12);
    clean(audit(floor, trips));
  });

  it('the same walks give the same trips every time', () => {
    const run = () => {
      const floor = tcUi02Floor(12);
      const c = controller(floor);
      return simulate(c, 1, () => {
        for (let i = 0; i < 12; i++) c.add(walkTo(`p${i}`, `p${(i + 7) % 12}`, 0));
      });
    };
    expect(run()).toEqual(run());
  });

  it('stays clean while desks appear and disappear on the way', () => {
    const rnd = random(2);
    const floor = tcUi02Floor(12);
    const c = controller(floor);
    const people = [...floor.places.keys()];
    let layout = floor.layout;
    let stopped = 0;
    let least = Infinity;
    simulate(c, 4000, (now, frame) => {
      if (frame % 60 === 0) c.add(walkTo(people[Math.floor(rnd() * 12)], people[Math.floor(rnd() * 12)], now));
      if (frame % 12 === 0) for (const id of people) if (!c.walker(id)) c.add(walkTo(id, people[Math.floor(rnd() * 12)], now));
      if (frame % 90 === 45) {
        // A desk of two tiles moves into the aisles, wherever nobody has their place.
        const [x, y] = [Math.floor(rnd() * 31), 4 + Math.floor(rnd() * 19)];
        const free = [...floor.places.values()].every((p) => Math.abs(p.x - x - 1) > 2 || Math.abs(p.y - y - 0.5) > 1.5);
        if (free) {
          const walkable = floor.layout.walkable.slice();
          walkable[y * 32 + x] = walkable[y * 32 + x + 1] = 0;
          layout = { ...floor.layout, walkable };
          c.setFloor(layout, floor.places, now);
          stopped += [...c.walkers].filter((w) => w.phase === 'stopped').length;
        }
      }
      // What is drawn: whoever walks is on open floor, and nobody touches anybody, not even while
      // they fade away.
      const seen = [...c.walkers].filter((w) => w.away > 0);
      for (const w of seen) if (w.phase !== 'stopped' && w.walked >= 1 && w.walked <= w.trip.stops.length - 2) expect(layout.walkable[Math.floor(w.y) * 32 + Math.floor(w.x)]).toBe(1);
      for (let i = 0; i < seen.length; i++) for (let j = i + 1; j < seen.length; j++) least = Math.min(least, Math.hypot(seen[i].x - seen[j].x, seen[i].y - seen[j].y));
    });
    expect(stopped).toBeGreaterThan(3);
    expect(least).toBeGreaterThan(0.6);
  });

  // Issue #9: "Hiring agents past 8 and 16 seats expands wings cleanly, updates A* walkable grid".
  it('stays clean while offices grow from 7 people into their third wing, and everybody walks', () => {
    const problems = new Set<string>();
    let [least, furthest, stopped, trips] = [Infinity, 0, 0, 0];
    for (let seed = 1; seed <= 8; seed++) {
      const rnd = random(seed);
      const any = (people: readonly string[]) => people[Math.floor(rnd() * people.length)];
      let floor = office(7);
      const c = controller(floor);
      trips += simulate(c, 3600, (now, frame) => {
        const people = [...floor.places.keys()];
        if (frame % 12 === 0) for (const id of people) if (!c.walker(id)) c.add(walkTo(id, any(people), now));
        if (frame % 60 === 37) {
          const { layout } = floor;
          const places = new Map(floor.places);
          const free = layout.desk_slots.findIndex(({ id }) => !places.has(id));
          if (people.length > 8 && rnd() < 0.3) {
            // Somebody leaves the office. The next one who is hired sits there.
            places.delete(any(people.slice(1).filter((id) => id !== 'sam')));
            c.setFloor((floor = { layout: { ...layout }, places }).layout, places, now);
          } else {
            const { id, seat } = layout.desk_slots[free];
            const grown = office(Math.max(free + 1, layout.desk_slots.length - 2)).layout;
            c.setFloor((floor = { layout: grown, places: places.set(id, seat) }).layout, places, now);
            // Whoever is just walking there is home before the new colleague gets up for the first
            // time.
            stopped += [...c.walkers].filter((w) => w.phase === 'stopped').length;
            c.add(walkTo('sam', id, now));
          }
        }
        const seen = [...c.walkers].filter((w) => w.away > 0);
        for (const w of seen) {
          furthest = Math.max(furthest, w.x);
          if (w.phase === 'stopped' || w.walked < 1 || w.walked > w.trip.stops.length - 2) continue;
          if (!floor.layout.walkable[Math.floor(w.y) * floor.layout.tiles_w + Math.floor(w.x)]) problems.add(`${w.walk.agentId} walks where nobody can at ${now}`);
          for (const [other, at] of floor.places) if (other !== w.walk.agentId && Math.abs(at.x - w.x) < 0.85 && Math.abs(at.y - w.y) < 0.85) problems.add(`${w.walk.agentId} walks over the place of ${other} at ${now}`);
        }
        for (let i = 0; i < seen.length; i++) for (let j = i + 1; j < seen.length; j++) least = Math.min(least, Math.hypot(seen[i].x - seen[j].x, seen[i].y - seen[j].y));
      }).length;
    }
    expect([...problems]).toEqual([]);
    expect(least).toBeGreaterThan(0.6);
    // Busy offices: people get as far as the third wing, and some are on what is somebody's place
    // all at once.
    expect(furthest).toBeGreaterThan(42);
    expect(stopped).toBeGreaterThan(20);
    expect(trips).toBeGreaterThan(500);
  });

  // The window is hidden, or shows another screen: no frame, and nobody planned anything.
  it('stays clean when one looks away now and then, and finds people in the middle of their walks', () => {
    let [least, joined, seen] = [Infinity, 0, 0];
    for (let seed = 1; seed <= 12; seed++) {
      const rnd = random(seed);
      const floor = office(24);
      const people = [...floor.places.keys()];
      const any = () => people[Math.floor(rnd() * people.length)];
      const c = controller(floor);
      const met = new Set<object>();
      let hidden = 0;
      for (let now = 0; now < 60_000; now += FRAME) {
        if (rnd() < 0.03) c.add(walkTo(any(), any(), now));
        if (now >= hidden && rnd() < 0.003) hidden = now + 1000 + rnd() * 6000;
        if (now < hidden) continue;
        c.update(now);
        const away = [...c.walkers].filter((w) => w.away > 0);
        for (const w of away) {
          if (!met.has(w.trip) && w.walked > 1) joined++;
          met.add(w.trip);
        }
        for (let i = 0; i < away.length; i++) for (let j = i + 1; j < away.length; j++) least = Math.min(least, Math.hypot(away[i].x - away[j].x, away[i].y - away[j].y));
      }
      seen += met.size;
    }
    expect(least).toBeGreaterThan(0.6);
    expect(seen).toBeGreaterThan(600);
    expect(joined).toBeGreaterThan(150);
  });

  // Four trips at most are planned in a frame. On a very slow computer the last of many who leave
  // together set out in the past, and nobody may have been in their way then either: the check in the
  // browser looks at whole trips.
  it.each([0.2, 0.5, 1, 2, 3, 4, 6])('stays clean at %f frames a second, with everybody on the way at once', (fps) => {
    let late = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const rnd = random(seed);
      for (const floor of [tcUi02Floor(24), office(8), office(24)]) {
        const people = [...floor.places.keys()];
        const c = controller(floor);
        const waves = [0, 5000];
        const trips = simulate(
          c,
          12 * fps,
          (now) => {
            if (!(waves[0] <= now)) return;
            const further = waves.shift() ? 5 : 3;
            people.forEach((id, i) => c.add(walkTo(id, people[(i + further) % people.length], now)));
          },
          () => Math.round((700 + 600 * rnd()) / fps),
        );
        late += trips.filter(({ trip, from }) => from - trip.stops[0].arrive > LATE_MS).length;
        const found = audit(floor, trips);
        clean(found);
        expect(found.closest).toBeGreaterThan(0.6);
      }
    }
    expect(late).toBeGreaterThan(0);
  });

  // The scene that the browser plays, as slowly as it is played without a graphics card, and slower.
  it.each([1, 4])('stays clean at %i frames a second while desks are put up around them', (fps) => {
    const { layout, places } = tcUi02Floor(12);
    const people = [...places].sort(([, a], [, b]) => a.y - b.y || a.x - b.x).map(([id]) => id);
    const without = (desks: readonly number[]) => {
      const gone = desks.map((i) => layout.furniture[i]);
      const walkable = layout.walkable.slice();
      for (const { x, y } of gone) walkable[y * layout.tiles_w + x] = walkable[y * layout.tiles_w + x + 1] = 1;
      return { layout: { ...layout, walkable, furniture: layout.furniture.filter((d) => !gone.includes(d)) }, places };
    };
    let stopped = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const rnd = random(seed);
      const missing = [2, 12, 23, 16, 30, 37, 9, 26, 40];
      const before = without(missing);
      const c = controller(before);
      const trips = simulate(
        c,
        12 * fps,
        (now, frame) => {
          if (!frame) people.forEach((id, i) => c.add(walkTo(id, people[(i + 5) % people.length], now)));
          // Three more every two seconds.
          while (missing.length && now >= 8000 - (2000 * missing.length) / 3) {
            missing.splice(0, 3);
            c.setFloor(without(missing).layout, places, now);
          }
        },
        () => Math.round((700 + 600 * rnd()) / fps),
      );
      expect(trips).toHaveLength(people.length);
      stopped += trips.filter((w) => w.stoppedAt !== null).length;
      const found = audit(before, trips);
      clean(found);
      expect(found.closest).toBeGreaterThan(0.6);
    }
    expect(stopped).toBeGreaterThan(20);
  });

  it.each([8, 16, 24])('an office of %i walks back and forth for a minute, escalations included', (staff) => {
    const rnd = random(staff);
    const floor = office(staff);
    const c = controller(floor);
    const people = [...floor.places.keys()];
    const trips = simulate(c, 60_000 / FRAME, (now, frame) => {
      if (frame % 20) return;
      const id = people[Math.floor(rnd() * people.length)];
      const to = people[Math.floor(rnd() * people.length)];
      if (id !== to) c.add(walkTo(id, to, now, rnd() < 0.15 ? { toAgentId: null, escalation: true } : {}));
    });
    expect(trips.length).toBeGreaterThan(40);
    const found = audit(floor, trips);
    clean(found);
    // Getting up and sitting down included, nobody ever touches.
    expect(found.closest).toBeGreaterThan(0.75);
  });

  it(`${FLOORS} random floors with up to 14 people, everybody walking at once`, { timeout: 30_000 + 100 * FLOORS }, () => {
    let trips = 0;
    let closest = Infinity;
    for (let seed = 1; seed <= FLOORS; seed++) {
      const rnd = random(seed);
      const floor = randomFloor(rnd);
      const people = [...floor.places.keys()];
      if (people.length < 2) continue;
      const c = controller(floor);
      const walked = simulate(c, 200, (now, frame) => {
        if (frame % 100 === 0) for (const id of people) c.add(walkTo(id, people[Math.floor(rnd() * people.length)], now));
      }).filter(({ trip }) => trip.stops.length > 3 || trip.stops[1].arrive - trip.stops[0].leave !== 80);
      if (!walked.length) continue;
      const found = audit(floor, walked);
      clean(found);
      trips += walked.length;
      closest = Math.min(closest, found.closest);
    }
    expect(trips).toBeGreaterThan(13 * FLOORS);
    expect(closest).toBeGreaterThan(0.6);
  });
});
