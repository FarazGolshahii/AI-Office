// @vitest-environment node
// How the office grows (plan P3.8): what is different between two floor plans, and how a new desk
// comes in.

import { describe, expect, it } from 'vitest';
import { floorLayout, floorLayoutFor, WING_CAPACITY } from './fixtures';
import { diffLayout, ENTRY_MS, entryAt, entryScale, justHired, REFIT_MS } from './growth';
import { random, repoFile } from './testing';

/** An office with somebody at each of the first `count` desks. */
const staffed = (count: number) => floorLayoutFor(Object.fromEntries(floorLayout(count).desk_slots.slice(0, count).map(({ id }) => [id, `at-${id}`])));

// Acceptance of #9: "Unit tests covering layout diff detection (desk added, desk removed, wing
// expanded)."
describe('the change of a floor plan', () => {
  it('is a desk that somebody was hired for', () => {
    expect(diffLayout(floorLayoutFor({ A1: 'nora' }), floorLayoutFor({ A1: 'nora', A3: 'lena' }))).toEqual({ taken: ['A3'], freed: [], resized: false });
  });

  it('is a desk that somebody left', () => {
    expect(diffLayout(floorLayoutFor({ A1: 'nora', A3: 'lena' }), floorLayoutFor({ A1: 'nora' }))).toEqual({ taken: [], freed: ['A3'], resized: false });
  });

  it('is another colleague at the same desk, and the same one at another desk', () => {
    expect(diffLayout(floorLayoutFor({ A1: 'nora' }), floorLayoutFor({ A1: 'ines' }))).toEqual({ taken: ['A1'], freed: [], resized: false });
    expect(diffLayout(floorLayoutFor({ A1: 'nora' }), floorLayoutFor({ B2: 'nora' }))).toEqual({ taken: ['B2'], freed: ['A1'], resized: false });
  });

  it('is nothing when the office sends the same plan again', () => {
    expect(diffLayout(staffed(11), staffed(11))).toEqual({ taken: [], freed: [], resized: false });
  });

  // ADR-0008: eight desks in the base room, then wings of eight.
  it('is a new wing for the 9th, 17th and 25th desk, and none for any other', () => {
    const [grown, shrunk]: number[][] = [[], []];
    for (let n = 1; n <= 4 * WING_CAPACITY; n++) {
      const [before, after] = [staffed(n - 1), staffed(n)];
      const [hire, dismissal] = [diffLayout(before, after), diffLayout(after, before)];
      expect([hire.taken, hire.freed, dismissal.taken, dismissal.freed]).toEqual([[after.desk_slots[n - 1].id], [], [], [after.desk_slots[n - 1].id]]);
      if (hire.resized) grown.push(n);
      if (dismissal.resized) shrunk.push(n);
    }
    expect([grown, shrunk]).toEqual([
      [9, 17, 25],
      [9, 17, 25],
    ]);
  });

  it('is another size when only the number of wings, the width or the depth is another one', () => {
    const plan = floorLayout(8);
    expect([{ wings: 1 }, { tiles_w: 19 }, { tiles_h: 14 }, {}].map((other) => diffLayout(plan, { ...plan, ...other }).resized)).toEqual([true, true, true, false]);
  });

  it('tells exactly how one plan became the other, whatever happened in between', () => {
    const next = random(8);
    const people = (layout: ReturnType<typeof floorLayout>) => new Map(layout.desk_slots.flatMap(({ id, agent_id }) => (agent_id ? [[id, agent_id]] : [])));
    const any = () => {
      const { desk_slots } = floorLayout(8 + Math.floor(next() * 25));
      return floorLayoutFor(Object.fromEntries(desk_slots.filter(() => next() < 0.6).map(({ id }) => [id, `p${Math.floor(next() * 3)}-${id}`])));
    };
    let resized = 0;
    for (let i = 0; i < 400; i++) {
      const [before, after] = [any(), any()];
      const change = diffLayout(before, after);
      const told = people(before);
      for (const id of change.freed) expect(told.delete(id)).toBe(true);
      for (const id of change.taken) {
        expect(told.get(id)).not.toBe(people(after).get(id));
        told.set(id, people(after).get(id)!);
      }
      expect([...told].sort()).toEqual([...people(after)].sort());
      expect(change.resized).toBe(before.tiles_w !== after.tiles_w);
      if (change.resized) resized++;
    }
    expect(resized).toBeGreaterThan(100);
  });
});

describe('a new colleague', () => {
  it('is new for five seconds, by the clock of the office', () => {
    const now = Date.UTC(2026, 0, 5, 9);
    // The last one was hired by a clock that somebody has set back since.
    expect([now, now - 4999, now - 5000, now - 86_400_000, now + 60_000].map((hired) => justHired(hired, now))).toEqual([true, true, false, false, true]);
  });
});

describe('a new desk', () => {
  // "fading & scaling in (~220 ms ease-standard)", "220–360 ms --ease-standard".
  it('takes as long as the motion tokens say, and so does the view', () => {
    const ms = (token: string) => Number(new RegExp(`${token}: (\\d+)ms;`).exec(repoFile('apps/desktop-client/src/design/tokens.css'))?.[1]);
    expect([ENTRY_MS, REFIT_MS]).toEqual([ms('--motion-base'), ms('--motion-slow')]);
  });

  it('comes in fast and settles gently, and never goes back', () => {
    expect([-50, 0, ENTRY_MS, 10_000].map(entryAt)).toEqual([0, 0, 1, 1]);
    const shares = Array.from({ length: ENTRY_MS + 1 }, (_, ms) => entryAt(ms));
    expect(shares.every((share, ms) => ms === 0 || share > shares[ms - 1])).toBe(true);
    // Half of the way in the first quarter of the time: `--ease-standard`.
    expect(entryAt(ENTRY_MS / 4)).toBeGreaterThan(0.5);
  });

  it('grows by a tenth on the way', () => {
    expect([0, 0.5, 1].map(entryScale)).toEqual([0.9, expect.closeTo(0.95, 9), 1]);
  });
});
