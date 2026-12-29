// @vitest-environment jsdom
// Mouse, wheel and fingers on the floor (plan P3.2). The test plays the browser: it sends the events
// one after the other, as Chrome and WebKit do.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Camera, ZOOM_MAX } from './camera';
import { CLICK_SLOP, watchGestures, WHEEL_MS } from './gestures';
import { floorBounds, type Pt } from './projection';

/** Where the stage is in the window. */
const [LEFT, TOP] = [200, 80];

let stage: HTMLElement;
let button: HTMLElement;
let camera: Camera;
let ignore: () => void;
const clicks: Pt[] = [];
/** Clicks of a name or a chip. */
const pressed: string[] = [];
const captured: number[] = [];

beforeEach(() => {
  for (const list of [clicks, pressed, captured]) list.length = 0;
  document.body.innerHTML = '<div><canvas></canvas><button><span>Kai</span></button></div>';
  stage = document.body.querySelector('div')!;
  button = document.body.querySelector('button')!;
  button.addEventListener('click', () => pressed.push('Kai'));
  stage.getBoundingClientRect = () => ({ left: LEFT, top: TOP, width: 934, height: 624 }) as DOMRect;
  stage.setPointerCapture = (id) => void captured.push(id);
  camera = new Camera();
  camera.fitToViewport(floorBounds(18, 13), 934, 624);
  ignore = watchGestures(stage, {
    camera,
    look: (move) => move(camera),
    click: (x, y) => clicks.push([x, y]),
    clickable: (x) => x < 100,
  });
});

afterEach(() => {
  ignore();
  document.body.innerHTML = '';
});

/** A mouse, or a finger with a number of its own, on the stage or on something in it. */
function pointer(id = 1, on: () => Element = () => stage.querySelector('canvas')!) {
  let at: Pt = [0, 0];
  const send = (type: string, buttons: number, init: PointerEventInit = {}) => {
    const event = new PointerEvent(type, { pointerId: id, clientX: at[0] + LEFT, clientY: at[1] + TOP, buttons, bubbles: true, cancelable: true, ...init });
    // A captured pointer is on the stage wherever it is.
    (captured.includes(id) ? stage : on()).dispatchEvent(event);
  };
  return {
    down: (x: number, y: number, init: PointerEventInit = {}) => {
      at = [x, y];
      send('pointerdown', 1, init);
    },
    move: (x: number, y: number, buttons = 1) => {
      at = [x, y];
      send('pointermove', buttons);
    },
    /** Lets go. The browser makes a click of it, whatever happened in between. */
    up: (click = true) => {
      send('pointerup', 0);
      const target = captured.includes(id) ? stage : on();
      if (click) target.dispatchEvent(new MouseEvent('click', { clientX: at[0] + LEFT, clientY: at[1] + TOP, detail: 1, bubbles: true, cancelable: true }));
      captured.splice(0, captured.length, ...captured.filter((c) => c !== id));
    },
    cancel: () => send('pointercancel', 0),
  };
}

const wheel = (x: number, y: number, init: WheelEventInit): WheelEvent => {
  const event = new WheelEvent('wheel', { clientX: x + LEFT, clientY: y + TOP, bubbles: true, cancelable: true, ...init });
  stage.querySelector('canvas')!.dispatchEvent(event);
  return event;
};

/** What the stage shows at this point, in world px. */
const under = (x: number, y: number) => camera.screenToWorld(x, y);
const near = ([ax, ay]: Pt, [bx, by]: Pt) => expect(Math.hypot(ax - bx, ay - by)).toBeLessThan(1e-6);
const view = () => [camera.zoom, camera.x, camera.y];

