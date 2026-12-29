// Holds the floor at 60 frames a second on faster screens (plan P3.1). PixiJS's own `maxFPS = 60`
// compares whole milliseconds and drops frames on a 60 Hz screen as well: 58 a second, measured.

const PERIOD = 1000 / 60;
/** Neither screens nor timestamps are exact: a frame this many ms early is on time. */
const EARLY = 2;

export class FrameGate {
  private due = 0;

  /** Whether it is time for the frame that begins at `now`, in ms. */
  open(now: number): boolean {
    return this.due - now <= EARLY;
  }

  /** That frame is drawn. Until then the gate stays open. */
  pass(now: number): void {
    const early = this.due - now;
    // A little late: the next frame keeps to the beat. Early or very late: the beat starts from here.
    this.due = early <= 0 && early > -PERIOD ? this.due + PERIOD : now + PERIOD;
  }
}
