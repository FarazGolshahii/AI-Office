// @vitest-environment jsdom
// The host of the office floor (plan P3): one camera for the canvas and for what lies over it, and a
// floor that works before PixiJS is there and without it. The canvas is played by the test.

import { cleanup, render } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import { createStore, produce, reconcile } from 'solid-js/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OfficeData, WalkInfo } from '../data/state';
import type { FloorLayout } from '../protocol';
import type { Camera } from './camera';
import { officeScene } from './fixtures';
import type { FloorOptions, FloorView } from './floor';
import type { FloorModel } from './floorModel';
import { OfficeCanvas, type OfficeCanvasHandle } from './OfficeCanvas';
import type { Walker } from './pathfinding/walker';
import { floorBounds, project, type Pt } from './projection';
import type { RendererState } from './renderer';
import { FakeResizeObserver } from './testingDom';

const NOW = Date.UTC(2026, 0, 5, 9);

class FakeFloor implements FloorView {
  state: RendererState = 'starting';
  readonly builds = 0;
  readonly pending = false;
  layout: FloorLayout | null = null;
  readonly walkers = new Map<string, Walker>();
  readonly models: FloorModel[] = [];
  /** What it was told, apart from models. */
  readonly told: string[] = [];
  /** Whether it was asked for a frame. */
  wanted = false;
  /**
   * Whether a room of another size is still being baked: until then the canvas shows the floor plan
   * it has.
   */
  baking = false;

  constructor(
    readonly container: HTMLElement,
    readonly options: FloorOptions,
  ) {}

  update(model: FloorModel) {
    this.models.push(model);
  }
  walk({ agentId, startedAt }: WalkInfo) {
    this.told.push(`walk ${agentId} ${startedAt - NOW}`);
  }
  stopWalks() {
    this.told.push('stop');
  }
  walker(agentId: string) {
    return this.walkers.get(agentId);
  }
  look(move: (camera: Camera) => boolean) {
    const moved = move(this.options.camera);
    this.wanted ||= moved;
    return moved;
  }
  dispose() {
    this.told.push('dispose');
  }

  become(state: RendererState) {
    this.state = state;
    this.options.onState?.(state);
  }
  frame(now: number) {
    this.wanted = false;
    if (!this.baking) this.layout = this.models[this.models.length - 1].layout;
    this.options.camera.tick(now);
    this.options.onFrame?.(this);
  }
}

let floors: FakeFloor[] = [];
/** Whether the canvas's own file is there. */
let there = true;
vi.mock('./index', () => ({
  get createFloor() {
    if (!there) throw new Error('no such file');
    return (container: HTMLElement, options: FloorOptions) => {
      const floor = new FakeFloor(container, options);
      floors.push(floor);
      return floor;
    };
  },
}));

let size: Pt = [934, 624];

