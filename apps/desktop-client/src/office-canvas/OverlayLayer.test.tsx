// @vitest-environment jsdom
// Names, chips and questions as they are on the page (plan P3.6): what they are called, in which
// order the keyboard reaches them, and what is written when the camera or somebody moves.

import { cleanup, render } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import { createStore, produce, reconcile } from 'solid-js/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deskOrder, type OfficeData } from '../data/state';
import { STATUS, statusVar } from '../design/status';
import type { Agent } from '../protocol';
import { shortRole, tintInk } from '../stores/selectors';
import { Camera } from './camera';
import { OFFICE_SCENES, officeScene, type OfficeScene } from './fixtures';
import { floorModel, type FloorPerspective } from './floorModel';
import { OverlayLayer, type OverlayHandle } from './OverlayLayer';
import { consultLine, headOf, hireAt, layerStyle, levelOf, nameAt, spotAt, spotsOf } from './overlayModel';
import type { Walker } from './pathfinding/walker';
import { PERSPECTIVES } from './perspective';
import { PLAN, planHireAt, planSpotAt, queueAt, tokenBoxes, wingNames, WORDS_FROM } from './planView';
import type { Pt } from './projection';
import { FakeResizeObserver } from './testingDom';

const NOW = Date.UTC(2026, 0, 5, 9);
const STAGE = [934, 624] as const;

