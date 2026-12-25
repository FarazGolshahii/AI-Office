// CSS easing curves in JS, for the motion the canvas draws itself. The first two are the motion
// tokens of `design/tokens.css` (plan §1.2), the third is Main's zoom.

/** Maps progress in time (0 … 1) to progress in space (0 … 1). */
export type Easing = (t: number) => number;

/** The CSS `cubic-bezier(x1, y1, x2, y2)`, for control points with x in 0 … 1. */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): Easing {
  const at = (a: number, b: number, s: number) => (((1 - 3 * b + 3 * a) * s + (3 * b - 6 * a)) * s + 3 * a) * s;
  return (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    // x(s) only ever rises, so halving always closes in; 32 halvings are far below a pixel.
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 32; i++) {
      const mid = (lo + hi) / 2;
      if (at(x1, x2, mid) < t) lo = mid;
      else hi = mid;
    }
    return at(y1, y2, (lo + hi) / 2);
  };
}

/**
 * The same curve the other way round: maps progress in space to progress in time. It has to rise
 * all the way.
 */
export const bezierTime = (x1: number, y1: number, x2: number, y2: number): Easing => cubicBezier(y1, x1, y2, x2);

const STANDARD = [0.2, 0, 0, 1] as const;
/** `--ease-standard`: things that arrive or move. */
export const EASE_STANDARD = cubicBezier(...STANDARD);
/** How much of the time is over when they are so far on their way. */
export const STANDARD_TIME = bezierTime(...STANDARD);
/** `--ease-exit`: things that leave. */
export const EASE_EXIT = cubicBezier(0.4, 0, 1, 1);
/** Main's zoom buttons. */
export const EASE_ZOOM = cubicBezier(0.2, 0.7, 0.2, 1);
