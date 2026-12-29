// Who needs the next frame most (TC-UI-01). The page has 16 ms for all it does in a frame, and now
// and then one part of it takes nearly all of that. It claims the frame, and whatever can wait
// without anybody noticing leaves that frame to it.

/** Whether the claimed frame is still to come, and when the last one began. */
let coming = false;
let claimed = -Infinity;

/** The page was changed so much that showing it takes most of the next frame. */
export function claimFrame(): void {
  if (coming) return;
  coming = true;
  requestAnimationFrame((now) => {
    coming = false;
    claimed = now;
  });
}

/**
 * Whether the frame that began at `now` is claimed. To be asked while it is worked on: before the
 * claim's own turn in it or after that.
 */
export function frameClaimed(now: number): boolean {
  // Everybody is told the same time for the same frame, but some add it up in parts.
  return coming || Math.abs(now - claimed) < 0.5;
}