/** Recorded from the Phase 2 floor: what its buttons were called after seven minutes of each scene. */
const PHASE_2: Record<OfficeScene, string[]> = {
  kickoff: [
    'Nora, Analyst, Idle. Free · idle 7 min. Show in the inspector',
    'Omar, Architect, Idle. Free · idle 7 min. Show in the inspector',
    'Lena, UI/UX, Idle. Free · idle 7 min. Show in the inspector',
    'Kai, Frontend, Idle. Free · idle 7 min. Show in the inspector',
    'Ravi, Backend, Idle. Free · idle 7 min. Show in the inspector',
    'Mia, QA Tester, Idle. Free · idle 7 min. Show in the inspector',
    'Sam, Scrum Master, Idle. Watching 0 tasks. Show in the inspector',
    'Hire someone for open desk A4',
    'Hire someone for open desk E1',
    'Hire someone for open desk B4',
    'Hire someone for open desk E2',
    'Your desk',
    'Sprint board',
    'Library',
    'Sandbox · 0 of 2 busy',
  ],
  live: [
    'Nora, Analyst, Idle. Free · idle 7 min. Show in the inspector',
    'Omar Working on TSK-8, Architect, Working. TSK-8 · Task 8. Show in the inspector',
    'Lena, UI/UX, Idle. Free · idle 7 min. Show in the inspector',
    'Theo Benched, Docs, Paused. Benched by you. Show in the inspector',
    'Kai Working on TSK-7, Frontend, Working. TSK-7 · Task 7. Show in the inspector',
    'Ravi TSK-11 needs you, Backend, Needs you. TSK-11 · blocked. Show in the inspector',
    'Mia Bug report · TSK-11 → Ravi, QA Tester, Working. Bug report · TSK-11 → Ravi. Show in the inspector',
    'Sara Waiting on TSK-11, Security, Waiting. Waiting on TSK-11. Show in the inspector',
    'Sam Watching the board, Scrum Master, Working. Watching 11 tasks. Show in the inspector',
    'Hire someone for open desk E1',
    'Hire someone for open desk E2',
    'Your desk',
    'Sprint board',
    'Library',
    'Sandbox · 1 of 2 busy',
  ],
  tap: [
    'Nora, Analyst, Idle. Free · idle 7 min. Show in the inspector',
    'Omar Working on TSK-8, Architect, Working. TSK-8 · Task 8. Show in the inspector',
    'Lena, UI/UX, Idle. Free · idle 7 min. Show in the inspector',
    'Theo Benched, Docs, Paused. Benched by you. Show in the inspector',
    'Kai Paused for you, Frontend, Waiting. Paused · waiting for you. Show in the inspector',
    'Ravi TSK-11 needs you, Backend, Needs you. TSK-11 · blocked. Show in the inspector',
    'Mia Bug report · TSK-11 → Ravi, QA Tester, Working. Bug report · TSK-11 → Ravi. Show in the inspector',
    'Sara Waiting on TSK-11, Security, Waiting. Waiting on TSK-11. Show in the inspector',
    'Sam Watching the board, Scrum Master, Working. Watching 11 tasks. Show in the inspector',
    'Hire someone for open desk E1',
    'Hire someone for open desk E2',
    'Your desk',
    'Sprint board',
    'Library',
    'Sandbox · 1 of 2 busy',
  ],
  frozen: [
    'Nora Paused · budget cap, Analyst, Paused. Paused at the budget cap. Show in the inspector',
    'Omar Paused · budget cap, Architect, Paused. Paused at the budget cap. Show in the inspector',
    'Lena Paused · budget cap, UI/UX, Paused. Paused at the budget cap. Show in the inspector',
    'Theo Paused · budget cap, Docs, Paused. Paused at the budget cap. Show in the inspector',
    'Kai Paused · budget cap, Frontend, Paused. Paused at the budget cap. Show in the inspector',
    'Ravi Paused · budget cap, Backend, Paused. Paused at the budget cap. Show in the inspector',
    'Mia Paused · budget cap, QA Tester, Paused. Paused at the budget cap. Show in the inspector',
    'Sara Paused · budget cap, Security, Paused. Paused at the budget cap. Show in the inspector',
    'Sam Paused · budget cap, Scrum Master, Paused. Paused · budget cap. Show in the inspector',
    'Hire someone for open desk E1',
    'Hire someone for open desk E2',
    'Your desk',
    'Sprint board',
    'Library',
    'Sandbox · 0 of 2 busy',
  ],
  done: [
    'Nora, Analyst, Idle. Free · idle 7 min. Show in the inspector',
    'Omar, Architect, Idle. Free · idle 7 min. Show in the inspector',
    'Lena, UI/UX, Idle. Free · idle 7 min. Show in the inspector',
    'Theo Benched, Docs, Paused. Benched by you. Show in the inspector',
    'Kai, Frontend, Idle. Free · idle 7 min. Show in the inspector',
    'Ravi, Backend, Idle. Free · idle 7 min. Show in the inspector',
    'Mia, QA Tester, Idle. Free · idle 7 min. Show in the inspector',
    'Sara, Security, Idle. Free · idle 7 min. Show in the inspector',
    'Sam, Scrum Master, Idle. Watching 0 tasks. Show in the inspector',
    'Hire someone for open desk E1',
    'Hire someone for open desk E2',
    'Your desk',
    'Sprint board',
    'Library',
    'Sandbox · 0 of 2 busy',
  ],
};

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
});
afterEach(() => {
  cleanup();
  expect(FakeResizeObserver.watched()).toBe(0);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** What a button is called: its text, but not what is hidden from whoever does not see it. */
function nameOf(button: Element): string {
  const copy = button.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return (copy.textContent ?? '').replace(/\s+/g, ' ').replace(/ ,/g, ',').trim();
}

/** The layer over an office that is given as a value, as on the dev page, or as the app's store. */
function show(office: () => OfficeData, first: FloorPerspective = 'iso') {
  const [perspective, setPerspective] = createSignal(first);
  const camera = new Camera();
  /** The camera has the floor as it is. */
  const aim = () => {
    const { projection, bounds } = PERSPECTIVES[perspective()];
    camera.setFloor(bounds(office().layout.tiles_w, 13), 0, projection);
  };
  aim();
  camera.resize(...STAGE);
  const [selected, select] = createSignal<string | null>(null);
  const [now, setNow] = createSignal(NOW);
  const walkers = new Map<string, Walker>();
  /** Whom the layer has asked for. */
  const lookedFor = new Set<string>();
  const asked: string[] = [];
  let overlay!: OverlayHandle;
  const model = () => floorModel(office(), { mode: 'day', perspective: perspective(), selectedId: selected(), reducedMotion: false });
  const { container } = render(() => (
    <OverlayLayer
      data={office()}
      model={model()}
      camera={camera}
      walker={(id) => {
        lookedFor.add(id);
        return walkers.get(id);
      }}
      now={now()}
      onPick={(id) => asked.push(`pick ${id}`)}
      onHire={(desk) => asked.push(`hire ${desk}`)}
      onHotspot={(spot) => asked.push(`open ${spot.route}`)}
      ref={(handle) => (overlay = handle)}
    />
  ));
  overlay.follow();
  /** Shows the office from somewhere else, or as large as it is now. */
  const turn = (next: FloorPerspective) => {
    setPerspective(next);
    aim();
    overlay.follow();
  };
  const layer = container.querySelector<HTMLElement>('.floor-overlay')!;
  const buttons = () => [...layer.querySelectorAll('button')];
  const button = (name: string) => {
    const found = buttons().filter((b) => nameOf(b).startsWith(name));
    if (found.length !== 1) throw new Error(`${found.length} buttons begin with “${name}”: ${buttons().map(nameOf).join(' | ')}`);
    return found[0];
  };
  const place = (point: Pt) => point.map((v) => `${+(v * camera.base).toFixed(1)}px`).join(' ');
  /** Where somebody's name hangs. */
  const nameOver = (name: string) => {
    const { e, f } = matrixOf(button(name).parentElement!);
    return `${e}px ${f}px`;
  };
  return { camera, overlay, layer, buttons, button, place, nameOver, model, select, setNow, walkers, lookedFor, asked, turn };
}

/** Whether these are the very same elements, in the same order. */
const same = (a: readonly Element[], b: readonly Element[]) => a.length === b.length && a.every((el, i) => el === b[i]);

/** How far an element is moved by its transform, which jsdom does not read. */
function matrixOf(el: HTMLElement): { e: number; f: number } {
  const [, e, f] = /^translate\((-?[\d.]+)px, (-?[\d.]+)px\)$/.exec(el.style.transform) ?? [];
  return { e: Number(e), f: Number(f) };
}

/** A colour as jsdom gives it back. */
const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;

/** Somebody on their way. */
const onTheWay = (office: OfficeData, over: Partial<Walker> = {}) => ({ walk: office.walks[0], phase: 'out', x: 9.2, y: 11.05, away: 1, ...over }) as Walker;

/** Everything that is written to the page while `act` runs, as "attribute of element". */
function written(within: Element, act: () => void): string[] {
  const observer = new MutationObserver(() => {});
  observer.observe(within, { subtree: true, attributes: true, childList: true, characterData: true });
  act();
  const records = observer.takeRecords();
  observer.disconnect();
  return records.map((r) => `${r.attributeName ?? r.type} of ${(r.target as Element).className || r.target.nodeName}`);
}

describe('names and chips', () => {
  it.each(OFFICE_SCENES)('are called what they were called on the Phase 2 floor: %s', (scene) => {
    const { buttons, setNow, select } = show(() => officeScene(scene, 8, NOW));
    setNow(NOW + 7 * 60_000);
    select('kai');
    expect(buttons().map(nameOf).sort()).toEqual(PHASE_2[scene].sort());
  });

  it('come in the order of the desks, then whoever has none, then the places of the office', () => {
    const office = officeScene('live', 16, NOW);
    // The office lists desks and people in any order.
    office.layout.desk_slots.reverse();
    office.agents = Object.fromEntries(Object.entries(office.agents).reverse());
    const { buttons } = show(() => office);
    const desks = [...office.layout.desk_slots].sort((a, b) => deskOrder(a.id) - deskOrder(b.id));
    expect(desks.map((d) => d.id).slice(0, 10)).toEqual(['A1', 'A2', 'A3', 'A4', 'B1', 'B2', 'B3', 'B4', 'E1', 'E2']);
    expect(buttons().map((b) => nameOf(b).split(',')[0].split(' ')[0])).toEqual([
      ...desks.map((d) => (d.agent_id ? office.agents[d.agent_id].name : 'Hire')),
      ...['Sam', 'Your', 'Sprint', 'Library', 'Sandbox'],
    ]);
    // The Tab key takes them as they come.
    expect(buttons().filter((b) => b.tabIndex !== 0 || b.type !== 'button')).toEqual([]);
  });

  // Plan P3.8: the desk of a new colleague fades in, and so does their name.
  it('come in with somebody who was just hired, and with nobody else', () => {
    vi.spyOn(Date, 'now').mockImplementation(() => NOW);
    const team = (...hires: number[]) => officeScene('done', 8, NOW, hires);
    const [office, setOffice] = createSignal(team(NOW));
    const { layer, button } = show(office);
    const comingIn = () => [...layer.querySelectorAll('[data-new]')].map(nameOf).map((name) => name.split(',')[0]);
    // Whoever is there when the layer comes, is there.
    expect([comingIn(), button('Ana').isConnected]).toEqual([[], true]);
    // Out of touch for a minute: Ben was hired in the meantime, and Chloe only now.
    setOffice(team(NOW, NOW - 60_000, NOW - 40));
    expect([comingIn(), button('Ben').isConnected]).toEqual([['Chloe'], true]);
    // Her name comes in once, whatever changes later.
    const before = button('Chloe');
    setOffice(team(NOW, NOW - 60_000, NOW - 40, NOW));
    expect([button('Chloe'), comingIn()]).toEqual([before, ['Chloe', 'Diego']]);
  });

  it('pick, hire and open', () => {
    const { button, asked } = show(() => officeScene('kickoff', 8, NOW));
    for (const name of ['Kai', 'Hire someone for open desk B4', 'Sandbox', 'Your desk', 'Sprint board', 'Library']) button(name).click();
    expect(asked).toEqual(['pick kai', 'hire B4', 'open /settings#sandbox', 'open /desk', 'open /board', 'open /library']);
  });

  it('show who is selected, with their role, above everybody else', () => {
    const { button, buttons, layer, select } = show(() => officeScene('live', 8, NOW));
    const pressed = () => {
      const found = buttons().filter((b) => b.getAttribute('aria-pressed') === 'true');
      expect([...layer.querySelectorAll('[data-selected]')]).toEqual(found.map((b) => b.parentElement));
      return found;
    };
    const kai = button('Kai');
    expect([pressed(), kai.querySelector('.floor-name__text')?.textContent]).toEqual([[], 'Kai']);
    select('kai');
    expect([pressed(), kai.querySelector('.floor-name__text')?.textContent]).toEqual([[kai], 'Kai · Frontend']);
    // Once is enough for whoever hears it.
    expect(nameOf(kai).match(/Frontend/g)).toHaveLength(1);
    select(null);
    expect([pressed(), kai.querySelector('.floor-name__text')?.textContent]).toEqual([[], 'Kai']);
  });

  it('keep their places, their buttons and the focus while the office changes around them', () => {
    const [office, setOffice] = createStore(officeScene('live', 8, NOW));
    const { buttons, button, place, nameOver, model } = show(() => office);
    const before = buttons();
    button('Kai').focus();
    // An event, a second later, and a full snapshot, which brings everything as new objects.
    setOffice(produce((d) => Object.assign(d.agents.kai, { state: 'BLOCKED', status_bubble: 'TSK-7 needs you' } satisfies Partial<Agent>)));
    expect(nameOf(button('Kai'))).toBe('Kai TSK-7 needs you, Frontend, Needs you. TSK-7 · blocked. Show in the inspector');
    setOffice(reconcile(officeScene('tap', 8, NOW), { key: 'id', merge: false }));
    expect(nameOf(button('Kai'))).toBe('Kai Paused for you, Frontend, Waiting. Paused · waiting for you. Show in the inspector');
    expect(same(buttons(), before)).toBe(true);
    expect(document.activeElement).toBe(button('Kai'));
    const kai = model().people.find((p) => p.id === 'kai')!;
    expect(nameOver('Kai')).toBe(place(nameAt(headOf(kai, undefined))));
  });

  // An element that is taken out of the page and put back loses the focus, and nobody hears of it.
  it.each(['iso', 'plan'] as const)('keep the focus whatever comes and goes around them at once: %s', (perspective) => {
    const full = officeScene('live', 8, NOW);
    const without = (...ids: string[]) => ({
      ...full,
      layout: { ...full.layout, desk_slots: full.layout.desk_slots.map((s) => (ids.includes(s.agent_id ?? '') ? { ...s, agent_id: null } : s)) },
      agents: Object.fromEntries(Object.entries(full.agents).filter(([id]) => !ids.includes(id))),
    });
    const [office, setOffice] = createSignal<OfficeData>(full);
    const { button, buttons, walkers, overlay, layer } = show(office, perspective);
    // Whoever is alone between two others, and each of two neighbours.
    const others = { Omar: ['nora', 'lena'], Kai: ['theo', 'ravi'], Ravi: ['kai', 'mia'], Mia: ['ravi', 'sara'] };
    for (const [name, around] of Object.entries(others)) {
      const el = button(name);
      el.focus();
      const steps: [string, () => void][] = [
        ['they go', () => setOffice(without(...around))],
        ['they come', () => setOffice(full)],
        ['their tasks go', () => setOffice({ ...full, tasks: {} })],
        ['their tasks come', () => setOffice(full)],
        ['all set out', () => ['omar', 'lena', 'kai', 'ravi', 'mia'].forEach((id) => walkers.set(id, onTheWay(full, { walk: { ...full.walks[0], agentId: id } })))],
        ['all are back', () => walkers.clear()],
      ];
      for (const [what, step] of steps) {
        const moved = new MutationObserver(() => {});
        moved.observe(layer, { subtree: true, childList: true });
        step();
        overlay.follow();
        const out = moved.takeRecords().flatMap((r) => [...r.removedNodes]);
        moved.disconnect();
        expect([name, what, document.activeElement === el, out.filter((node) => node.isConnected)]).toEqual([name, what, true, []]);
      }
    }
    expect(buttons()).toHaveLength(15);
  });

  it.each(['iso', 'plan'] as const)('hand the focus on when somebody is hired for a desk or leaves it: %s', (perspective) => {
    const empty = officeScene('kickoff', 8, NOW);
    const full = officeScene('done', 8, NOW);
    const [office, setOffice] = createSignal(empty);
    const { button, buttons } = show(office, perspective);
    const openDesk = perspective === 'iso' ? 'Hire someone for open desk A4' : 'Open desk A4';
    button(openDesk).focus();
    setOffice(full);
    expect(document.activeElement).toBe(button('Theo'));
    setOffice(empty);
    expect(document.activeElement).toBe(button(openDesk));
    // Whoever has no focus does not take it, and what is gone takes it along.
    button('Kai').focus();
    setOffice(full);
    expect(document.activeElement).toBe(button('Kai'));
    setOffice({ ...full, layout: { ...full.layout, desk_slots: full.layout.desk_slots.filter((s) => s.id !== 'B1') } });
    expect(buttons().map(nameOf).filter((name) => name.startsWith('Kai'))).toEqual([]);
    expect(document.activeElement).toBe(document.body);
  });
});

describe('the layer', () => {
  it('hangs everything at its place at zoom 1', () => {
    const office = officeScene('kickoff', 8, NOW);
    const { button, place, nameOver, model } = show(() => office);
    for (const person of model().people) expect(nameOver(office.agents[person.id].name)).toBe(place(nameAt(headOf(person, undefined))));
    for (const desk of model().desks.filter((d) => d.state === null)) expect(button(`Hire someone for open desk ${desk.id}`).style.translate).toBe(place(hireAt(desk)));
    for (const spot of spotsOf(office.layout.hotspots)) expect(button(spot.label).style.translate).toBe(place(spotAt(spot)));
  });

  it.each(['iso', 'plan'] as const)('moves with the camera by a single write, however much is in it: %s', (perspective) => {
    const { camera, overlay, layer } = show(() => officeScene('live', 32, NOW), perspective);
    const moves = [() => camera.zoomTo(1.2), () => camera.panBy(-40, 12), () => camera.zoomBy(1.1, 100, 500), () => camera.reveal(0, 0, 50, 50)];
    for (const move of moves) {
      // The first of them ends at another level. That is an attribute of its own.
      move();
      overlay.follow();
      // The page writes the depth with its unit, and six digits of each number.
      const written6 = (style: string) => style.replace(/-?\d+\.\d+/g, (v) => String(+Number(v).toPrecision(6)));
      expect(layer.getAttribute('style')).toBe(written6(layerStyle(camera).replace(', 0)', ', 0px)')));
      camera.panBy(-3, 2);
      expect(written(layer, overlay.follow)).toEqual(['style of floor-overlay']);
    }
    // Nothing moved: nothing is written.
    expect(written(layer, overlay.follow)).toEqual([]);
  });

  it('puts its things elsewhere only when the stage changes its size', () => {
    const { camera, overlay, layer, place, nameOver, model } = show(() => officeScene('live', 8, NOW));
    camera.resize(700, 500);
    const writes = written(layer, overlay.follow).filter((w) => w.startsWith('style'));
    expect(writes).toHaveLength(1 + layer.querySelectorAll('button, .floor-question').length);
    const kai = model().people.find((p) => p.id === 'kai')!;
    expect(nameOver('Kai')).toBe(place(nameAt(headOf(kai, undefined))));
  });

  it('switches between names, tokens and dots with the zoom, on the same buttons', () => {
    const { camera, overlay, layer, buttons, button } = show(() => officeScene('live', 8, NOW));
    const before = buttons();
    button('Kai').focus();
    for (const [zoom, level] of [[0.75, 'tag'], [0.74, 'token'], [0.5, 'token'], [1.5, 'tag']] as const) {
      camera.zoomTo(zoom);
      overlay.follow();
      expect([layer.dataset.level, camera.zoom]).toEqual([level, zoom]);
      expect(same(buttons(), before)).toBe(true);
      expect(document.activeElement).toBe(button('Kai'));
    }
    // Only a large office fits below 50%.
    const large = show(() => officeScene('live', 32, NOW));
    expect([large.camera.zoom < 0.5, large.layer.dataset.level]).toEqual([true, 'dot']);
  });

  it('parts the two chips on the wall when the floor is small', () => {
    const { camera, overlay, layer } = show(() => officeScene('live', 8, NOW));
    expect(layer.dataset.tight).toBeUndefined();
    camera.resize(620, 420);
    overlay.follow();
    expect([camera.zoom, layer.dataset.tight]).toEqual([1, 'true']);
    camera.zoomTo(1.5);
    overlay.follow();
    expect(layer.dataset.tight).toBeUndefined();
  });

  it('puts a name away with Esc until the pointer or the focus comes to one again', () => {
    const { layer, button } = show(() => officeScene('live', 32, NOW));
    const press = (key: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key }));
    press('a');
    expect(layer.dataset.hushed).toBeUndefined();
    press('Escape');
    expect(layer.dataset.hushed).toBe('true');
    button('Omar').focus();
    expect(layer.dataset.hushed).toBeUndefined();
    press('Escape');
    button('Omar').dispatchEvent(new MouseEvent('mouseenter'));
    expect(layer.dataset.hushed).toBeUndefined();
  });

  it('forgets whoever has left', () => {
    const office = officeScene('live', 8, NOW);
    const [data, setData] = createSignal(office);
    const { overlay, lookedFor, button } = show(data);
    const kai = button('Kai');
    const measured = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);
    const asks = () => {
      lookedFor.clear();
      measured.mockClear();
      overlay.follow();
      FakeResizeObserver.report();
      return [lookedFor.has('kai'), measured.mock.contexts.includes(kai)];
    };
    expect(asks()).toEqual([true, true]);
    setData({ ...office, consults: {}, agents: { ...office.agents, kai: { ...office.agents.kai, dismissed_at: NOW } } });
    expect(asks()).toEqual([false, false]);
  });

  it('listens to nothing once it is gone', () => {
    const [on, off] = [vi.spyOn(document, 'addEventListener'), vi.spyOn(document, 'removeEventListener')];
    show(() => officeScene('live', 8, NOW));
    cleanup();
    const keys = (calls: unknown[][]) => calls.filter(([type]) => type === 'keydown').map(([, listener]) => listener);
    expect(keys(on.mock.calls)).toHaveLength(1);
    expect(keys(off.mock.calls)).toEqual(keys(on.mock.calls));
  });
});