describe('a press', () => {
  it('is a click if it stays where it is, give or take a few px', () => {
    const before = view();
    const mouse = pointer();
    mouse.down(300, 200);
    mouse.move(300 + CLICK_SLOP, 200);
    mouse.up();
    expect(clicks).toEqual([[300 + CLICK_SLOP, 200]]);
    expect([view(), captured]).toEqual([before, []]);
  });

  it('takes hold of the floor beyond that, and is no click any more', () => {
    camera.zoomTo(1.5);
    const mouse = pointer();
    const held = under(300, 200);
    mouse.down(300, 200);
    mouse.move(300 - CLICK_SLOP - 1, 200);
    near(under(300 - CLICK_SLOP - 1, 200), held);
    expect([captured, stage.style.cursor]).toEqual([[1], 'grabbing']);
    mouse.move(240, 260);
    near(under(240, 260), held);
    // Back to where it began: it was a drag all the same.
    mouse.move(300, 200);
    near(under(300, 200), held);
    mouse.up();
    expect([clicks, stage.style.cursor]).toEqual([[], '']);
    // The next one is a click again.
    mouse.down(300, 200);
    mouse.up();
    expect(clicks).toEqual([[300, 200]]);
  });

  it('has the floor back under the pointer when it returns from beyond the edge', () => {
    camera.zoomTo(1.2);
    const mouse = pointer();
    const held = under(400, 300);
    mouse.down(400, 300);
    mouse.move(5000, 300);
    // The floor stays in the stage.
    expect(under(5000, 300)[0]).toBeGreaterThan(held[0] + 1000);
    mouse.move(380, 310);
    near(under(380, 310), held);
  });

  it('on a name is a click on it, and a drag that starts there is none', () => {
    camera.zoomTo(1.5);
    const mouse = pointer(1, () => button.firstElementChild!);
    mouse.down(300, 200);
    mouse.up();
    expect([pressed, clicks]).toEqual([['Kai'], []]);
    const held = under(300, 200);
    mouse.down(300, 200);
    mouse.move(250, 200);
    near(under(250, 200), held);
    mouse.up();
    // Chrome gives the click to whoever has the pointer. WebKit gives it to the name.
    button.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }));
    expect([pressed, clicks]).toEqual([['Kai'], []]);
    // A click from the keyboard comes without a press.
    button.dispatchEvent(new MouseEvent('click', { detail: 0, bubbles: true, cancelable: true }));
    expect(pressed).toEqual(['Kai', 'Kai']);
  });

  it('counts with the first button only', () => {
    camera.zoomTo(1.5);
    const before = view();
    const mouse = pointer();
    mouse.down(300, 200, { button: 2 });
    mouse.move(200, 100, 2);
    expect([view(), captured]).toEqual([before, []]);
  });

  it('ends where the browser forgot to say so', () => {
    camera.zoomTo(1.5);
    const mouse = pointer();
    mouse.down(3, 200);
    // Let go of outside the stage. Now it is back, with nothing pressed.
    mouse.move(60, 260, 0);
    expect([captured, stage.style.cursor]).toEqual([[], 'pointer']);
    const before = view();
    mouse.move(260, 260, 0);
    expect(view()).toEqual(before);
    // The same without a move in between: the next press begins afresh.
    mouse.down(3, 200);
    mouse.down(500, 300);
    mouse.move(502, 300);
    expect([view(), captured]).toEqual([before, []]);
    mouse.up();
    expect(clicks).toEqual([[502, 300]]);
  });

  it('shows by the cursor what can be clicked', () => {
    const mouse = pointer();
    mouse.move(50, 50, 0);
    expect(stage.style.cursor).toBe('pointer');
    mouse.move(500, 50, 0);
    expect(stage.style.cursor).toBe('');
    // A name has a cursor of its own.
    pointer(1, () => button).move(50, 50, 0);
    expect(stage.style.cursor).toBe('');
  });
});

