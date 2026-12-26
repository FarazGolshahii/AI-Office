// The two ways to look at the office (plan P3.11): Office-Iso's room, and the Floor artboard's plan.
// They show the same tiles. Who is where, who walks and who is selected is the same in both, so that
// everything but the picture goes on when one takes the place of the other.

import type { OfficeData } from '../data/state';
import type { Agent } from '../protocol';
import type { Box, Size } from './boxes';
import type { DeskModel, FloorPerspective, PersonModel } from './floorModel';
import { deskTarget, personTarget, type Targets } from './hitTest';
import {
  chipFoot,
  CHIPS_TOUCH_BELOW,
  headOf,
  hireAt,
  levelOf,
  nameAt,
  nameBoxes,
  nameText,
  spotAt,
  type Errand,
  type NameLevel,
  type NameText,
  type Spot,
} from './overlayModel';
import type { Walker } from './pathfinding/walker';
import { PLAN, planBounds, planDeskTarget, planHireAt, planLineEnd, planPersonTarget, planSpotAt, planText, presence, tokenAt, tokenBoxes, WORDS_FROM } from './planView';
import { floorBounds, ISOMETRIC, type Bounds, type Projection, type Pt } from './projection';

/** Where everything is in the picture, in world px, and what names say. */
export interface Perspective extends Targets {
  readonly projection: Projection;
  /** All that is drawn of an office with so many tiles. */
  bounds(tilesW: number, tilesH: number): Bounds;
  /** The part of somebody that a question goes to or comes from, wherever they are. */
  headOf(person: Pick<PersonModel, 'at' | 'desk'>, walker: Walker | undefined): Pt;
  /** Where the name of whoever has their head there belongs. */
  nameAt(head: Pt): Pt;
  /** How much of it there is to see while somebody fades from one place to another. */
  presence(walker: Walker | undefined): number;
  /**
   * What nothing else may hide of whoever has their head there: that, and their name, if its text is
   * so large. A CSS px is `px` world px.
   */
  nameBoxes(person: Pick<PersonModel, 'desk'>, head: Pt, px: number, size: Size, level: NameLevel): Box[];
  nameText(d: OfficeData, a: Agent, selected: boolean, errand: Errand): NameText;
  /** How far down the bubble of a question between two heads belongs. */
  levelOf(from: Pt, to: Pt): number;
  /** Where chips belong. */
  hireAt(desk: Pick<DeskModel, 'x' | 'y'>): Pt;
  spotAt(spot: Pick<Spot, 'kind' | 'x' | 'y'>): Pt;
  /** Where the line of whoever waits for a place ends, if a CSS px of its chip is `px` world px. */
  lineEnd(spot: Pick<Spot, 'kind' | 'x' | 'y'>, px: number): Pt;
  /** On a floor smaller than this, in CSS px per world px, chips have to make do with less room. */
  readonly tightBelow: number;
}

export const PERSPECTIVES: Readonly<Record<FloorPerspective, Perspective>> = {
  iso: {
    projection: ISOMETRIC,
    bounds: floorBounds,
    personTarget,
    deskTarget,
    headOf,
    nameAt,
    // The canvas shows them fade.
    presence: () => 1,
    nameBoxes,
    nameText,
    levelOf,
    hireAt,
    spotAt,
    lineEnd: chipFoot,
    tightBelow: CHIPS_TOUCH_BELOW,
  },
  plan: {
    projection: PLAN,
    bounds: planBounds,
    personTarget: planPersonTarget,
    deskTarget: planDeskTarget,
    headOf: tokenAt,
    // Seen from above somebody is their name's own token.
    nameAt: (head) => head,
    presence,
    nameBoxes: tokenBoxes,
    nameText: (_, a, _selected, errand) => planText(a, errand),
    // Rows are far apart: halfway between the two, the bubble is on their line.
    levelOf: (from, to) => (from[1] + to[1]) / 2,
    hireAt: planHireAt,
    spotAt: planSpotAt,
    lineEnd: planLineEnd,
    tightBelow: WORDS_FROM,
  },
};