describe('somebody on their way', () => {
  it('has their name over them, and it says whom they are going to see', () => {
    const office = officeScene('live', 8, NOW);
    const { walkers, overlay, layer, button, buttons, place, nameOver, model } = show(() => office);
    const mia = button('Mia');
    const person = model().people.find((p) => p.id === 'mia')!;
    const text = () => mia.querySelector('.floor-name__text')?.textContent;
    const bubble = () => mia.querySelector('.floor-name__bubble')?.textContent;
    expect([text(), bubble()]).toEqual(['Mia', 'Bug report · TSK-11 → Ravi']);

    walkers.set('mia', onTheWay(office));
    overlay.follow();
    expect([text(), bubble()]).toEqual(['Mia → Ravi', undefined]);
    expect(nameOf(mia)).toBe('Mia → Ravi, QA Tester, Working. Bug report · TSK-11 → Ravi. Show in the inspector');
    expect(nameOver('Mia')).toBe(place(nameAt(headOf(person, walkers.get('mia')))));

    // The next step moves her name and nothing else. What moves it has no other style of its own,
    // so the browser need not look at one.
    walkers.set('mia', onTheWay(office, { x: 8.7 }));
    expect(written(layer, overlay.follow)).toEqual(['style of floor-person']);
    expect(nameOver('Mia')).toBe(place(nameAt(headOf(person, walkers.get('mia')))));
    expect([...mia.parentElement!.style]).toEqual(['transform']);

    walkers.set('mia', onTheWay(office, { phase: 'home' }));
    overlay.follow();
    expect([text(), bubble()]).toEqual(['Mia', undefined]);

    walkers.delete('mia');
    overlay.follow();
    expect(nameOver('Mia')).toBe(place(nameAt(headOf(person, undefined))));
    expect([text(), bubble()]).toEqual(['Mia', 'Bug report · TSK-11 → Ravi']);
    expect(written(layer, overlay.follow)).toEqual([]);
    expect(buttons()).toContain(mia);
  });

  it('shows their role instead once they are selected', () => {
    const office = officeScene('live', 8, NOW);
    const { walkers, overlay, button, select } = show(() => office);
    walkers.set('mia', onTheWay(office));
    overlay.follow();
    select('mia');
    expect(button('Mia').querySelector('.floor-name__text')?.textContent).toBe('Mia · QA Tester');
    expect(button('Mia').querySelector('.floor-name__bubble')?.textContent).toBe('Bug report · TSK-11 → Ravi');
  });

  it('has a layer to themselves for as long as they walk', () => {
    const office = officeScene('live', 8, NOW);
    const { walkers, overlay, layer } = show(() => office);
    const moving = () => [...layer.querySelectorAll('[data-walking]')].map((el) => /^\w+/.exec(nameOf(el))![0]);
    const seen = (['waiting', 'out', 'burst', 'pause', 'home', 'stopped'] as const).map((phase) => {
      walkers.set('mia', onTheWay(office, { phase }));
      overlay.follow();
      return moving();
    });
    expect(seen).toEqual([[], ['Mia'], ['Mia'], ['Mia'], ['Mia'], []]);
    walkers.delete('mia');
    overlay.follow();
    expect(moving()).toEqual([]);
  });

  it('is still over their own head when the window changes its size', () => {
    const office = officeScene('live', 8, NOW);
    const { walkers, overlay, camera, place, nameOver, model } = show(() => office);
    walkers.set('mia', onTheWay(office));
    overlay.follow();
    camera.resize(700, 500);
    overlay.follow();
    const person = model().people.find((p) => p.id === 'mia')!;
    expect(nameOver('Mia')).toBe(place(nameAt(headOf(person, walkers.get('mia')))));
  });
});

