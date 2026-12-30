// @vitest-environment node
// The reservation table of plan P3.7: who is on which tile when.

import { describe, expect, it } from 'vitest';
import { random } from '../testing';
import { ReservationTable } from './reservations';

describe('ReservationTable', () => {
  it('keeps holds in order of time and lets one start as another ends', () => {
    const t = new ReservationTable();
    t.hold(7, 300, 400, 'kai');
    t.hold(7, 100, 200, 'mia');
    t.hold(7, 200, 300, 'omar');
    expect(t.holds(7).map((h) => [h.owner, h.from, h.to])).toEqual([
      ['mia', 100, 200],
      ['omar', 200, 300],
      ['kai', 300, 400],
    ]);
    expect(t.holds(8)).toEqual([]);
    expect(t.size).toBe(3);
  });

  it('refuses a tile that is taken, wherever the two spans meet', () => {
    const t = new ReservationTable();
    t.hold(7, 100, 200, 'mia');
    for (const [from, to] of [
      [100, 200],
      [50, 101],
      [199, 300],
      [120, 130],
      [0, 1000],
    ])
      expect(() => t.hold(7, from, to, 'kai')).toThrow('tile 7 is already held by mia from 100 to 200');
    expect(t.size).toBe(1);
  });

  it('finds the first gap that is long enough', () => {
    const t = new ReservationTable();
    t.hold(1, 100, 200, 'a');
    t.hold(1, 260, 400, 'b');
    expect(t.firstFree(1, 0, 100)).toBe(0);
    expect(t.firstFree(1, 1, 100)).toBe(400);
    expect(t.firstFree(1, 150, 60)).toBe(200);
    expect(t.firstFree(1, 150, 61)).toBe(400);
    expect(t.firstFree(1, 500, 100)).toBe(500);
    expect(t.firstFree(2, 5, 100)).toBe(5);
  });

  it('gives back what somebody holds after a time, and only theirs', () => {
    const t = new ReservationTable();
    t.hold(1, 0, 280, 'mia');
    t.hold(2, 0, 560, 'mia');
    t.hold(3, 560, 840, 'mia');
    t.hold(3, 840, 900, 'kai');
    t.release('mia', 400);
    expect([t.holds(1), t.holds(2), t.holds(3)].flat().map((h) => [h.owner, h.from, h.to])).toEqual([
      ['mia', 0, 280],
      ['mia', 0, 400],
      ['kai', 840, 900],
    ]);
    t.release('mia');
    expect(t.size).toBe(1);
  });

  it('forgets what is over', () => {
    const t = new ReservationTable();
    t.hold(1, 0, 280, 'mia');
    t.hold(1, 280, 560, 'kai');
    t.prune(280);
    expect(t.holds(1).map((h) => h.owner)).toEqual(['kai']);
    t.clear();
    expect(t.size).toBe(0);
  });

  it('rejects inverted, zero-width and non-finite hold spans without corrupting the table', () => {
    const t = new ReservationTable();
    t.hold(7, 100, 200, 'mia');
    for (const [from, to] of [
      [250, 150],
      [200, 200],
      [100, 100],
      [NaN, 200],
      [100, NaN],
      [NaN, NaN],
      [-Infinity, 100],
      [200, Infinity],
    ]) {
      expect(() => t.hold(7, from, to, 'kai')).toThrow(RangeError);
    }
    expect(t.holds(7)).toEqual([{ from: 100, to: 200, owner: 'mia' }]);
    expect(t.firstFree(7, NaN, 50)).toBe(Infinity);
    expect(t.firstFree(7, 0, -10)).toBe(Infinity);
    t.release('mia', NaN);
    t.prune(NaN);
    expect(t.size).toBe(1);
  });

  it('agrees with a plain calendar, millisecond by millisecond', () => {
    const rnd = random(17);
    const wrong: unknown[] = [];
    for (let round = 0; round < 40; round++) {
      const t = new ReservationTable();
      const calendar: (string | null)[] = Array(300).fill(null);
      for (let i = 0; i < 60; i++) {
        const owner = 'abcd'[Math.floor(rnd() * 4)];
        const from = Math.floor(rnd() * 280);
        const to = from + 1 + Math.floor(rnd() * 19);
        const pick = rnd();
        if (pick < 0.7) {
          const free = calendar.slice(from, to).every((o) => o === null);
          if (free) {
            t.hold(5, from, to, owner);
            calendar.fill(owner, from, to);
          } else {
            expect(() => t.hold(5, from, to, owner)).toThrow('already held');
          }
        } else if (pick < 0.8) {
          t.release(owner, from);
          calendar.forEach((o, k) => o === owner && k >= from && (calendar[k] = null));
        } else {
          const ms = to - from;
          let first = from;
          while (calendar.slice(first, first + ms).some((o) => o !== null)) first++;
          if (t.firstFree(5, from, ms) !== first) wrong.push({ round, from, ms, first });
        }
        const seen: (string | null)[] = Array(300).fill(null);
        for (const h of t.holds(5)) seen.fill(h.owner, h.from, h.to);
        if (seen.some((o, k) => o !== calendar[k])) wrong.push({ round, i });
      }
    }
    expect(wrong).toEqual([]);
  });
});
