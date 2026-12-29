// How the office grows (plan P3.8, ADR-0008): what is different between two floor plans, and how a
// desk comes in that somebody was hired for. Hiring past the last desk opens a wing; the room for it
// is built first, and then the wing, its desks and the view of it change together.

import type { FloorLayout } from '../protocol';
import { EASE_STANDARD } from './easing';

/** How long a new desk takes to come in: `--motion-base`. */
export const ENTRY_MS = 220;
/** How long the view takes to fit a floor of another size: `--motion-slow`. */
export const REFIT_MS = 360;
/** How large a desk is when it begins to come in. */
const ENTRY_SCALE = 0.9;
/**
 * Whoever was hired longer ago than this, in ms, has worked here all the time and the floor did not
 * know: it was out of touch with the office, or showed another one.
 */
export const JUST_HIRED_MS = 5000;

export interface LayoutChange {
  /** Desks of somebody who was not at them before. */
  readonly taken: readonly string[];
  /** Desks that nobody works at any more. */
  readonly freed: readonly string[];
  /** Whether a wing was added or taken down. */
  readonly resized: boolean;
}

/** What is different between two floor plans of an office. */
export function diffLayout(prev: FloorLayout, next: FloorLayout): LayoutChange {
  const [before, after] = [prev, next].map(({ desk_slots }) => new Map(desk_slots.map((slot) => [slot.id, slot.agent_id])));
  return {
    taken: [...after.keys()].filter((id) => after.get(id) && after.get(id) !== before.get(id)),
    freed: [...before.keys()].filter((id) => before.get(id) && !after.get(id)),
    resized: prev.wings !== next.wings || prev.tiles_w !== next.tiles_w || prev.tiles_h !== next.tiles_h,
  };
}

/**
 * Whether somebody who is new on the floor is new in the office. `hired` and `now` are times on its
 * clock.
 */
export function justHired(hired: number, now: number): boolean {
  return now - hired < JUST_HIRED_MS;
}

/** How much of a new desk is there, 0 … 1, so many ms after it began to come in. */
export function entryAt(ms: number): number {
  return EASE_STANDARD(ms / ENTRY_MS);
}

/** How large a desk is when this much of it is there. */
export function entryScale(share: number): number {
  return ENTRY_SCALE + (1 - ENTRY_SCALE) * share;
}