// Plan P3.11: the tokens, desks and cards of the Floor artboard. Acceptance of #12: "Toggling Iso ↔
// Plan switches instantaneously with zero lost selections, walks, or state."
describe('over the plan of the office', () => {
  it.each(OFFICE_SCENES)('are the same buttons in the same order, which say the same, and keep the focus: %s', (scene) => {
    const { buttons, layer, setNow, select, turn } = show(() => officeScene(scene, 8, NOW));
    setNow(NOW + 7 * 60_000);
    select('kai');
    const [before, names] = [buttons(), buttons().map(nameOf)];
    for (const button of before) {
      button.focus();
      turn('plan');
      expect([same(buttons(), before), document.activeElement === button, layer.dataset.view]).toEqual([true, true, 'plan']);
      // What somebody is doing is in the second half of each name, too.
      expect(buttons().map(nameOf)).toEqual(
        names.map((name) => name.replace(/^(\w+) [^,]*(?=, .* Show in the inspector$)/, '$1').replace(/^Hire someone for open desk (\w+)$/, 'Open desk $1, hire someone for it')),
      );
      expect(buttons().filter((b) => b.getAttribute('aria-pressed') === 'true').map(nameOf)).toEqual([expect.stringMatching(/^Kai, Frontend, /)]);
      turn('iso');
      expect([same(buttons(), before), document.activeElement === button, layer.dataset.view]).toEqual([true, true, 'iso']);
    }
    expect(buttons().map(nameOf)).toEqual(names);
  });

  it('are tokens where people are, in the colour of their state, with their names', () => {
    const office = officeScene('live', 16, NOW);
    const { button, layer, place, nameOver, model, turn } = show(() => office, 'plan');
    const { people, desks } = model();
    expect(people).toHaveLength(17);
    for (const { id, state, at } of people) {
      const { name, avatar_tint } = office.agents[id];
      const token = button(name);
      expect([name, nameOver(name), token.className, token.dataset.state]).toEqual([name, place(PLAN.project(at.x, at.y)), 'floor-token', state]);
      expect(token.style.getPropertyValue('--floor-ring')).toBe(statusVar(state));
      const disc = token.querySelector<HTMLElement>('.floor-token__disc')!;
      expect([disc.textContent, disc.style.background, disc.style.color]).toEqual([name[0], rgb(avatar_tint), rgb(tintInk(avatar_tint))]);
      const [circle, glyph] = token.querySelectorAll('.floor-token__face svg > *');
      expect([circle.getAttribute('fill'), glyph.getAttribute('d')]).toEqual([statusVar(state), STATUS[state].glyph]);
      expect(token.querySelector('.floor-token__name')!.textContent).toBe(`${name} ${shortRole(office.agents[id])}`);
      expect(token.parentElement!.dataset.standing).toBe(id === 'sam' ? 'true' : undefined);
    }
    const open = desks.filter((d) => d.state === null);
    expect(open).toHaveLength(2);
    for (const desk of open) expect([button(`Open desk ${desk.id}`).className, button(`Open desk ${desk.id}`).style.translate]).toEqual(['floor-open', place(planHireAt(desk))]);
    const you = button('Your desk');
    expect([you.className, you.querySelector('.floor-token__disc')!.textContent, you.querySelector('.floor-token__name')!.textContent]).toEqual(['floor-token floor-token--you', 'You', 'Your desk']);
    for (const spot of spotsOf(office.layout.hotspots)) {
      const { className, style, dataset } = button(spot.label);
      expect([spot.kind, className.split(' ')[0], style.translate]).toEqual([dataset.kind, spot.kind === 'YOUR_DESK' ? 'floor-token' : 'floor-chip', place(planSpotAt(spot))]);
    }
    // The room has nothing of all this.
    turn('iso');
    expect(layer.querySelectorAll('[class*="floor-token"], .floor-open, .floor-queue, .floor-wing')).toHaveLength(0);
  });

  it('pick, hire and open as they do in the room', () => {
    const { button, asked } = show(() => officeScene('kickoff', 8, NOW), 'plan');
    for (const name of ['Kai', 'Open desk B4', 'Sandbox', 'Your desk', 'Sprint board', 'Library']) button(name).click();
    expect(asked).toEqual(['pick kai', 'hire B4', 'open /settings#sandbox', 'open /desk', 'open /board', 'open /library']);
  });

  it('show what somebody carries in place of their name, which stays where they belong', () => {
    const office = officeScene('live', 8, NOW);
    const { walkers, overlay, layer, button, place, nameOver, turn } = show(() => office, 'plan');
    const mia = button('Mia');
    const all = () => {
      const card = mia.querySelector('.floor-token__card');
      const seats = [...layer.querySelectorAll<HTMLElement>('.floor-seat')].map((seat) => [seat.style.translate, seat.textContent]);
      return [card && card.textContent, mia.parentElement!.dataset.card, seats];
    };
    const { x, y } = office.layout.desk_slots.find((s) => s.agent_id === 'mia')!.seat;
    const seat = place(PLAN.project(x, y));
    expect(all()).toEqual([null, undefined, []]);

    walkers.set('mia', onTheWay(office));
    overlay.follow();
    expect(all()).toEqual(['Bug report TSK-11 → Ravi', 'right', [[seat, 'Mia away from desk']]]);
    expect(nameOver('Mia')).toBe(place(PLAN.project(9.2, 11.05)));
    expect(mia.querySelector<SVGElement>('.floor-token__card svg')!.style.stroke).toBe('var(--error-ink)');
    // What the card says is part of her button. The empty seat is only there to be seen.
    expect(nameOf(mia)).toBe('Mia Bug report TSK-11 → Ravi, QA Tester, Working. Bug report · TSK-11 → Ravi. Show in the inspector');
    expect(layer.querySelector('.floor-seat')!.getAttribute('aria-hidden')).toBe('true');

    // A step moves her token and nothing else.
    walkers.set('mia', onTheWay(office, { x: 9.4 }));
    expect(written(layer, overlay.follow)).toEqual(['style of floor-person']);
    // There is no room for the card before the east wall.
    for (const [x, side] of [[16, 'left'], [17.5, 'left'], [8, 'right'], [1, 'right']] as const) {
      walkers.set('mia', onTheWay(office, { x }));
      overlay.follow();
      expect([x, mia.parentElement!.dataset.card]).toEqual([x, side]);
    }
    walkers.set('mia', onTheWay(office, { phase: 'home' }));
    overlay.follow();
    expect(all()).toEqual([null, undefined, [[seat, '']]]);
    // The room has none of this.
    turn('iso');
    expect(all()).toEqual([null, undefined, []]);
    turn('plan');
    walkers.delete('mia');
    overlay.follow();
    expect(all()).toEqual([null, undefined, []]);
  });

  it('leave a place at the board, too', () => {
    const office = officeScene('live', 8, NOW);
    const { walkers, overlay, layer, button, place } = show(() => office, 'plan');
    const walk = { ...office.walks[0], agentId: 'sam', toAgentId: null, label: 'Escalation · TSK-11', escalation: true };
    walkers.set('sam', { ...onTheWay(office), walk });
    overlay.follow();
    const seat = layer.querySelector<HTMLElement>('.floor-seat')!;
    const { x, y } = office.layout.board_station;
    expect([seat.textContent, seat.style.translate]).toEqual(['Sam away from the board', place(PLAN.project(x, y))]);
    expect(button('Sam').querySelector('.floor-token__card')!.textContent).toBe('Escalation TSK-11');
    expect(button('Sam').querySelector<SVGElement>('.floor-token__card svg')!.style.stroke).toBe('var(--decision-ink)');
  });

  it('fade from one place to another when nobody walks, which in the room is a matter of the canvas', () => {
    const office = officeScene('live', 8, NOW);
    const { walkers, overlay, button, turn, place, nameOver } = show(() => office, 'plan');
    const { x, y } = office.layout.desk_slots.find((s) => s.agent_id === 'mia')!.seat;
    const [here, there] = [place(PLAN.project(x, y)), place(PLAN.project(9.2, 11.05))];
    const strength = () => {
      const { opacity } = button('Mia').parentElement!.style;
      return opacity === '' ? 1 : Number(opacity);
    };
    for (const [away, at, strong] of [[0, here, 1], [0.25, here, 0.5], [0.499, here, 0.002], [0.5, there, 0], [0.75, there, 0.5], [1, there, 1]] as const) {
      walkers.set('mia', onTheWay(office, { phase: 'burst', away }));
      overlay.follow();
      expect([away, nameOver('Mia'), strength()]).toEqual([away, at, strong]);
    }
    walkers.set('mia', onTheWay(office, { phase: 'burst', away: 0.75 }));
    overlay.follow();
    turn('iso');
    expect(strength()).toBe(1);
    turn('plan');
    expect(strength()).toBe(0.5);
    walkers.delete('mia');
    overlay.follow();
    expect(strength()).toBe(1);
  });

  it('count the tasks that wait on a desk', () => {
    const [office, setOffice] = createStore(officeScene('live', 8, NOW));
    const { layer, model, place, turn } = show(() => office, 'plan');
    const badges = () => [...layer.querySelectorAll<HTMLElement>('.floor-queue')].map((el) => [el.getAttribute('role'), el.getAttribute('aria-label'), el.textContent, el.style.translate]);
    const badge = (desk: string, count: string, whose: string) => ['img', `${count} waiting for ${whose}`, count.split(' ')[0], place(queueAt(model().desks.find((d) => d.id === desk)!))];
    expect(badges()).toEqual([badge('A2', '1 task', 'Omar'), badge('B1', '1 task', 'Kai'), badge('B2', '3 tasks', 'Ravi')]);
    const [first] = layer.querySelectorAll('.floor-queue');
    setOffice(produce((d) => Object.values(d.tasks).filter((t) => t.status === 'DONE').slice(0, 2).forEach((t) => Object.assign(t, { status: 'READY', assigned_agent_id: 'omar' }))));
    expect([badges()[0], layer.querySelector('.floor-queue') === first]).toEqual([badge('A2', '3 tasks', 'Omar'), true]);
    setOffice(produce((d) => Object.values(d.tasks).filter((t) => t.assigned_agent_id === 'ravi').forEach((t) => (t.status = 'DONE'))));
    expect(badges().map((b) => b[1])).toEqual(['3 tasks waiting for Omar', '1 task waiting for Kai']);
    turn('iso');
    expect(badges()).toEqual([]);
  });

  it('come after the names of the wings, the one to come among them', () => {
    const [office, setOffice] = createSignal(officeScene('live', 8, NOW));
    const { layer, place, turn } = show(office, 'plan');
    const wings = () => [...layer.children].filter((el): el is HTMLElement => el.classList.contains('floor-wing'));
    const all = () => wings().map((el) => ({ name: el.textContent, coming: el.dataset.coming === 'true', at: el.style.translate, width: Number(el.style.getPropertyValue('--floor-room')) }));
    for (const staff of [8, 16, 32]) {
      setOffice(officeScene('live', staff, NOW));
      turn('plan');
      expect(all()).toEqual(wingNames(office().layout).map((wing) => ({ ...wing, at: place(wing.at) })));
      expect(wings().map((el) => el.textContent)).toEqual([...['Wing 1', 'Wing 2', 'Wing 3'].slice(0, staff / 8 - 1), 'Expansion wing']);
      expect(same(wings(), [...layer.children].slice(0, staff / 8))).toBe(true);
    }
    turn('iso');
    expect(wings()).toEqual([]);
  });

  it('say "Open desk" as long as an open desk has room for that', () => {
    const { camera, overlay, layer, turn } = show(() => officeScene('live', 8, NOW), 'plan');
    const { w } = PERSPECTIVES.plan.bounds(18, 13);
    for (const [scale, tight] of [[WORDS_FROM + 0.01, undefined], [WORDS_FROM - 0.01, 'true']] as const) {
      camera.resize(scale * w, 2000);
      overlay.follow();
      expect([camera.scale, layer.dataset.tight]).toEqual([expect.closeTo(scale, 9), tight]);
    }
    // On such a stage the chips of the room have more of it.
    camera.resize(934, 624);
    turn('iso');
    expect(layer.dataset.tight).toBeUndefined();
  });

  it('have a question between two tokens, over no name', () => {
    const office = officeScene('live', 8, NOW);
    const { camera, layer, model, turn, walkers, overlay } = show(() => office, 'plan');
    const bubble = layer.querySelector<HTMLElement>('.floor-question')!;
    const middle = () => bubble.style.translate.split(' ').map((v) => parseFloat(v) / camera.base);
    const seat = (id: string) => model().people.find((p) => p.id === id)!.at;
    const tokenOf = (id: string) => {
      const { x, y } = walkers.get(id) ?? seat(id);
      return PLAN.project(x, y);
    };
    const half = () => {
      const [a, b] = [tokenOf('kai'), tokenOf('omar')];
      return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    };
    const [x, y] = half();
    expect(middle()).toEqual([expect.closeTo(x, 0), expect.closeTo(y - 14, 0)]);
    walkers.set('omar', onTheWay(office, { x: 8.5, y: 7.6 }));
    overlay.follow();
    expect(middle()[0]).toBeCloseTo(half()[0], 0);
    walkers.clear();
    overlay.follow();

    // It hears how large the words are, and not of their tokens, which are all the same. In the room
    // it is the whole name.
    const measured = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);
    const asked = () => {
      measured.mockClear();
      FakeResizeObserver.report();
      expect([measured.mock.contexts.length, FakeResizeObserver.watched()]).toEqual([9, 9]);
      return [...new Set(measured.mock.contexts.map((el) => (el as HTMLElement).className))];
    };
    expect(asked()).toEqual(['floor-token__name']);
    turn('iso');
    expect(asked()).toEqual(['floor-name']);
    turn('plan');
    expect(asked()).toEqual(['floor-token__name']);

    // Omar's words hang below him, where the bubble would be. It goes up to above them.
    measured.mockReturnValue(200);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(22);
    FakeResizeObserver.report();
    walkers.set('omar', onTheWay(office, { x: 8.3, y: 8 }));
    overlay.follow();
    const px = 1 / camera.base;
    const boxes = model().people.flatMap((p) => tokenBoxes(p, tokenOf(p.id), px, [200, 22], 'tag'));
    const [kai, omar] = [tokenOf('kai'), tokenOf('omar')];
    const { bubble: wanted } = consultLine(kai, omar, (kai[1] + omar[1]) / 2, boxes, px);
    expect(half()[1] - 14 - wanted[1]).toBeGreaterThan(20);
    expect(middle()).toEqual(wanted.map((v) => expect.closeTo(v, 0)));
  });
});

