// Wakes the floor for its next frame (plan P3.9). Extracted from `signals.ts` so signal maths and
// scheduling state stay pure and DOM/timer-free.

/** Maximum delay accepted by 32-bit signed `setTimeout` timers in browsers and Node. */
export const MAX_TIMEOUT_MS = 2_147_483_647;

/** Wakes the floor for its next frame. There is a frame to come, or one timer, or in an idle office neither. */
export class SignalTicker {
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly requestFrame: () => void) {}

  /** The next frame is due in `ms`: `<= 0` is as soon as there can be one, non-finite never. Replaces any pending wake. */
  next(ms: number): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!Number.isFinite(ms)) return;
    if (ms <= 0) {
      this.requestFrame();
    } else {
      this.timer = setTimeout(() => {
        this.timer = undefined;
        this.requestFrame();
      }, Math.min(Math.ceil(ms), MAX_TIMEOUT_MS));
    }
  }
}
