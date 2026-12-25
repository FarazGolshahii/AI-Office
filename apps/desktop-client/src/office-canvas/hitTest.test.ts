// @vitest-environment node
// Clicking the floor (plan P3.2): desks, open desks and people, on the engine's own layouts.

import { describe, expect, it } from 'vitest';
import { floorLayoutFor, officeScene } from './fixtures';
import { floorModel } from './floorModel';
import { deskTarget, DESK_TOP, hitTest, personTarget, targetsOf, whereabouts, type HitTarget } from './hitTest';
import type { Walker } from './pathfinding/walker';
import { floorBounds, project, type Pt } from './projection';
import { random } from './testing';

/** An office with every second desk taken; agents are named after their desk. */
function office(wings: number): { targets: HitTarget[]; layout: ReturnType<typeof floorLayoutFor> } {
  const ids = ['A1', 'A3', 'B1', 'B3', ...Array.from({ length: wings * 4 }, (_, i) => `E${i * 2 + 1}`)];
  if (wings) ids.push(`E${wings * 8}`);
  const layout = floorLayoutFor(Object.fromEntries(ids.map((id) => [id, `agent-${id}`])));
  const targets = layout.desk_slots.flatMap((s) =>
    s.agent_id ? [deskTarget('agent', s.agent_id, s.x, s.y), personTarget(s.agent_id, s.seat.x, s.seat.y, 'seated')] : [deskTarget('open-desk', s.id, s.x, s.y)],
  );
  return { targets, layout };
}

/** Whether a world point lies on the flat desk top of a slot. */
const onTop = (s: { x: number; y: number }, u: number, v: number): Pt => project(s.x + 2 * u, s.y + v, DESK_TOP);

