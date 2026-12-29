// Painter's order (plan P3.4, §1.5): what is nearer to the viewer is painted later. Every object
// has a key, k = x + y of its middle on the floor. An object is behind another when it ends before
// the other begins, along x or along y; for everything on this floor, desks of 2 × 1 tiles, walls
// cut tile by tile and people anywhere between them, the keys give the same order.

/**
 * Sorts by depth, the farthest first. Equal keys stay as they are. True if anything moved.
 *
 * From one frame to the next hardly anybody changes places, so this is an insertion sort: one look
 * at each object, and one step for each pair that has swapped. It creates nothing.
 */
export function depthSort(things: { readonly k: number }[]): boolean {
  let moved = false;
  for (let i = 1; i < things.length; i++) {
    const thing = things[i];
    let at = i;
    for (; at > 0 && things[at - 1].k > thing.k; at--) things[at] = things[at - 1];
    if (at === i) continue;
    things[at] = thing;
    moved = true;
  }
  return moved;
}
