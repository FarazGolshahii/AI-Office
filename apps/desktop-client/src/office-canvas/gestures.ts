// Mouse, wheel and fingers on the floor (plan P3.2). What somebody takes hold of stays under their
// pointer: one moves the floor, two also zoom it. The wheel zooms about the cursor. A press that
// became a drag is not a click.

import { wheelFactor, type Camera } from './camera';
import type { Pt } from './projection';

/** A press that moves no farther than this, in CSS px, is a click. */
export const CLICK_SLOP = 4;
/** How long a turn of the wheel takes: `--motion-fast`. */
export const WHEEL_MS = 140;
/** With Ctrl, a wheel event of fewer px is a pinch on a trackpad, which is a motion of its own. */
const PINCH_BELOW = 25;

export interface GestureHost {
  readonly camera: Camera;
  /** Moves the camera and shows what it sees then. Passes on whether that changed anything. */
  look(move: (camera: Camera) => boolean): boolean;
  /** A click on the floor, in CSS px of the stage. */
  click(x: number, y: number): void;
  /** Whether there is something to click. */
  clickable(x: number, y: number): boolean;
}

/** WebKit's own event for two fingers on a trackpad. */
interface PinchEvent extends MouseEvent {
  /** How far apart they are, compared to when they were put down. */
  readonly scale: number;
}

/** What has a click of its own: names and chips. */
const onButton = (e: Event): boolean => (e.target as Element).closest('button') !== null;

/** Moves the floor of this stage until the function it gives is called. */
export function watchGestures(stage: HTMLElement, host: GestureHost): () => void {
  const { camera } = host;
  const listening = new AbortController();
  const options = { signal: listening.signal, passive: false };

  /** The pressed button, or each finger, in CSS px of the stage. */
  const down = new Map<number, Pt>();
  let from: Pt = [0, 0];
  let dragging = false;
  /** The point of the floor they took hold of, and how far apart two fingers are for each zoom. */
  let held: Pt = [0, 0];
  let reach = 1;

  const at = (e: MouseEvent): Pt => {
    const { left, top } = stage.getBoundingClientRect();
    return [e.clientX - left, e.clientY - top];
  };
  /** The middle between the fingers, and how far apart they are. */
  const grip = () => {
    const [a, b = a] = down.values();
    return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, apart: Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])) };
  };

  const hold = () => {
    const { x, y, apart } = grip();
    held = camera.screenToWorld(x, y);
    reach = apart / camera.zoom;
  };
  const drag = () => {
    const { x, y, apart } = grip();
    host.look(() => {
      const zoomed = down.size > 1 && camera.zoomTo(apart / reach, x, y);
      const [heldX, heldY] = camera.worldToScreen(...held);
      return camera.panBy(x - heldX, y - heldY) || zoomed;
    });
  };
  /** From here on it is a drag. It goes on outside the stage as well. */
  const startDrag = () => {
    dragging = true;
    for (const id of down.keys()) stage.setPointerCapture(id);
    stage.style.cursor = 'grabbing';
  };
  const release = (e: PointerEvent) => {
    if (!down.delete(e.pointerId)) return;
    // With one finger left the other goes on from where it is.
    if (down.size) hold();
    else stage.style.cursor = '';
  };

  stage.addEventListener(
    'pointerdown',
    (e) => {
      // Let go of outside the window, a mouse is still down here.
      down.delete(e.pointerId);
      if (e.button !== 0 || down.size > 1) return;
      const here = at(e);
      if (!down.size) {
        from = here;
        dragging = false;
      }
      down.set(e.pointerId, here);
      hold();
      if (down.size > 1) startDrag();
    },
    options,
  );
  stage.addEventListener(
    'pointermove',
    (e) => {
      const here = at(e);
      if (e.buttons === 0) release(e);
      if (!down.has(e.pointerId)) {
        stage.style.cursor = !onButton(e) && host.clickable(...here) ? 'pointer' : '';
        return;
      }
      down.set(e.pointerId, here);
      if (!dragging) {
        if (Math.hypot(here[0] - from[0], here[1] - from[1]) <= CLICK_SLOP) return;
        startDrag();
      }
      drag();
    },
    options,
  );
  stage.addEventListener('pointerup', release, options);
  stage.addEventListener('pointercancel', release, options);
  stage.addEventListener(
    'click',
    (e) => {
      // The browser makes a click of any press. One without a press comes from the keyboard and is
      // meant.
      if (dragging && e.detail > 0) {
        e.preventDefault();
        e.stopPropagation();
      } else if (!onButton(e)) {
        host.click(...at(e));
      }
    },
    { ...options, capture: true },
  );

  stage.addEventListener(
    'wheel',
    (e) => {
      const pinch = e.ctrlKey && e.deltaMode === 0 && Math.abs(e.deltaY) < PINCH_BELOW;
      const moved = host.look(() => camera.zoomBy(wheelFactor(e), ...at(e), pinch ? 0 : WHEEL_MS));
      // At the limit the page may scroll. With Ctrl it would zoom instead.
      if (moved || e.ctrlKey) e.preventDefault();
    },
    options,
  );
  // Chrome's engine tells of a pinch on a trackpad as a wheel with Ctrl, WebKit's like this.
  let before = 1;
  stage.addEventListener(
    'gesturestart',
    (e) => {
      e.preventDefault();
      before = camera.zoom;
    },
    options,
  );
  stage.addEventListener(
    'gesturechange',
    (e) => {
      e.preventDefault();
      const { scale } = e as PinchEvent;
      host.look(() => camera.zoomTo(before * scale, ...at(e as PinchEvent)));
    },
    options,
  );

  return () => listening.abort();
}