beforeEach(() => {
  [floors, there, size] = [[], true, [934, 624]];
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => size[0]);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(() => size[1]);
  vi.spyOn(Date, 'now').mockReturnValue(NOW + 1000);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function show(office: () => OfficeData = () => officeScene('live', 8, NOW)) {
  const [selected, select] = createSignal<string | null>(null);
  const asked: string[] = [];
  const states: RendererState[] = [];
  let handle!: OfficeCanvasHandle;
  const { container } = render(() => (
    <OfficeCanvas
      data={office()}
      mode="day"
      now={NOW}
      selectedId={selected()}
      onPick={(id) => asked.push(`pick ${id}`)}
      onHire={(desk) => asked.push(`hire ${desk}`)}
      onHotspot={(spot) => asked.push(`open ${spot.route}`)}
      onState={(state) => states.push(state)}
      ref={(floor) => (handle = floor)}
    />
  ));
  const stage = container.querySelector<HTMLElement>('.office-canvas')!;
  const layer = container.querySelector<HTMLElement>('.floor-overlay')!;
  stage.setPointerCapture = () => {};
  let camera!: Camera;
  handle.look((c) => {
    camera = c;
    return false;
  });
  /** Whether names and chips are where the camera is. */
  const together = () => layer.style.transform === camera.toCssTransform().replace(', 0)', ', 0px)');
  const click = ([x, y]: Pt) => {
    const at = { clientX: x, clientY: y, bubbles: true, detail: 1 };
    stage.firstElementChild!.dispatchEvent(new PointerEvent('pointerdown', { ...at, pointerId: 1, buttons: 1 }));
    stage.firstElementChild!.dispatchEvent(new PointerEvent('pointerup', { ...at, pointerId: 1 }));
    stage.firstElementChild!.dispatchEvent(new MouseEvent('click', at));
  };
  /** Where a point of the floor is on the stage. */
  const at = (x: number, y: number, z = 0) => camera.worldToScreen(...project(x, y, z));
  const button = (name: string) => [...stage.querySelectorAll('button')].find((b) => b.textContent?.includes(name))!;
  return { stage, layer, camera, look: handle.look, asked, states, select, together, click, at, button };
}

/** Lets the canvas load and start. */
async function start(): Promise<FakeFloor> {
  await vi.waitFor(() => expect(floors).toHaveLength(1));
  floors[0].become('ready');
  return floors[0];
}

describe('before the canvas is there', () => {
  it('names and chips are, on a floor that fits the stage', () => {
    const { stage, camera, together, layer, button } = show();
    expect([camera.zoom, camera.base]).toEqual([1, Math.min(934 / floorBounds(18, 13).w, 624 / floorBounds(18, 13).h)]);
    expect([together(), layer.querySelectorAll('button').length]).toEqual([true, 15]);
    expect(button('Kai').style.translate).not.toBe('');
    const picture = stage.querySelector('[role="img"]')!;
    expect(picture.getAttribute('aria-label')).toBe('Office floor with 9 people at 10 desks');
    expect(floors).toEqual([]);
  });

  it('one can zoom, click and drag, and everything lands at once', () => {
    const { look, camera, together, click, at, asked } = show();
    expect(look((c) => c.step(1))).toBe(true);
    expect([camera.zoom, camera.moving, together()]).toEqual([1.12, false, true]);
    click(at(4, 10.07, 74));
    expect(asked).toEqual(['pick kai']);
  });

  it('it follows the size of the stage and of the office', () => {
    const [office, setOffice] = createSignal(officeScene('live', 8, NOW));
    const { camera, together } = show(office);
    size = [700, 500];
    FakeResizeObserver.report();
    const { base } = camera;
    expect([base < 0.6, together()]).toEqual([true, true]);
    setOffice(officeScene('live', 32, NOW));
    expect([camera.base, camera.zoom < 0.5, camera.fitted, together()]).toEqual([base, true, true, true]);
  });

  it('it may go again without a trace', async () => {
    show();
    cleanup();
    // The canvas is loaded by now, or never.
    await import('./index');
    await Promise.resolve();
    expect([floors, FakeResizeObserver.watched()]).toEqual([[], 0]);
  });
});

describe('with the canvas', () => {
  it('both follow one camera, in the frame that draws it', async () => {
    const { stage, camera, look, together, states } = show();
    const floor = await start();
    expect(states).toEqual(['starting', 'ready']);
    expect([floor.options.camera, floor.container]).toEqual([camera, stage.querySelector('[role="img"]')]);
    look((c) => c.step(1));
    expect([floor.wanted, camera.moving, together()]).toEqual([true, true, true]);
    for (const now of [0, 100, 200]) {
      floor.frame(now);
      expect(together()).toBe(true);
    }
    expect(camera.zoom).toBeGreaterThan(1);
    // A drag between two frames shows in the next one.
    look((c) => c.panBy(20, 0));
    expect(together()).toBe(false);
    floor.frame(216);
    expect(together()).toBe(true);
  });

  it('it shows the office as it changes, and who is selected', async () => {
    const [office, setOffice] = createStore(officeScene('live', 8, NOW));
    const { select } = show(() => office);
    const { models } = await start();
    expect(models).toHaveLength(1);
    select('kai');
    expect(models[1].people.filter((p) => p.selected).map((p) => p.id)).toEqual(['kai']);
    setOffice(produce((d) => (d.agents.ravi.state = 'IDLE')));
    expect(models[2].people.find((p) => p.id === 'ravi')?.state).toBe('idle');
    // What does not show on the floor is no news to it.
    setOffice(produce((d) => (d.tasks.tsk_1.title = 'Another title')));
    setOffice(produce((d) => (d.agents.kai.status_bubble = 'Reviewing TSK-3')));
    expect(models).toHaveLength(3);
  });

  it('it alone decides when the view fits a new wing: not before that is built', async () => {
    const [office, setOffice] = createSignal(officeScene('live', 8, NOW));
    const { camera } = show(office);
    const { models } = await start();
    const { version } = camera;
    setOffice(officeScene('live', 16, NOW));
    expect(models[1].layout.wings).toBe(1);
    expect([camera.version, camera.fitZoom]).toEqual([version, 1]);
  });

  // Plan P3.8. Names and chips over a wing that is not there would hang in the air beside the office.
  it('names and chips of a new wing come with the frame that shows it', async () => {
    const [office, setOffice] = createSignal(officeScene('live', 8, NOW));
    const { stage, camera, look, button, click, at, asked } = show(office);
    const floor = await start();
    floor.frame(0);
    const all = () => [stage.querySelector('[role="img"]')!.getAttribute('aria-label'), stage.querySelectorAll('.floor-name').length, stage.querySelectorAll('.floor-chip--hire').length];
    const [before, desk] = [all(), at(16.2, 5.5)];
    expect(before).toEqual(['Office floor with 9 people at 10 desks', 9, 2]);
    const grown = officeScene('live', 8, NOW, [NOW + 900]);
    floor.baking = true;
    setOffice(grown);
    floor.frame(16);
    expect(all()).toEqual(before);
    // The first open desk is still one. Beyond the second there is nothing yet.
    click(desk);
    button('for open desk E1').click();
    look((c) => c.setFloor(floorBounds(30, 13)));
    click(at(22.2, 5.5));
    expect(asked).toEqual(['hire E1', 'hire E1']);
    // What people do there does not show before the wing either.
    setOffice({ ...grown, agents: { ...grown.agents, kai: { ...grown.agents.kai, state: 'IDLE' } } });
    expect(all()).toEqual(before);
    floor.baking = false;
    floor.frame(32);
    expect(all()).toEqual(['Office floor with 10 people at 18 desks', 10, 9]);
    expect(button('Ana').style.translate).not.toBe('');
    click(at(22.2, 5.5));
    expect(asked.pop()).toBe('hire E5');
    expect(camera.moving).toBe(false);
  });

  it('names stay on a wing until it is taken down, except of whoever the office does not know any more', async () => {
    const [office, setOffice] = createSignal(officeScene('live', 10, NOW));
    const { stage } = show(office);
    const floor = await start();
    floor.frame(0);
    const names = () => [...stage.querySelectorAll('.floor-name__text')].map((el) => el.firstChild!.textContent);
    const before = names();
    expect(before).toHaveLength(11);
    const smaller = officeScene('live', 8, NOW);
    const [ana, ben] = Object.values(office().agents).filter((a) => a.desk_slot?.startsWith('E'));
    expect([ana.name, ben.name]).toEqual(['Ana', 'Ben']);
    floor.baking = true;
    setOffice({ ...smaller, agents: { ...smaller.agents, [ana.id]: { ...ana, dismissed_at: NOW } } });
    expect(names()).toEqual(before.filter((name) => name !== 'Ben'));
    floor.baking = false;
    floor.frame(16);
    expect(names()).toEqual(before.filter((name) => name !== 'Ana' && name !== 'Ben'));
  });

  it('it hears of each walk once, and that a fresh snapshot knows of none', async () => {
    const [office, setOffice] = createStore(officeScene('live', 8, NOW));
    const mia = office.walks[0];
    const add = (walk: Partial<WalkInfo>) => setOffice(produce((d) => d.walks.push({ ...mia, ...walk })));
    show(() => office);
    // This one came while the canvas was being loaded.
    add({ agentId: 'kai', startedAt: NOW + 5 });
    const { told } = await start();
    expect(told).toEqual(['walk mia 0', 'walk kai 5']);
    add({ startedAt: NOW + 70, until: NOW + 9000 });
    expect(told.splice(0)).toEqual(['walk mia 0', 'walk kai 5', 'walk mia 70']);
    // Over is over: the office drops them, and whoever is not quite back yet walks on.
    vi.mocked(Date.now).mockReturnValue(NOW + 60_000);
    setOffice('walks', []);
    expect(told).toEqual([]);
    add({ startedAt: NOW + 60_000, until: NOW + 70_000 });
    expect(told.splice(0)).toEqual(['walk mia 60000']);
    setOffice(reconcile({ ...officeScene('live', 8, NOW), walks: [] }, { key: 'id', merge: false }));
    expect(told.splice(0)).toEqual(['stop']);
    // The next snapshot has nothing to stop.
    setOffice(reconcile({ ...officeScene('live', 8, NOW), walks: [] }, { key: 'id', merge: false }));
    expect(told).toEqual([]);
  });

  it('names follow whoever walks, frame by frame', async () => {
    const { button, layer } = show();
    const floor = await start();
    const mia = button('Mia');
    const before = mia.style.translate;
    floor.walkers.set('mia', { walk: officeScene('live', 8, NOW).walks[0], phase: 'out', x: 9, y: 11.5, away: 1 } as Walker);
    expect(mia.style.translate).toBe(before);
    floor.frame(0);
    expect(mia.style.translate).not.toBe(before);
    expect(layer.textContent).toContain('Mia → Ravi');
  });

  it('gives everything back in the end', async () => {
    const { stage, asked, click, at } = show();
    const floor = await start();
    cleanup();
    expect([floor.told.pop(), FakeResizeObserver.watched()]).toEqual(['dispose', 0]);
    click(at(4, 10.07, 74));
    expect([asked, stage.isConnected]).toEqual([[], false]);
  });
});

describe('without a canvas', () => {
  it('says so when it cannot be loaded, and goes on with names and chips', async () => {
    const told = vi.spyOn(console, 'error').mockReturnValue();
    there = false;
    const { states, look, camera, together, click, at, asked } = show();
    await vi.waitFor(() => expect(states).toEqual(['failed']));
    expect(told.mock.calls).toEqual([['[office] the floor cannot be loaded', new Error('no such file')]]);
    look((c) => c.step(1));
    expect([camera.zoom, camera.moving, together()]).toEqual([1.12, false, true]);
    click(at(4, 10.07, 74));
    expect(asked).toEqual(['pick kai']);
  });

  it('does not say so to a page that is gone', async () => {
    const told = vi.spyOn(console, 'error').mockReturnValue();
    there = false;
    const { states } = show();
    cleanup();
    await import('./index');
    await new Promise((r) => setTimeout(r));
    expect([told.mock.calls, states]).toEqual([[], []]);
  });

  it('shows a new wing at once, also one that was being built', async () => {
    const [office, setOffice] = createSignal(officeScene('live', 8, NOW));
    const { stage, camera, together } = show(office);
    const floor = await start();
    floor.frame(0);
    floor.baking = true;
    setOffice(officeScene('live', 16, NOW));
    expect(stage.querySelectorAll('.floor-name')).toHaveLength(9);
    floor.become('lost');
    expect([stage.querySelectorAll('.floor-name').length, camera.zoom === camera.fitZoom, camera.fitZoom < 0.8, together()]).toEqual([17, true, true, true]);
    setOffice(officeScene('live', 24, NOW));
    expect(stage.querySelectorAll('.floor-name')).toHaveLength(25);
  });

  it('goes on with names and chips, and ends a move where it was going', async () => {
    const { look, camera, together, states } = show();
    const floor = await start();
    look((c) => c.step(1));
    floor.frame(0);
    floor.frame(50);
    expect(camera.moving).toBe(true);
    floor.become('lost');
    expect([camera.moving, camera.zoom, together()]).toEqual([false, 1.12, true]);
    floor.wanted = false;
    look((c) => c.step(1));
    expect([camera.moving, camera.zoom, together(), floor.wanted]).toEqual([false, 1.25, true, false]);
    floor.become('ready');
    look((c) => c.step(-1));
    expect([camera.moving, floor.wanted]).toEqual([true, true]);
    expect(states).toEqual(['starting', 'ready', 'lost', 'ready']);
  });
});

describe('a click on the floor', () => {
  it('picks people and their desks, and hires for an open one', () => {
    const { click, at, asked, stage } = show();
    // Kai's head, Omar's monitor, and an open desk.
    for (const point of [at(4, 10.07, 74), at(7, 5.235, 60), at(16.2, 5.5, 34)]) click(point);
    expect(asked).toEqual(['pick kai', 'pick omar', 'hire E1']);
    const hover = ([clientX, clientY]: Pt) => {
      stage.firstElementChild!.dispatchEvent(new PointerEvent('pointermove', { clientX, clientY, bubbles: true }));
      return stage.style.cursor;
    };
    expect([hover(at(4, 10.07, 74)), hover(at(1.5, 7.5))]).toEqual(['pointer', '']);
  });

  it('finds whoever walks where they are', async () => {
    const { click, at, asked } = show();
    const floor = await start();
    floor.walkers.set('mia', { x: 4.5, y: 7.6, away: 1 } as Walker);
    click(at(4.5, 7.6, 60));
    expect(asked).toEqual(['pick mia']);
  });

  it('brings a bare spot to the middle, but only of a floor that is larger than the stage', () => {
    const { click, at, asked, camera, look, together } = show();
    const spot = [9.9, 7.2] as const;
    const before = camera.version;
    click(at(...spot));
    expect(camera.version).toBe(before);
    look((c) => c.zoomTo(1.5));
    click(at(...spot));
    const [x, y] = at(...spot);
    expect([x, y].map(Math.round)).toEqual([467, 312]);
    expect([asked, together()]).toEqual([[], true]);
  });
});

describe('the focus', () => {
  const focus = (el: HTMLElement, box: { x: number; y: number; w: number; h: number }, byKey: boolean) => {
    el.getBoundingClientRect = () => ({ left: box.x, top: box.y, width: box.w, height: box.h }) as DOMRect;
    vi.spyOn(el, 'matches').mockImplementation((selector: string) => selector === ':focus-visible' && byKey);
    el.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  };

  it('brings what the Tab key reaches into view, and no more than that', () => {
    const { look, camera, button, together } = show();
    look((c) => c.zoomTo(1.5));
    const before = [camera.x, camera.y];
    focus(button('Kai'), { x: 300, y: 200, w: 120, h: 24 }, true);
    expect([camera.x, camera.y]).toEqual(before);
    focus(button('Kai'), { x: -50, y: 200, w: 120, h: 24 }, true);
    // 8 px from the edge: 58 to the right.
    expect([camera.x - before[0], camera.y - before[1]].map((v) => +v.toFixed(6))).toEqual([58, 0]);
    expect(together()).toBe(true);
    focus(button('Kai'), { x: 300, y: 610, w: 120, h: 24 }, true);
    expect([camera.x - before[0], camera.y - before[1]].map((v) => +v.toFixed(6))).toEqual([58, -18]);
  });

  it('that a click gives leaves the view alone', () => {
    const { look, camera, button } = show();
    look((c) => c.zoomTo(1.5));
    const before = camera.version;
    focus(button('Kai'), { x: -50, y: 200, w: 120, h: 24 }, false);
    expect(camera.version).toBe(before);
  });
});
