// @vitest-environment node
// Desks and chairs of plan P3.4 against `design/Office-Iso.dc.html`: every state by day and by night,
// shape by shape and in the same order of painting.

import type { Container } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { VISIBLE_STATES, type VisibleState } from '../../design/status';
import { floorLayout } from '../fixtures';
import type { DeskModel } from '../floorModel';
import type { FloorMode } from '../palette';
import { project } from '../projection';
import { artboardParts, ROOM_THINGS, type ArtboardParts } from '../testing';
import { deskPictures, PAPERS_MAX, Workplace } from './desks';
import { difference, moved, NONE, paintedBy, printsOf, shapesOf, shownBy, type Shape } from './testing';

const MODES: readonly FloorMode[] = ['day', 'night'];
/** The desks in the order the artboard's script draws them, a desk and then its chair. */
const DRAWN = ['nora', 'omar', 'lena', 'theo', 'kai', 'ravi', 'mia', 'sara'];
const SLOTS = floorLayout(8).desk_slots;

const deskOf = (slot: number, state: VisibleState | null, papers = 0): DeskModel => ({ ...SLOTS[slot], state, papers });
const drawnDesk = ({ objs }: ArtboardParts, slot: number) => paintedBy(objs[ROOM_THINGS + 2 * slot].sh);

describe.each(MODES)('a workplace by %s', (mode) => {
  const pictures = deskPictures(mode);
  const shapes = shapesOf(pictures);
  const prints = printsOf(pictures);
  const live = artboardParts('live', mode);
  const place = (desk: DeskModel) => {
    const workplace = new Workplace(prints);
    workplace.show(desk);
    return workplace;
  };

  // Acceptance of #7: "All 5 visible states (…) render accurately in both Day and Night",
  // "Paper stacks match agent queue depth; mug displays when idle; paused desks dim to 0.72".
  it.each(VISIBLE_STATES)('is the artboard’s while somebody there is %s', (state) => {
    const slots = DRAWN.flatMap((id, i) => (live.st[id] === state ? [i] : []));
    expect(slots.length).toBeGreaterThan(0);
    for (const slot of slots) {
      const { desk, chair } = place(deskOf(slot, state, live.queue[DRAWN[slot]]));
      const [theirDesk, theirChair] = [live.objs[ROOM_THINGS + 2 * slot], live.objs[ROOM_THINGS + 2 * slot + 1]];
      expect(difference(shownBy(desk.node, shapes), drawnDesk(live, slot))).toEqual(NONE);
      expect([desk.k, chair.k]).toEqual([expect.closeTo(theirDesk.k, 9), expect.closeTo(theirChair.k, 9)]);
    }
  });

  it('has an empty chair, drawn around whoever is to sit in it', () => {
    // Mia is away.
    const { chair, seat } = place(deskOf(6, 'working'));
    expect(difference(shownBy(chair.node, shapes), paintedBy(live.objs[ROOM_THINGS + 13].sh))).toEqual(NONE);
    expect(chair.node.children.indexOf(seat)).toBe(1);
    expect(shownBy(chair.node.children[0], shapes)).toHaveLength(5);
  });

  it('is a dashed outline without a chair while nobody works there', () => {
    const kickoff = artboardParts('kickoff', mode);
    // Theo's desk, and the two of the wing to come.
    for (const [slot, theirs] of [
      [3, ROOM_THINGS + 6],
      [8, kickoff.objs.length - 2],
      [9, kickoff.objs.length - 1],
    ]) {
      const { desk, chair } = place(deskOf(slot, null));
      expect(difference(shownBy(desk.node, shapes), paintedBy(kickoff.objs[theirs].sh))).toEqual(NONE);
      expect(desk.k).toBeCloseTo(kickoff.objs[theirs].k, 9);
      expect(shownBy(chair.node, shapes)).toEqual([]);
    }
  });

  it(`piles up papers, ${PAPERS_MAX} at most`, () => {
    const sheets = (papers: number) => shownBy(place(deskOf(0, 'working', papers)).desk.node, shapes).length - shownBy(place(deskOf(0, 'working')).desk.node, shapes).length;
    // Three faces each.
    expect([1, 2, 3, PAPERS_MAX, PAPERS_MAX + 1, 20].map(sheets)).toEqual([3, 6, 9, 3 * PAPERS_MAX, 3 * PAPERS_MAX, 3 * PAPERS_MAX]);
    // The artboard draws up to three.
    expect(live.queue.ravi).toBe(3);
    expect(prints.pieces(`papers-${PAPERS_MAX + 1}`)).toEqual([]);
  });

  // Acceptance of #9: "animates desk + avatar entry cleanly".
  it('comes in over the outline of the open desk, from where it stands', () => {
    const [taken, open] = [place(deskOf(3, 'idle', 2)), place(deskOf(3, null))];
    const { x, y, seat } = SLOTS[3];
    /** As much of these shapes, grown from a point of the floor. */
    const grown = (shapes: Shape[], [px, py]: readonly [number, number], size: number, share: number) =>
      shapes.map((s) => ({ ...moved(s, px * (1 - size), py * (1 - size), size), opacity: s.opacity * share }));
    const [desk, chair, outline] = [taken.desk, taken.chair, open.desk].map(({ node }) => shownBy(node, shapes));
    /** Something nobody can see would still be sent to the graphics card. */
    const unseen = (node: Container): boolean => node.visible && (node.alpha === 0 || node.children.some(unseen));
    for (const share of [0, 0.25, 0.5, 1]) {
      taken.enter(share);
      expect([taken.desk, taken.chair].some(({ node }) => unseen(node))).toBe(false);
      const size = 0.9 + share / 10;
      const [there, gone] = [share > 0, share < 1];
      expect(difference(shownBy(taken.desk.node, shapes), [...(gone ? grown(outline, [0, 0], 1, 1 - share) : []), ...(there ? grown(desk, project(x + 1, y + 0.5), size, share) : [])])).toEqual(NONE);
      expect(difference(shownBy(taken.chair.node, shapes), there ? grown(chair, project(seat.x, seat.y), size, share) : [])).toEqual(NONE);
    }
  });

  it('looks the same whatever was there before', () => {
    const looks = [null, ...VISIBLE_STATES].flatMap((state) => [0, 2].map((papers) => deskOf(0, state, state ? papers : 0)));
    const fresh = looks.map((desk) => place(desk));
    const wrong: string[] = [];
    const used = new Workplace(prints);
    for (const from of looks) {
      looks.forEach((to, i) => {
        used.show(from);
        // It may have been on its way in.
        if (from.state) used.enter(0.4);
        used.show(to);
        for (const part of ['desk', 'chair'] as const) {
          const { extra, missing, swapped } = difference(shownBy(used[part].node, shapes), shownBy(fresh[i][part].node, shapes));
          if (extra.length + missing.length + swapped.length) wrong.push(`${part}: ${from.state} ${from.papers} → ${to.state} ${to.papers}`);
        }
      });
    }
    expect(wrong).toEqual([]);
  });
});