describe('two fingers', () => {
  it('move and zoom the floor, which stays under both', () => {
    const [a, b] = [pointer(7), pointer(9)];
    a.down(300, 300);
    b.down(500, 300);
    const [heldA, heldB] = [under(300, 300), under(500, 300)];
    expect(captured).toEqual([7, 9]);
    a.move(260, 310);
    b.move(520, 310);
    near(under(260, 310), heldA);
    near(under(520, 310), heldB);
    expect(camera.zoom).toBeCloseTo(1.3, 9);
    // Neither of them was a click.
    a.up();
    b.up();
    expect(clicks).toEqual([]);
  });

  it('stop at the limit, and pick the floor up again on the way back', () => {
    const [a, b] = [pointer(7), pointer(9)];
    a.down(400, 300);
    b.down(500, 300);
    b.move(900, 300);
    expect(camera.zoom).toBe(ZOOM_MAX);
    b.move(520, 300);
    expect(camera.zoom).toBeCloseTo(1.2, 9);
    // On the same spot they do not tear the floor apart.
    b.move(400, 300);
    expect(camera.zoom).toBe(camera.minZoom);
  });

  it('become one when the other is lifted, without a jump', () => {
    camera.zoomTo(1.5);
    const [a, b] = [pointer(7), pointer(9)];
    a.down(300, 300);
    b.down(500, 300);
    b.move(540, 300);
    const before = view();
    a.up(false);
    expect(view()).toEqual(before);
    const held = under(540, 300);
    b.move(500, 330);
    near(under(500, 330), held);
    expect(camera.zoom).toBe(before[0]);
    b.cancel();
    b.move(100, 100, 0);
    near(under(500, 330), held);
  });

  it('are enough: a third one does nothing', () => {
    const fingers = [pointer(7), pointer(9), pointer(11)];
    fingers.forEach((f, i) => f.down(300 + 100 * i, 300));
    const before = view();
    fingers[2].move(900, 600);
    expect([view(), captured]).toEqual([before, [7, 9]]);
  });
});

describe('the wheel', () => {
  it('zooms about the cursor, in a move one can follow', () => {
    const held = under(700, 200);
    const event = wheel(700, 200, { deltaY: -100 });
    expect(event.defaultPrevented).toBe(true);
    expect(camera.moving).toBe(true);
    camera.tick(0);
    for (const ms of [40, 90, WHEEL_MS]) {
      camera.tick(ms);
      near(under(700, 200), held);
    }
    expect([camera.moving, camera.zoom]).toEqual([false, Math.exp(0.15)]);
  });

  it('follows a pinch on a trackpad at once, but not a mouse with Ctrl', () => {
    wheel(700, 200, { deltaY: -4, ctrlKey: true });
    expect([camera.moving, camera.zoom]).toEqual([false, Math.exp(0.04)]);
    wheel(700, 200, { deltaY: -100, ctrlKey: true });
    expect(camera.moving).toBe(true);
    camera.instant = true;
    camera.instant = false;
    // Firefox counts lines, and three of them are no pinch either.
    wheel(700, 200, { deltaY: -3, deltaMode: 1, ctrlKey: true });
    expect(camera.moving).toBe(true);
  });

  it('leaves the page to scroll at the limit, unless Ctrl is down', () => {
    camera.zoomTo(ZOOM_MAX);
    expect(wheel(400, 300, { deltaY: -100 }).defaultPrevented).toBe(false);
    // The browser would zoom the page.
    expect(wheel(400, 300, { deltaY: -100, ctrlKey: true }).defaultPrevented).toBe(true);
    // Sideways it is not a matter of the floor.
    expect(wheel(400, 300, { deltaX: 100, deltaY: 0 }).defaultPrevented).toBe(false);
  });

  it('is a pinch in WebKit, with an event of its own', () => {
    const pinch = (type: string, scale: number) => {
      const event = Object.assign(new MouseEvent(type, { clientX: 600 + LEFT, clientY: 250 + TOP, bubbles: true, cancelable: true }), { scale });
      stage.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    };
    camera.zoomTo(1.2);
    const held = under(600, 250);
    pinch('gesturestart', 1);
    pinch('gesturechange', 1.1);
    expect(camera.zoom).toBeCloseTo(1.32, 9);
    pinch('gesturechange', 0.9);
    expect(camera.zoom).toBeCloseTo(1.08, 9);
    near(under(600, 250), held);
    expect(camera.moving).toBe(false);
  });
});

it('is over when the floor is gone', () => {
  const before = view();
  ignore();
  const mouse = pointer();
  mouse.down(300, 200);
  mouse.move(100, 100);
  mouse.up();
  expect(wheel(400, 300, { deltaY: -100 }).defaultPrevented).toBe(false);
  expect([view(), clicks, captured, stage.style.cursor]).toEqual([before, [], [], '']);
});
