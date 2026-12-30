// Holds the floor at 60 frames a second on faster screens (plan P3.1). PixiJS's own `maxFPS = 60`
// compares whole milliseconds and drops frames on a 60 Hz screen as well: 58 a second, measured.

const PERIOD = 1000 / 60;
/** Neither screens nor timestamps are exact: a frame this many ms early is on time. */
const EARLY = 2;

export class FrameGate {
  private due = -Infinity;
  private last = -Infinity;

  /** Whether to draw the frame that begins at `now`, in ms. */
  pass(now: number): boolean {
    if (!Number.isFinite(now)) return false;
    if (now < this.last) this.due = -Infinity;
    const early = this.due - now;
    if (early > EARLY) return false;
    this.last = now;
    // Preserve the 60 Hz phase across slightly-early and slightly-late frames so faster screens
    // stay <= 60.00 FPS; re-anchor on first frame, backwards jumps, or stalls >= one period.
    this.due = early > -PERIOD ? this.due + PERIOD : now + PERIOD;
    return true;
  }
}
