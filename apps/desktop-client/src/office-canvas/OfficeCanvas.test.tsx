// @vitest-environment jsdom
// The host of the office floor (plan P3): one camera for the canvas and for what lies over it, and a
// floor that works before PixiJS is there and without it. The canvas is played by the test.

import { cleanup, render } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import { createStore, produce, reconcile } from 'solid-js/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pruneWalks, type OfficeData, type WalkInfo } from '../data/state';
import { Camera } from './camera';
import { officeScene } from './fixtures';
import type { FloorOptions, FloorView } from './floor';
import type { FloorModel } from './floorModel';
import { OfficeCanvas, type OfficeCanvasHandle, type OfficeCanvasProps } from './OfficeCanvas';
import type { Walker } from './pathfinding/walker';
import { PLAN, planBounds } from './planView';
import { floorBounds, ISOMETRIC, project, type Bounds, type Pt } from './projection';
import type { RendererState } from './renderer';
import { FakeResizeObserver } from './testingDom';

const NOW = Date.UTC(2026, 0, 5, 9);

class FakeFloor implements FloorView {
  state: RendererState = 'starting';
  readonly builds = 0;
  model: FloorModel | null = null;
  readonly walkers = new Map<string, Walker>();
  /** Whose beacon is not as bright as it can be. */
  readonly dimmed = new Map<string, number>();
  readonly models: FloorModel[] = [];
  /** What it was told, apart from models. */
  readonly told: string[] = [];
  readonly walks: WalkInfo[] = [];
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
  walk(walk: WalkInfo) {
    this.walks.push(walk);
    this.told.push(`${walk.agentId} to ${walk.toAgentId} ${walk.startedAt - NOW}`);
  }
  stopWalks() {
    this.told.push('stop');
  }
  walker(agentId: string) {
    return this.walkers.get(agentId);
  }
  beacon(agentId: string) {
    return this.dimmed.get(agentId) ?? 1;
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
  get pending() {
    return this.baking;
  }
  frame(now: number) {
    this.wanted = false;
    if (!this.baking) this.model = this.models[this.models.length - 1];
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

type Rest = Partial<Pick<OfficeCanvasProps, 'covers' | 'perspective' | 'preference'>>;

function show(office: () => OfficeData = () => officeScene('live', 8, NOW), camera = new Camera(), { covers, perspective: first = 'iso', preference }: Rest = {}) {
  const [perspective, turn] = createSignal(first);
  const [selected, select] = createSignal<string | null>(null);
  const asked: string[] = [];
  const states: RendererState[] = [];
  const views: number[] = [];
  let handle!: OfficeCanvasHandle;
  const { container, unmount } = render(() => (
    <OfficeCanvas
      data={office()}
      mode="day"
      perspective={perspective()}
      now={NOW}
      selectedId={selected()}
      camera={camera}
      covers={covers}
      preference={preference}
      onPick={(id) => asked.push(`pick ${id}`)}
      onAlert={(id) => asked.push(`alerts of ${id}`)}
      onHire={(desk) => asked.push(`hire ${desk}`)}
      onHotspot={(spot) => asked.push(`open ${spot.route}`)}
      onView={({ zoom }) => views.push(zoom)}
      onState={(state) => states.push(state)}
      ref={(floor) => (handle = floor)}
    />
  ));
  const stage = container.querySelector<HTMLElement>('.office-canvas')!;
  const layer = container.querySelector<HTMLElement>('.floor-overlay')!;
  stage.setPointerCapture = () => {};
  const picture = stage.querySelector('[role="img"]')!;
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
  /** Where somebody's name hangs. */
  const over = (name: string) => button(name).parentElement!.style.transform;
  return { container, stage, picture, layer, camera, look: handle.look, asked, states, views, select, together, click, at, button, over, unmount, turn };
}

/** Lets the canvas load and start: the first one, or one that comes after others. */
async function start(nth = 1): Promise<FakeFloor> {
  await vi.waitFor(() => expect(floors).toHaveLength(nth));
  floors[nth - 1].become('ready');
  return floors[nth - 1];
}

describe('before the canvas is there', () => {
  it('names and chips are, on a floor that fits the stage', () => {
    const { stage, camera, together, layer, over } = show();
    expect([camera.zoom, camera.base]).toEqual([1, Math.min(934 / floorBounds(18, 13).w, 624 / floorBounds(18, 13).h)]);
    expect([together(), layer.querySelectorAll('button').length]).toEqual([true, 16]);
    expect(over('Kai')).toContain('translate(');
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
    expect(base).toBeLessThan(0.6);
    expect(together()).toBe(true);
    setOffice(officeScene('live', 32, NOW));
    expect(camera.zoom).toBeLessThan(0.5);
    expect([camera.base, camera.fitted, together()]).toEqual([base, true, true]);
  });

  it('it keeps the padding of the stage free', () => {
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({ paddingTop: '28px', paddingRight: '32px', paddingBottom: '24px', paddingLeft: '32px' } as CSSStyleDeclaration);
    size = [934 + 64, 624 + 52];
    const { camera, at } = show();
    expect([camera.zoom, camera.base]).toEqual([1, Math.min(934 / floorBounds(18, 13).w, 624 / floorBounds(18, 13).h)]);
    const { x, y, w, h } = floorBounds(18, 13);
    expect(camera.worldToScreen(x + w / 2, y + h / 2)).toEqual([expect.closeTo(32 + 467, 6), expect.closeTo(28 + 312, 6)]);
    expect(at(0, 0)[0]).toBeGreaterThan(32);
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
  it('people walk as fast as the design tokens say, or as the office reckons with', async () => {
    const styles = vi.spyOn(window, 'getComputedStyle');
    const speeds: unknown[] = [];
    for (const token of [' 140', '']) {
      styles.mockReturnValue({ getPropertyValue: (name: string) => (name === '--walk-ms-per-tile' ? token : '') } as CSSStyleDeclaration);
      show();
      speeds.push((await start(speeds.length + 1)).options.walkMsPerTile);
      cleanup();
    }
    expect(speeds).toEqual([140, undefined]);
  });

  it('it is drawn with whatever one asks for', async () => {
    const asked: unknown[] = [];
    for (const preference of [undefined, 'webgl', 'webgpu'] as const) {
      show(undefined, undefined, { preference });
      asked.push((await start(asked.length + 1)).options.preference);
      cleanup();
    }
    expect(asked).toEqual([undefined, 'webgl', 'webgpu']);
  });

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

  it('it says when the view is another one, and only then', async () => {
    const { views, look } = show();
    expect(views).toEqual([1]);
    const floor = await start();
    floor.frame(0);
    floor.frame(16);
    look((c) => c.step(1));
    expect(views).toEqual([1]);
    for (const now of [100, 220, 340, 356, 372]) floor.frame(now);
    expect(views).toEqual([1, 1, expect.closeTo(1.1, 1), 1.12]);
  });

  // The office keeps the camera (`stores/view.ts`): a look at the board does not lose one's place.
  it('it is left as it was when one comes back, on another stage and in a larger office, too', () => {
    const camera = new Camera();
    const first = show(undefined, camera);
    first.look((c) => c.zoomTo(1.25, 200, 150));
    const [middle, where] = [camera.screenToWorld(467, 312), [camera.x, camera.y]];
    first.unmount();
    const second = show(undefined, camera);
    expect([camera.zoom, camera.x, camera.y, second.together()]).toEqual([1.25, ...where, true]);
    second.unmount();
    size = [800, 560];
    const third = show(() => officeScene('live', 16, NOW), camera);
    expect([camera.zoom, third.together()]).toEqual([1.25, true]);
    expect(camera.worldToScreen(...middle)).toEqual([expect.closeTo(400, 6), expect.closeTo(280, 6)]);
    third.look((c) => c.fit());
    third.unmount();
    // Nobody moved it any more: it fits whatever is there.
    show(() => officeScene('live', 32, NOW), camera);
    expect([camera.fitted, camera.zoom]).toEqual([true, camera.fitZoom]);
  });

  it('it is left at the end of the office when the next wing is built there', () => {
    const camera = new Camera();
    const first = show(undefined, camera);
    first.look((c) => c.zoomTo(1.5));
    first.look((c) => c.panBy(-5000, -5000));
    const end = camera.screenToWorld(467, 312);
    first.unmount();
    // On a stage of this shape the old office could not be moved so far up.
    size = [600, 624];
    show(() => officeScene('live', 16, NOW), camera);
    expect(camera.worldToScreen(...end)).toEqual([expect.closeTo(300, 6), expect.closeTo(312, 6)]);
  });

  it('it is busy until it shows the office as it is', async () => {
    const [office, setOffice] = createSignal(officeScene('live', 8, NOW));
    const { picture } = show(office);
    const busy = () => picture.getAttribute('aria-busy');
    expect(busy()).toBe('true');
    const floor = await start();
    floor.baking = true;
    floor.frame(0);
    expect(busy()).toBe('true');
    floor.baking = false;
    floor.frame(16);
    expect(busy()).toBeNull();
    // A new wing is on its way.
    floor.baking = true;
    setOffice(officeScene('live', 16, NOW));
    floor.frame(32);
    expect(busy()).toBe('true');
    floor.baking = false;
    floor.frame(48);
    expect(busy()).toBeNull();
    floor.become('lost');
    expect(busy()).toBe('true');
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
    const { stage, camera, look, button, over, click, at, asked } = show(office);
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
    expect(over('Ana')).toContain('translate(');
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
    expect(told).toEqual(['mia to ravi 0', 'kai to ravi 5']);
    add({ startedAt: NOW + 70, until: NOW + 9000 });
    expect(told.splice(0)).toEqual(['mia to ravi 0', 'kai to ravi 5', 'mia to ravi 70']);
    // Over is over: the office drops them, and whoever is not quite back yet walks on.
    vi.mocked(Date.now).mockReturnValue(NOW + 60_000);
    setOffice('walks', []);
    expect(told).toEqual([]);
    add({ startedAt: NOW + 60_000, until: NOW + 70_000 });
    expect(told.splice(0)).toEqual(['mia to ravi 60000']);
    setOffice(reconcile({ ...officeScene('live', 8, NOW), walks: [] }, { key: 'id', merge: false }));
    expect(told.splice(0)).toEqual(['stop']);
    // The next snapshot has nothing to stop.
    setOffice(reconcile({ ...officeScene('live', 8, NOW), walks: [] }, { key: 'id', merge: false }));
    expect(told).toEqual([]);
  });

  // The architect's documents go to the front end and to the back end, both in the same ms.
  it('it hears of both walks when somebody has something for two colleagues at once', async () => {
    const [office, setOffice] = createStore({ ...officeScene('live', 8, NOW), walks: [] as WalkInfo[] });
    const [mia] = officeScene('live', 8, NOW).walks;
    show(() => office);
    const { told } = await start();
    setOffice(produce((d) => d.walks.push(mia, { ...mia, toAgentId: 'kai', until: mia.until + 5000 })));
    expect(told.splice(0)).toEqual(['mia to ravi 0', 'mia to kai 0']);
    setOffice(produce((d) => pruneWalks(d, mia.until)));
    expect([office.walks.length, told]).toEqual([1, []]);
  });

  // The page's store keeps its objects: it writes a whole new state into those of the old one. The
  // office sends one after a command that failed, with walks that the page has long dropped.
  it('a whole new state changes no walk that it has heard of, and brings back none that is over', async () => {
    const [office, setOffice] = createStore(officeScene('live', 8, NOW));
    const all = (walks: WalkInfo[]) => setOffice(reconcile({ ...officeScene('live', 8, NOW), walks }, { key: 'id', merge: false }));
    const [mia] = officeScene('live', 8, NOW).walks;
    show(() => office);
    const { told, walks } = await start();
    expect(told.splice(0)).toEqual(['mia to ravi 0']);
    const [omar, kai] = ['omar', 'kai'].map((agentId): WalkInfo => ({ ...mia, agentId, from: { x: 4, y: 10.15 } }));
    all([{ ...omar, startedAt: NOW - 9000, until: NOW - 5000 }, mia, kai]);
    expect(told).toEqual(['kai to ravi 0']);
    expect(walks).toEqual([mia, kai]);
  });

  it('a new wing is new to it as well when it comes with a whole new state', async () => {
    const [office, setOffice] = createStore(officeScene('live', 8, NOW));
    const all = (people: number) => setOffice(reconcile(officeScene('live', people, NOW), { key: 'id', merge: false }));
    const { stage } = show(() => office);
    const floor = await start();
    floor.frame(0);
    const { models } = floor;
    const names = () => stage.querySelectorAll('.floor-name').length;
    const plans = () => [...new Set(models.map((model) => model.layout))].map((layout) => layout.tiles_w);
    expect([names(), plans()]).toEqual([9, [18]]);
    floor.baking = true;
    all(16);
    // Until it is built, everybody is where they were.
    expect([names(), plans()]).toEqual([9, [18, 30]]);
    floor.baking = false;
    floor.frame(16);
    expect(names()).toBe(17);
    // What is the same as before is the same floor plan, whatever else has changed.
    const { length } = models;
    all(16);
    setOffice('agents', 'kai', 'state', 'IDLE');
    expect(models.length).toBeGreaterThan(length);
    expect(plans()).toEqual([18, 30]);
  });

  it('names follow whoever walks, frame by frame', async () => {
    const { over, layer } = show();
    const floor = await start();
    const before = over('Mia');
    floor.walkers.set('mia', { walk: officeScene('live', 8, NOW).walks[0], phase: 'out', x: 9, y: 11.5, away: 1 } as Walker);
    expect(over('Mia')).toBe(before);
    floor.frame(0);
    expect(over('Mia')).not.toBe(before);
    expect(layer.textContent).toContain('Mia → Ravi');
    // Where nothing moves any more nobody is on their way: she would hang there for good.
    floor.become('lost');
    expect([over('Mia'), layer.textContent!.includes('Mia → Ravi')]).toEqual([before, false]);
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

// The beacon on the canvas is under a name, so each name has one on it as well.
describe('the beacon of somebody who is stuck', () => {
  it('is as bright on their name and over their desk as on the canvas, and simply on without one', async () => {
    const { stage, asked, turn, look } = show();
    /** How far each is turned down. Nothing says so of one that is on. */
    const lamps = () => [...stage.querySelectorAll<HTMLElement>('.floor-name__beacon, .floor-beacon__lamp')].map((el) => el.style.opacity);
    expect(lamps()).toEqual(['']);
    const floor = await start();
    floor.dimmed.set('ravi', 0.35);
    floor.dimmed.set('kai', 0.5);
    expect(lamps()).toEqual(['']);
    floor.frame(0);
    expect(lamps()).toEqual(['0.35']);
    floor.dimmed.set('ravi', 0.8);
    floor.frame(16);
    expect(lamps()).toEqual(['0.8']);
    floor.dimmed.delete('ravi');
    floor.frame(32);
    expect(lamps()).toEqual(['']);

    floor.dimmed.set('ravi', 0.6);
    turn('plan');
    look((c) => c.setFloor(planBounds(18, 13), 0, PLAN));
    floor.frame(48);
    expect(lamps()).toEqual(['0.6']);
    stage.querySelector<HTMLButtonElement>('.floor-beacon')!.click();
    expect(asked).toEqual(['alerts of ravi']);
    // No canvas, no blinking.
    floor.become('lost');
    expect(lamps()).toEqual(['']);
  });
});

// Issue #12: "Toggling Iso ↔ Plan switches instantaneously with zero lost selections, walks, or state."
describe('the plan of the office', () => {
  /** How many names, tokens, chips and open desks there are, and whether all that comes with a walk is drawn once. */
  const kinds = (stage: Element) => ['.floor-name', '.floor-person .floor-token', '.floor-chip--hire', '.floor-open', '.floor-rehearsal'].map((c) => stage.querySelectorAll(c).length);
  const [IN_THE_ROOM, IN_THE_PLAN] = [[9, 0, 2, 0, 0], [0, 9, 0, 2, 1]];
  /** Where a point of the plan is on the stage. */
  const seen = (camera: Camera, x: number, y: number) => camera.worldToScreen(...PLAN.project(x, y));

  // Tokens over the room would be anywhere but where people are.
  it('comes with the frame that shows it, tokens and all, and so does the room', async () => {
    const { stage, camera, turn, over, button, click, at, asked, select, look, together } = show();
    const floor = await start();
    floor.frame(0);
    select('omar');
    const [before, there] = [over('Kai'), at(4, 10.07, 74)];
    const kai = button('Kai');
    kai.focus();
    turn('plan');
    expect(floor.models[floor.models.length - 1].perspective).toBe('plan');
    expect([kinds(stage), over('Kai')]).toEqual([IN_THE_ROOM, before]);
    click(there);
    expect(asked.splice(0)).toEqual(['pick kai']);
    // The canvas aims the camera at what it shows.
    look((c) => c.setFloor(planBounds(18, 13), 0, PLAN));
    floor.frame(16);
    expect([kinds(stage), together(), document.activeElement]).toEqual([IN_THE_PLAN, true, kai]);
    expect(button('Omar').getAttribute('aria-pressed')).toBe('true');
    click(seen(camera, 4, 10.15));
    click(seen(camera, 16.2, 5.5));
    // Between two desks there is nobody to click.
    click(seen(camera, 5.5, 7));
    expect(asked.splice(0)).toEqual(['pick kai', 'hire E1']);

    turn('iso');
    expect(kinds(stage)).toEqual(IN_THE_PLAN);
    look((c) => c.setFloor(floorBounds(18, 13), 0, ISOMETRIC));
    floor.frame(32);
    expect([kinds(stage), over('Kai'), document.activeElement]).toEqual([IN_THE_ROOM, before, kai]);
  });

  it('has whoever is on their way where they are, and a click finds them there', async () => {
    const { camera, over, click, asked } = show(undefined, undefined, { perspective: 'plan' });
    const floor = await start();
    floor.walkers.set('mia', { walk: officeScene('live', 8, NOW).walks[0], phase: 'out', x: 8.5, y: 11.5, away: 1 } as Walker);
    floor.frame(0);
    const [x, y] = PLAN.project(8.5, 11.5).map((v) => (v * camera.base).toFixed(1));
    expect(over('Mia')).toBe(`translate(${x}px, ${y}px)`);
    click(seen(camera, 8.5, 11.5));
    click(seen(camera, 10, 10.15));
    expect(asked).toEqual(['pick mia']);
  });

  it('is there at once where nothing is drawn, before the canvas has come and when it has gone', async () => {
    const { stage, camera, turn, together, click, asked } = show(undefined, undefined, { perspective: 'plan' });
    /** The middle of the floor is in the middle of the stage. */
    const centred = ({ x, y, w, h }: Bounds) => expect(camera.worldToScreen(x + w / 2, y + h / 2)).toEqual([467, 312].map((v) => expect.closeTo(v, 6)));
    const inThePlan = () => {
      const { w, h } = planBounds(18, 13);
      expect([kinds(stage), camera.base, camera.zoom, together()]).toEqual([IN_THE_PLAN, Math.min(934 / w, 624 / h), 1, true]);
      centred(planBounds(18, 13));
      click(seen(camera, 4, 10.15));
      expect(asked.splice(0)).toEqual(['pick kai']);
    };
    const inTheRoom = () => {
      const { w, h } = floorBounds(18, 13);
      expect([kinds(stage), camera.base, camera.zoom, together()]).toEqual([IN_THE_ROOM, Math.min(934 / w, 624 / h), 1, true]);
      centred(floorBounds(18, 13));
    };
    inThePlan();
    turn('iso');
    inTheRoom();
    turn('plan');
    inThePlan();
    const floor = await start();
    floor.frame(0);
    // One that has not been drawn any more when the canvas goes.
    turn('iso');
    expect(kinds(stage)).toEqual(IN_THE_PLAN);
    floor.become('lost');
    inTheRoom();
    turn('plan');
    inThePlan();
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
    expect(camera.fitZoom).toBeLessThan(0.8);
    expect([stage.querySelectorAll('.floor-name').length, camera.zoom, together()]).toEqual([17, camera.fitZoom, true]);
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

describe('what went wrong', () => {
  const notice = (container: Element) => container.querySelector('[role="status"]');
  const again = (container: Element) => container.querySelector<HTMLButtonElement>('.office-canvas__notice button')!;

  it('is said at once when the floor cannot be drawn, and another try may succeed', async () => {
    const { container, picture, states } = show();
    const first = await start();
    first.frame(0);
    expect(notice(container)).toBeNull();
    first.become('failed');
    expect(notice(container)?.textContent).toBe('The floor could not be drawnNames, desks and places still work.Try again');
    expect(picture.getAttribute('aria-busy')).toBeNull();
    const button = again(container);
    expect([button.textContent, button.getAttribute('aria-busy')]).toEqual(['Try again', null]);
    button.focus();
    button.click();
    // One try at a time. The notice and the focus stay until there is something to see.
    button.click();
    expect([first.told.pop(), button.getAttribute('aria-busy')]).toEqual(['dispose', 'true']);
    const second = await start(2);
    expect([second.container, second.models.length, document.activeElement]).toEqual([picture, 1, button]);
    second.baking = true;
    second.frame(0);
    expect([again(container), button.getAttribute('aria-busy')]).toEqual([button, 'true']);
    second.baking = false;
    second.frame(16);
    expect([notice(container), picture.getAttribute('aria-busy')]).toEqual([null, null]);
    expect([floors.length, states]).toEqual([2, ['starting', 'ready', 'failed', 'starting', 'ready']]);
    // Whoever is on their way is so on the new canvas as well.
    expect([first.told, second.told]).toEqual([['mia to ravi 0'], ['mia to ravi 0']]);
  });

  it('leaves the focus on the floor when it is over, and the view where it was', async () => {
    const { container, picture, look, camera } = show();
    (await start()).become('failed');
    look((c) => c.zoomTo(1.5));
    const button = again(container);
    button.focus();
    button.click();
    const [second, before] = [await start(2), camera.version];
    second.frame(0);
    expect([notice(container), document.activeElement === picture, camera.version]).toEqual([null, true, before]);
    // Not when it was somewhere else.
    second.become('failed');
    const name = container.querySelector<HTMLButtonElement>('.floor-name')!;
    name.focus();
    again(container).click();
    (await start(3)).frame(0);
    expect([notice(container), document.activeElement === name]).toEqual([null, true]);
  });

  it('is said again when another try fails, too', async () => {
    vi.spyOn(console, 'error').mockReturnValue();
    there = false;
    const { container, states } = show();
    await vi.waitFor(() => expect(notice(container)).not.toBeNull());
    const button = again(container);
    button.click();
    expect(button.getAttribute('aria-busy')).toBe('true');
    await vi.waitFor(() => expect(states).toEqual(['failed', 'failed']));
    expect([again(container), button.getAttribute('aria-busy')]).toEqual([button, null]);
    there = true;
    button.click();
    (await start()).frame(0);
    expect(notice(container)).toBeNull();
  });

  it('is said of a lost graphics context only when it does not come back by itself', async () => {
    const { container } = show();
    const floor = await start();
    floor.frame(0);
    vi.useFakeTimers();
    try {
      floor.become('lost');
      vi.advanceTimersByTime(4900);
      floor.become('ready');
      floor.frame(16);
      vi.advanceTimersByTime(10_000);
      expect(notice(container)).toBeNull();
      floor.become('lost');
      vi.advanceTimersByTime(4990);
      expect(notice(container)).toBeNull();
      vi.advanceTimersByTime(20);
      expect([notice(container) !== null, again(container).getAttribute('aria-busy')]).toEqual([true, null]);
      // It came back after all.
      floor.become('ready');
      expect(again(container).getAttribute('aria-busy')).toBe('true');
      floor.frame(32);
      expect(notice(container)).toBeNull();
      floor.become('lost');
      cleanup();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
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
  /** The stage is not where the page begins: there are the navigation and the top bar. */
  const [LEFT, TOP] = [264, 96];
  const put = (el: Element, x: number, y: number, width: number, height: number) => {
    el.getBoundingClientRect = () => ({ left: LEFT + x, top: TOP + y, width, height }) as DOMRect;
    return el;
  };
  const focus = (el: HTMLElement, box: { x: number; y: number; w: number; h: number }, byKey: boolean) => {
    put(el.closest('.office-canvas')!, 0, 0, ...size);
    put(el, box.x, box.y, box.w, box.h);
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

  // WCAG 2.4.11: the HUD, an alert or a notice must not hide it.
  it('brings it out from under what lies over the stage', async () => {
    const over = (x: number, y: number, w: number, h: number) => put(document.createElement('div'), x, y, w, h);
    const { look, camera, button, container } = show(undefined, undefined, { covers: () => [over(760, 16, 158, 40), over(16, 560, 400, 48)] });
    look((c) => c.zoomTo(1.5));
    const before = [camera.x, camera.y];
    const moved = () => [camera.x - before[0], camera.y - before[1]].map((v) => +v.toFixed(6));
    focus(button('Kai'), { x: 500, y: 20, w: 120, h: 24 }, true);
    expect(moved()).toEqual([0, 0]);
    // Its ring ends 8 px below the HUD: 44 further down.
    focus(button('Kai'), { x: 780, y: 20, w: 120, h: 24 }, true);
    expect(moved()).toEqual([0, 44]);
    focus(button('Kai'), { x: 100, y: 550, w: 120, h: 24 }, true);
    expect(moved()).toEqual([0, 22]);
    // What says that the floor cannot be drawn is one more thing that lies there.
    focus(button('Kai'), { x: 600, y: 540, w: 120, h: 24 }, true);
    expect(moved()).toEqual([0, 22]);
    (await start()).become('failed');
    put(container.querySelector('.office-canvas__notice')!, 500, 530, 300, 60);
    focus(button('Kai'), { x: 600, y: 540, w: 120, h: 24 }, true);
    expect(moved()).toEqual([0, -20]);
  });

  it('that a click gives leaves the view alone', () => {
    const { look, camera, button } = show();
    look((c) => c.zoomTo(1.5));
    const before = camera.version;
    focus(button('Kai'), { x: -50, y: 200, w: 120, h: 24 }, false);
    expect(camera.version).toBe(before);
  });
});