describe('hitTest', () => {
  it.each([0, 1, 2, 3])('finds every desk and every open desk with %i wings', (wings) => {
    const { targets, layout } = office(wings);
    expect(layout.wings).toBe(wings);
    for (const s of layout.desk_slots) {
      // The back corner of the desk top: nobody sits in front of it.
      expect(hitTest(targets, ...onTop(s, 0.9, 0.1))).toMatchObject(s.agent_id ? { kind: 'agent', id: s.agent_id } : { kind: 'open-desk', id: s.id });
      // The front panel, down to the floor.
      expect(hitTest(targets, ...project(s.x + 0.2, s.y + 1, 4))?.id).toBe(s.agent_id ?? s.id);
      // A person's head and chest.
      if (s.agent_id) for (const up of [74, 40]) expect(hitTest(targets, project(s.seat.x, s.seat.y)[0], project(s.seat.x, s.seat.y, up)[1])?.id).toBe(s.agent_id);
    }
  });

  it('rejects clicks beside the desks, on the aisles, the walls and outside the office', () => {
    const { targets, layout } = office(1);
    // Bare floor that nothing standing in front of it covers on screen.
    const aisles: Pt[] = [project(1.5, 7.5), project(9.9, 7.2), project(8.5, 12.4), project(1.2, 5.6), project(5.3, 3)];
    for (const p of aisles) expect(hitTest(targets, ...p)).toBeNull();
    const b = floorBounds(layout.tiles_w, layout.tiles_h);
    const outside: Pt[] = [[b.x, b.y], [b.x + b.w, b.y + b.h], [b.x - 50, 400], project(8, 0, 100), [-1e6, 1e6]];
    for (const p of outside) expect(hitTest(targets, ...p)).toBeNull();
    expect(hitTest([], 510, 400)).toBeNull();
  });

  it('hits a monitor above the desk top, but only where there is one', () => {
    const [x, y] = project(6 + 1, 5 + 0.235, 60);
    expect(hitTest([deskTarget('agent', 'omar', 6, 5)], x, y)?.id).toBe('omar');
    expect(hitTest([deskTarget('open-desk', 'A2', 6, 5)], x, y)).toBeNull();
  });

  it('gives the click to whoever is drawn in front, in any order of targets', () => {
    // Mia walks the aisle in front of desk A2: her head covers the front of its desk.
    const walker = personTarget('mia', 7, 7.4, 'standing');
    const targets = [walker, deskTarget('agent', 'omar', 6, 5), personTarget('omar', 7, 6.55, 'seated')];
    const [x, y] = project(7, 7.4, 60);
    expect(hitTest(targets, x, y)?.id).toBe('mia');
    expect(hitTest([...targets].reverse(), x, y)?.id).toBe('mia');
    // Behind the desk she is covered by it.
    const behind = [personTarget('mia', 7, 4.4, 'standing'), deskTarget('agent', 'omar', 6, 5)];
    expect(hitTest(behind, ...project(7, 4.4, 4))?.id).toBe('omar');
    expect(hitTest(behind, ...project(7, 4.4, 95))?.id).toBe('mia');
  });

  it('finds people where they are, and their desk or an open one where it stands', () => {
    const model = floorModel(officeScene('live'), { mode: 'day', perspective: 'iso', selectedId: null, reducedMotion: false });
    const { at } = model.people.find((p) => p.id === 'mia')!;
    const away = { x: 4.5, y: 7.6 };
    const hitAt = (walker: Partial<Walker> | null, point: Pt) => {
      const targets = targetsOf(model, (id) => (id === 'mia' && walker ? (walker as Walker) : undefined), { personTarget, deskTarget });
      expect(targets).toHaveLength(model.desks.length + model.people.length);
      const hit = hitTest(targets, ...point);
      return hit && `${hit.kind} ${hit.id}`;
    };
    // Heads: hers in her chair, and hers on the way.
    const [seated, walking] = [project(at.x, at.y, 74), project(away.x, away.y, 95)];
    expect([hitAt(null, seated), hitAt(null, walking)]).toEqual(['agent mia', null]);
    expect(hitAt({ ...away, away: 1 }, walking)).toBe('agent mia');
    expect(hitAt({ ...away, away: 1 }, project(away.x, away.y, 20))).toBe('agent mia');
    // Nobody sits in her chair now, but the desk is still hers.
    const chair = project(at.x, at.y, 12);
    expect([hitAt(null, chair), hitAt({ ...away, away: 1 }, chair)]).toEqual(['agent mia', null]);
    expect(hitAt({ ...away, away: 1 }, project(9.2, 9.6, 10))).toBe('agent mia');
    // Sam has no desk, and E1 has nobody.
    expect(hitAt(null, project(1.35, 3.85, 60))).toBe('agent sam');
    expect(hitAt(null, project(16.2, 5.5, DESK_TOP))).toBe('open-desk E1');
  });

  it('takes people who fade for where the larger half of them is', () => {
    const [mia, sam] = [{ at: { x: 10, y: 10.15 }, desk: 'B3' }, { at: { x: 1.35, y: 3.85 }, desk: null }];
    const walker = (away: number) => ({ x: 4.5, y: 7.6, away }) as Walker;
    expect(whereabouts(mia, undefined)).toEqual({ x: 10, y: 10.15, pose: 'seated' });
    expect(whereabouts(mia, walker(0.49))).toEqual({ x: 10, y: 10.15, pose: 'seated' });
    expect(whereabouts(mia, walker(0.5))).toEqual({ x: 4.5, y: 7.6, pose: 'standing' });
    expect(whereabouts(sam, undefined)).toEqual({ x: 1.35, y: 3.85, pose: 'standing' });
  });

  it('answers the same as the painter: the last outline drawn over a point', () => {
    const { targets } = office(3);
    const painted = [...targets].sort((a, b) => a.k - b.k);
    const rnd = random(21);
    const wrong: number[][] = [];
    let hits = 0;
    for (let i = 0; i < 20_000; i++) {
      const [x, y] = project(rnd() * 54, rnd() * 13, rnd() * 80);
      const last = painted.filter((t) => hitTest([t], x, y)).pop();
      if (hitTest(targets, x, y)?.id !== last?.id) wrong.push([x, y]);
      if (last) hits++;
    }
    expect(wrong).toEqual([]);
    expect(hits).toBeGreaterThan(3000);
  });
});