describe('a question', () => {
  it('hangs on a line between two heads, and goes with them', () => {
    const office = officeScene('live', 8, NOW);
    const { walkers, overlay, camera, layer, place, model } = show(() => office);
    const [kai, omar] = ['kai', 'omar'].map((id) => model().people.find((p) => p.id === id)!);
    const bubble = layer.querySelector<HTMLElement>('.floor-question')!;
    const path = layer.querySelector('path[transform]')!;
    const expected = () => {
      const [from, to] = [headOf(kai, walkers.get('kai')), headOf(omar, walkers.get('omar'))];
      return consultLine(from, to, levelOf(from, to));
    };
    const check = () => {
      expect([path.getAttribute('d'), bubble.style.translate]).toEqual([expected().path, place(expected().bubble)]);
      expect(path.getAttribute('transform')).toBe(`scale(${camera.base})`);
    };
    check();
    expect([bubble.getAttribute('role'), bubble.getAttribute('aria-label')]).toEqual(['img', 'Kai asked Omar: is task.status an enum?']);
    expect(path.closest('[aria-hidden="true"]')).not.toBeNull();
    walkers.set('omar', onTheWay(office, { x: 4.5, y: 7.6 }));
    overlay.follow();
    check();
    camera.resize(700, 500);
    overlay.follow();
    check();
    walkers.clear();
    overlay.follow();
    check();
  });

  it('makes room for names as soon as the browser says how large they are', () => {
    const office = officeScene('live', 8, NOW);
    const { overlay, camera, layer, model, walkers } = show(() => office);
    const bubble = layer.querySelector<HTMLElement>('.floor-question')!;
    const [kai, omar] = ['kai', 'omar'].map((id) => model().people.find((p) => p.id === id)!);
    /** How far the bubble is above the place it has in the drawing, in CSS px. */
    const lift = () => {
      const [from, to] = [headOf(kai, walkers.get('kai')), headOf(omar, walkers.get('omar'))];
      const { bubble: drawn } = consultLine(from, to, levelOf(from, to));
      return drawn[1] * camera.base - parseFloat(bubble.style.translate.split(' ')[1]);
    };
    expect(lift()).toBeCloseTo(0, 1);
    const sizes = (width: number, height: number) => {
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(width);
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(height);
      FakeResizeObserver.report();
    };
    sizes(60, 24);
    expect(lift()).toBeCloseTo(0, 1);
    // Now both names cover it. It goes up to right above the higher one, which is Omar's: a name ends
    // 2 px over a head, and a bubble used to have its middle 14 px over it.
    sizes(200, 24);
    expect(lift()).toBeCloseTo(24 + 9 - (14 - 2) * camera.base, 1);
    // Names that shrink give it its place back.
    sizes(26, 26);
    expect(lift()).toBeCloseTo(0, 1);
    // Whoever passes by does not disturb it, but it makes way for the two whose question it is.
    sizes(200, 24);
    const before = lift();
    walkers.set('mia', onTheWay(office, { x: 4.74, y: 7.6 }));
    overlay.follow();
    FakeResizeObserver.report();
    expect(lift()).toBe(before);
    walkers.set('omar', onTheWay(office, { x: 8.5, y: 7.6 }));
    overlay.follow();
    expect(lift()).toBeGreaterThan(0);
    // Once both are back it stays, and the camera moves it with everything else.
    walkers.clear();
    overlay.follow();
    expect(lift()).toBe(before);
    for (const zoom of [1.5, 0.95, 1]) {
      camera.zoomTo(zoom);
      expect(written(layer, overlay.follow)).toEqual(['style of floor-overlay']);
    }
  });

  it('is gone with the answer', () => {
    const [office, setOffice] = createStore(officeScene('live', 8, NOW));
    const { layer } = show(() => office);
    expect(layer.querySelectorAll('.floor-question')).toHaveLength(1);
    setOffice(produce((d) => Object.assign(d.consults.cns_1, { answer: 'Yes', answered_at: NOW + 9000 })));
    expect(layer.querySelectorAll('.floor-question, .floor-line')).toHaveLength(0);
  });
});
