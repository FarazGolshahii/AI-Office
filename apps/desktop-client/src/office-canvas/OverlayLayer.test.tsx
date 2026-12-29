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
import { boxAt, type Box, type Size } from './boxes';
import { Camera } from './camera';
import { OFFICE_SCENES, officeScene, type OfficeScene } from './fixtures';
import { floorModel, type FloorPerspective } from './floorModel';
import { OverlayLayer, type OverlayHandle } from './OverlayLayer';
import { chipFoot, consultLine, headOf, hireAt, layerStyle, levelOf, lineToHead, lineToPlace, nameAt, nameBoxes, spotAt, spotsOf } from './overlayModel';
import type { Walker } from './pathfinding/walker';
import { PERSPECTIVES } from './perspective';
import { beaconAt, beaconBox, PLAN, planHireAt, planLineEnd, planSpotAt, queueAt, tokenBoxes, wingNames, WORDS_FROM } from './planView';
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

/** What a button is called: its label, or its text without what is hidden from whoever hears it. */
function nameOf(button: Element): string {
  const label = button.getAttribute('aria-label');
  if (label) return label;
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
  /** Whose beacon is not as bright as it can be. */
  const beacons = new Map<string, number>();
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
      beacon={(id) => beacons.get(id) ?? 1}
      now={now()}
      onPick={(id) => asked.push(`pick ${id}`)}
      onAlert={(id) => asked.push(`alerts of ${id}`)}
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
  const questions = () => buttons().filter((b) => b.matches('.floor-question'));
  /** Only in the plan. */
  const signs = () => buttons().filter((b) => b.matches('.floor-beacon'));
  /** Names, chips and places. */
  const rest = () => buttons().filter((b) => !b.matches('.floor-question, .floor-beacon'));
  const button = (name: string) => {
    const found = rest().filter((b) => nameOf(b).startsWith(name));
    if (found.length !== 1) throw new Error(`${found.length} buttons begin with “${name}”: ${buttons().map(nameOf).join(' | ')}`);
    return found[0];
  };
  const place = (point: Pt) => point.map((v) => `${+(v * camera.base).toFixed(1)}px`).join(' ');
  /** Where somebody's name hangs. */
  const nameOver = (name: string) => {
    const { e, f } = matrixOf(button(name).parentElement!);
    return `${e}px ${f}px`;
  };
  return { camera, overlay, layer, buttons, questions, signs, rest, button, place, nameOver, model, select, setNow, walkers, beacons, lookedFor, asked, turn };
}

/** The office without some of its people, whose desks are open then. */
const without = (office: OfficeData, ...ids: string[]): OfficeData => ({
  ...office,
  layout: { ...office.layout, desk_slots: office.layout.desk_slots.map((s) => (ids.includes(s.agent_id ?? '') ? { ...s, agent_id: null } : s)) },
  agents: Object.fromEntries(Object.entries(office.agents).filter(([id]) => !ids.includes(id))),
});

/** The office with these open questions, each asked after the one before: from whom, and whom. */
const asking = (office: OfficeData, ...pairs: (readonly [from: string, to: string])[]): OfficeData => ({
  ...office,
  consults: Object.fromEntries(pairs.map(([from, to], i) => [`cns_${i}`, { ...office.consults.cns_1, id: `cns_${i}`, from_agent_id: from, to_agent_id: to, asked_at: NOW + i }])),
});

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
    const { rest, setNow, select } = show(() => officeScene(scene, 8, NOW));
    setNow(NOW + 7 * 60_000);
    select('kai');
    // Questions were no buttons there. A sandbox in which nothing runs is as idle as in Office-Iso.
    const before = PHASE_2[scene].map((name) => name.replace('Sandbox · 0 of 2 busy', 'Sandbox · idle'));
    expect(rest().map(nameOf).sort()).toEqual(before.sort());
  });

  it('come in the order of the desks, then whoever has none, then the places of the office', () => {
    const office = officeScene('live', 16, NOW);
    // The office lists desks and people in any order.
    office.layout.desk_slots.reverse();
    office.agents = Object.fromEntries(Object.entries(office.agents).reverse());
    const { buttons, questions } = show(() => office);
    const desks = [...office.layout.desk_slots].sort((a, b) => deskOrder(a.id) - deskOrder(b.id));
    expect(desks.map((d) => d.id).slice(0, 10)).toEqual(['A1', 'A2', 'A3', 'A4', 'B1', 'B2', 'B3', 'B4', 'E1', 'E2']);
    const [question] = questions();
    expect(buttons().map((b) => (b === question ? '?' : nameOf(b).split(',')[0].split(' ')[0]))).toEqual([
      // What somebody asks comes right after their name.
      ...desks.flatMap((d) => (d.agent_id === 'kai' ? ['Kai', '?'] : [d.agent_id ? office.agents[d.agent_id].name : 'Hire'])),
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
    const { rest, button, place, nameOver, model } = show(() => office);
    const before = rest();
    button('Kai').focus();
    // An event, a second later, and a full snapshot, which brings everything as new objects.
    setOffice(produce((d) => Object.assign(d.agents.kai, { state: 'BLOCKED', status_bubble: 'TSK-7 needs you' } satisfies Partial<Agent>)));
    expect(nameOf(button('Kai'))).toBe('Kai TSK-7 needs you, Frontend, Needs you. TSK-7 · blocked. Show in the inspector');
    setOffice(reconcile(officeScene('tap', 8, NOW), { key: 'id', merge: false }));
    expect(nameOf(button('Kai'))).toBe('Kai Paused for you, Frontend, Waiting. Paused · waiting for you. Show in the inspector');
    expect(same(rest(), before)).toBe(true);
    expect(document.activeElement).toBe(button('Kai'));
    const kai = model().people.find((p) => p.id === 'kai')!;
    expect(nameOver('Kai')).toBe(place(nameAt(headOf(kai, undefined))));
  });

  // An element that is taken out of the page and put back loses the focus, and nobody hears of it.
  it.each(['iso', 'plan'] as const)('keep the focus whatever comes and goes around them at once: %s', (perspective) => {
    const full = officeScene('live', 8, NOW);
    const [office, setOffice] = createSignal<OfficeData>(full);
    const { button, rest, questions, walkers, overlay, layer } = show(office, perspective);
    // Whoever is alone between two others, and each of two neighbours.
    const others = { Omar: ['nora', 'lena'], Kai: ['theo', 'ravi'], Ravi: ['kai', 'mia'], Mia: ['ravi', 'sara'] };
    for (const [name, around] of Object.entries(others)) {
      const el = button(name);
      el.focus();
      const steps: [string, () => void][] = [
        ['they go', () => setOffice(without(full, ...around))],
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
    expect([rest().length, questions().length]).toEqual([15, 1]);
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
    expect(writes).toHaveLength(1 + layer.querySelectorAll('button').length);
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
    // So are the words of an open desk.
    const chip = layer.querySelector<HTMLButtonElement>('.floor-chip--hire')!;
    for (const el of [button('Omar'), chip]) {
      press('Escape');
      expect(layer.dataset.hushed, nameOf(el)).toBe('true');
      el.focus();
      expect(layer.dataset.hushed, nameOf(el)).toBeUndefined();
      press('Escape');
      el.dispatchEvent(new MouseEvent('mouseenter'));
      expect(layer.dataset.hushed, nameOf(el)).toBeUndefined();
    }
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
    const { buttons, signs, layer, setNow, select, turn } = show(() => officeScene(scene, 8, NOW));
    setNow(NOW + 7 * 60_000);
    select('kai');
    // Only the signs over desks are buttons in the plan alone.
    const common = () => buttons().filter((b) => !signs().includes(b));
    const [before, names] = [common(), common().map(nameOf)];
    expect(before).toHaveLength(buttons().length);
    /** What they say in the plan. What somebody is doing is in the second half of each name, too. */
    const inThePlan = (name: string) =>
      name
        .replace(/^(\w+) [^,]*(?=, .* Show in the inspector$)/, '$1')
        .replace(/^Hire someone for open desk (\w+)$/, 'Open desk $1, hire someone for it')
        .replace(/^Your desk$/, 'You CEO, Your desk');
    for (const button of before) {
      button.focus();
      turn('plan');
      expect([same(common(), before), document.activeElement === button, layer.dataset.view]).toEqual([true, true, 'plan']);
      expect(common().map(nameOf)).toEqual(names.map(inThePlan));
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
      expect([disc.textContent, disc.style.backgroundColor, disc.style.color]).toEqual([name[0], rgb(avatar_tint), rgb(tintInk(avatar_tint))]);
      const [circle, glyph] = token.querySelectorAll('.floor-token__face svg > *');
      expect([circle.getAttribute('fill'), glyph.getAttribute('d')]).toEqual([statusVar(state), STATUS[state].glyph]);
      expect(token.querySelector('.floor-token__name')!.textContent).toBe(`${name} ${shortRole(office.agents[id])}`);
      expect(token.parentElement!.dataset.standing).toBe(id === 'sam' ? 'true' : undefined);
    }
    const open = desks.filter((d) => d.state === null);
    expect(open).toHaveLength(2);
    for (const desk of open) expect([button(`Open desk ${desk.id}`).className, button(`Open desk ${desk.id}`).style.translate]).toEqual(['floor-open', place(planHireAt(desk))]);
    const you = button('You CEO, Your desk');
    expect([you.className, you.querySelector('.floor-token__disc')!.textContent, you.querySelector('.floor-token__name')!.textContent]).toEqual(['floor-token floor-token--you', 'You', 'You CEO']);
    for (const spot of spotsOf(office.layout.hotspots)) {
      const { className, style, dataset } = spot.kind === 'YOUR_DESK' ? you : button(spot.label);
      expect([spot.kind, className.split(' ')[0], style.translate]).toEqual([dataset.kind, spot.kind === 'YOUR_DESK' ? 'floor-token' : 'floor-chip', place(planSpotAt(spot))]);
    }
    // The room has nothing of all this.
    turn('iso');
    expect(layer.querySelectorAll('[class*="floor-token"], .floor-open, .floor-queue, .floor-wing')).toHaveLength(0);
  });

  it('pick, hire and open as they do in the room', () => {
    const { button, asked } = show(() => officeScene('kickoff', 8, NOW), 'plan');
    for (const name of ['Kai', 'Open desk B4', 'Sandbox', 'You CEO', 'Sprint board', 'Library']) button(name).click();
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

  it('have a question between two tokens, off their names', () => {
    const office = officeScene('live', 8, NOW);
    const { camera, questions, model, turn, walkers, overlay } = show(() => office, 'plan');
    const [bubble] = questions();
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
    // it is the whole name, and the places have their chips where questions get.
    const measured = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);
    const asked = () => {
      measured.mockClear();
      FakeResizeObserver.report();
      expect(FakeResizeObserver.watched()).toBe(measured.mock.contexts.length);
      const classes = measured.mock.contexts.map((el) => (el as HTMLElement).className);
      return Object.fromEntries([...new Set(classes)].map((name) => [name, classes.filter((c) => c === name).length]));
    };
    const [inThePlan, inTheRoom] = [
      { 'floor-token__name': 9, 'floor-open': 2 },
      { 'floor-name': 9, 'floor-chip floor-chip--hire': 2, 'floor-chip': 4 },
    ];
    expect(asked()).toEqual(inThePlan);
    turn('iso');
    expect(asked()).toEqual(inTheRoom);
    turn('plan');
    expect(asked()).toEqual(inThePlan);

    // Omar's words hang below him, where the bubble would be. It is beside them.
    measured.mockReturnValue(200);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(22);
    FakeResizeObserver.report();
    walkers.set('omar', onTheWay(office, { x: 8.3, y: 8 }));
    overlay.follow();
    const px = 1 / camera.base;
    const taken = model().people.flatMap((p) => tokenBoxes(p, tokenOf(p.id), px, [200, 22], 'tag'));
    const [kai, omar] = [tokenOf('kai'), tokenOf('omar')];
    const { bubble: wanted } = consultLine(kai, omar, (kai[1] + omar[1]) / 2, taken, px);
    expect(Math.hypot(half()[0] - wanted[0], half()[1] - 14 - wanted[1])).toBeGreaterThan(5);
    expect(middle()).toEqual(wanted.map((v) => expect.closeTo(v, 0)));
  });
});

describe('a question', () => {
  it('hangs on a line between two heads, and goes with them', () => {
    const office = officeScene('live', 8, NOW);
    const { walkers, overlay, camera, questions, place, model } = show(() => office);
    const [kai, omar] = ['kai', 'omar'].map((id) => model().people.find((p) => p.id === id)!);
    const [bubble] = questions();
    const path = bubble.previousElementSibling!.querySelector('path')!;
    const expected = () => {
      const [from, to] = [headOf(kai, walkers.get('kai')), headOf(omar, walkers.get('omar'))];
      return consultLine(from, to, levelOf(from, to));
    };
    const check = () => {
      expect([path.getAttribute('d'), bubble.style.translate]).toEqual([expected().path, place(expected().bubble)]);
      expect(path.getAttribute('transform')).toBe(`scale(${camera.base})`);
    };
    check();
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

  // Issue #8 on the board: "Keyboard navigation, screen-reader labels, hotspot links, consult arcs".
  it.each(['iso', 'plan'] as const)('says what is asked, and shows whoever asks: %s', (perspective) => {
    const { questions, button, buttons, asked } = show(() => officeScene('live', 8, NOW), perspective);
    const [question] = questions();
    expect([question.type, question.tabIndex, nameOf(question), question.title]).toEqual(['button', 0, ...Array<string>(2).fill('Kai asked Omar: is task.status an enum?')]);
    expect(buttons().indexOf(question)).toBe(buttons().indexOf(button('Kai')) + 1);
    question.click();
    expect(asked).toEqual(['pick kai']);
  });

  /** An office whose names and chips are all so large, and where the bubbles of its questions are. */
  const crowded = (office: () => OfficeData) => {
    const shown = show(office);
    const { questions, camera, model, walkers } = shown;
    let size: Size = [0, 0];
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => size[0]);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => size[1]);
    /** The browser says how large they are now. */
    const measure = (next: Size) => {
      size = next;
      FakeResizeObserver.report();
    };
    const head = (id: string) => headOf(model().people.find((p) => p.id === id)!, walkers.get(id));
    /** The middle of each bubble, in CSS px. */
    const bubbles = () => questions().map((q) => q.style.translate.split(' ').map(parseFloat));
    /** How far a bubble is from the place that the drawing has for a question between these two. */
    const moved = (bubble: number[], from = 'kai', to = 'omar') => {
      const { bubble: drawn } = consultLine(head(from), head(to), levelOf(head(from), head(to)));
      return Math.hypot(...bubble.map((v, i) => v - drawn[i] * camera.base));
    };
    /** What meets the 24 px of a bubble. */
    const hidden = ([x, y]: number[]) => {
      const { people, desks, layout } = model();
      const px = 1 / camera.base;
      const things: [string, Box][] = [
        ...people.flatMap((p) => nameBoxes(p, head(p.id), px, size).map((box): [string, Box] => [p.id, box])),
        ...desks.filter((d) => people.every((p) => p.desk !== d.id)).map((d): [string, Box] => [d.id, boxAt(hireAt(d), size, px)]),
        ...spotsOf(layout.hotspots).map((s): [string, Box] => [s.id, boxAt(spotAt(s), size, px)]),
      ];
      const [left, top, right, bottom] = boxAt([x * px, y * px], [24, 24], px);
      return things.filter(([, box]) => box[0] < right && box[2] > left && box[1] < bottom && box[3] > top).map(([id]) => id);
    };
    return { ...shown, measure, bubbles, moved, hidden };
  };

  it('makes room for names as soon as the browser says how large they are', () => {
    const office = officeScene('live', 8, NOW);
    const { overlay, camera, layer, walkers, measure, bubbles, moved, hidden } = crowded(() => office);
    const moves = () => bubbles().map((bubble) => moved(bubble));
    expect(moves()).toEqual([expect.closeTo(0, 0)]);
    measure([60, 24]);
    expect(bubbles().map(hidden)).toEqual([[]]);
    expect(moves()[0]).toBeLessThan(3);
    // Now both names would cover it.
    measure([200, 24]);
    const [wide] = bubbles();
    expect(hidden(wide)).toEqual([]);
    expect(moved(wide)).toBeGreaterThan(15);
    expect(moved(wide)).toBeLessThan(45);
    // Names that shrink give it its place back.
    measure([26, 26]);
    expect(bubbles().map(hidden)).toEqual([[]]);
    expect(moves()[0]).toBeLessThan(3);
    measure([200, 24]);
    // Whoever passes by does not disturb it, but it makes way for the two whose question it is.
    walkers.set('mia', onTheWay(office, { x: 4.74, y: 7.6 }));
    overlay.follow();
    FakeResizeObserver.report();
    expect(bubbles()).toEqual([wide]);
    walkers.delete('mia');
    walkers.set('omar', onTheWay(office, { x: 8.5, y: 7.6 }));
    overlay.follow();
    expect([bubbles().map(hidden), bubbles()[0]]).toEqual([[[]], expect.not.arrayContaining(wide)]);
    // Once both are back it stays, and the camera moves it with everything else.
    walkers.clear();
    overlay.follow();
    expect(bubbles()).toEqual([wide]);
    for (const zoom of [1.5, 0.95, 1]) {
      camera.zoomTo(zoom);
      expect(written(layer, overlay.follow)).toEqual(['style of floor-overlay']);
    }
  });

  it('makes room for chips, and for what was asked before it', () => {
    const full = officeScene('live', 8, NOW);
    // Nora's desk is open. Its chip is where a question between Omar and Ravi would be.
    const [office, setOffice] = createSignal(asking(without(full, 'nora'), ['omar', 'ravi']));
    const { measure, bubbles, moved, hidden } = crowded(office);
    const after = (next: OfficeData) => {
      setOffice(next);
      measure([51, 24]);
      return bubbles();
    };
    const [aside] = after(office());
    expect(hidden(aside)).toEqual([]);
    expect(moved(aside, 'omar', 'ravi')).toBeGreaterThan(10);
    // Two ask each other: both bubbles belong to the same place, and the first one has it. Omar is
    // at the desk before Kai's.
    const [first] = after(asking(full, ['kai', 'omar']));
    const [second, other] = after(asking(full, ['kai', 'omar'], ['omar', 'kai']));
    expect([other, hidden(second)]).toEqual([first, []]);
    expect(Math.max(...second.map((v, i) => Math.abs(v - first[i])))).toBeGreaterThan(24);
  });

  it('goes with whoever asks to another desk', () => {
    const full = officeScene('live', 8, NOW);
    const at = (desk: string): OfficeData => ({
      ...full,
      layout: { ...full.layout, desk_slots: full.layout.desk_slots.map((s) => (s.id === desk ? { ...s, agent_id: 'kai' } : s.agent_id === 'kai' ? { ...s, agent_id: null } : s)) },
    });
    const [office, setOffice] = createSignal(full);
    const { questions, model, place } = show(office);
    const places = ['E1', 'E2', 'B1'].map((desk) => {
      setOffice(at(desk));
      const [from, to] = ['kai', 'omar'].map((id) => headOf(model().people.find((p) => p.id === id)!, undefined));
      expect(questions().map((q) => q.style.translate)).toEqual([place(consultLine(from, to, levelOf(from, to)).bubble)]);
      return questions()[0].style.translate;
    });
    expect(new Set(places).size).toBe(3);
  });

  it.each(['iso', 'plan'] as const)('is gone with the answer, and hands the focus back to whoever asked: %s', (perspective) => {
    const open = officeScene('live', 8, NOW);
    const answered = { ...open, consults: { cns_1: { ...open.consults.cns_1, answer: 'Yes', answered_at: NOW + 9000 } } };
    const [office, setOffice] = createSignal<OfficeData>(open);
    const { layer, questions, button } = show(office, perspective);
    // Sara waits for something else.
    const drawn = () => layer.querySelectorAll('.floor-question, .floor-line').length - 1;
    expect(drawn()).toBe(2);
    questions()[0].focus();
    setOffice(answered);
    expect(drawn()).toBe(0);
    expect(document.activeElement).toBe(button('Kai'));
    // Whoever is elsewhere stays there.
    setOffice(open);
    button('Omar').focus();
    setOffice(answered);
    expect(document.activeElement).toBe(button('Omar'));
    // When Kai leaves it stays at the desk.
    setOffice(open);
    questions()[0].focus();
    setOffice(without(open, 'kai'));
    expect(document.activeElement).toBe(button(perspective === 'iso' ? 'Hire someone for open desk B1' : 'Open desk B1'));
  });
});

/** The office with somebody as they are not in any scene. */
const but = (office: OfficeData, id: string, change: Partial<Agent>): OfficeData => ({ ...office, agents: { ...office.agents, [id]: { ...office.agents[id], ...change } } });

// DS-Floor-Kit: "Draw order: floor, zones, furniture, paths, avatars, name tags, beacons." A name lies
// over the canvas and hides the beacon there. DS-Layout: "Three slow blinks when an agent needs you,
// then a steady red halo."
describe('the beacon of somebody who is stuck', () => {
  const live = officeScene('live', 8, NOW);
  const lamps = (layer: Element) => [...layer.querySelectorAll<HTMLElement>('.floor-name__beacon, .floor-beacon__lamp')];

  it('is on their name in the room, and a sign over their desk in the plan', () => {
    const [office, setOffice] = createSignal(live);
    const { layer, turn, signs, button, buttons, place, model } = show(office);
    const [lamp, ...others] = lamps(layer);
    expect([others, lamp.className, lamp.parentElement === button('Ravi'), signs()]).toEqual([[], 'floor-name__beacon', true, []]);
    // What it says is part of the name already.
    expect(lamp.getAttribute('aria-hidden')).toBe('true');

    turn('plan');
    const [sign] = signs();
    expect([lamps(layer).length, lamps(layer)[0].parentElement === sign, signs().length]).toEqual([1, true, 1]);
    expect([nameOf(sign), sign.title, sign.type, sign.tabIndex]).toEqual([...Array<string>(2).fill('Ravi is stuck on TSK-11. Open alerts'), 'button', 0]);
    expect(sign.style.translate).toBe(place(beaconAt(model().desks.find((d) => d.id === 'B2')!)));
    expect(buttons().indexOf(sign)).toBe(buttons().indexOf(button('Ravi')) + 1);

    // One for each who is stuck. Whoever has no desk has their name, and that is red as well.
    setOffice(but(but(live, 'kai', { state: 'BLOCKED', current_task_id: null }), 'sam', { state: 'BLOCKED' }));
    expect(signs().map(nameOf)).toEqual(['Kai is stuck. Open alerts', 'Ravi is stuck on TSK-11. Open alerts']);
    turn('iso');
    expect(lamps(layer).map((el) => nameOf(el.parentElement!).split(' ')[0])).toEqual(['Kai', 'Ravi', 'Sam']);
    setOffice(officeScene('done', 8, NOW));
    expect(lamps(layer)).toEqual([]);
  });

  it('is a lamp with a halo around it, as on the Floor artboard', () => {
    // `planView.test.ts` has these measures and the colours from the artboard.
    const [picture, glyph] = show(() => live, 'plan').signs()[0].querySelectorAll('svg');
    const numbers = (el: Element, ...names: string[]) => names.map((name) => Number(el.getAttribute(name)));
    // The rim of 2 px is around the lamp of 22 px, and drawn along its middle.
    expect([...picture.querySelectorAll('circle')].map((c) => numbers(c, 'cx', 'cy', 'r'))).toEqual([[17, 17, 34 / 2], [17, 17, 22 / 2 + 1]]);
    expect([picture, glyph].map((svg) => svg.getAttribute('viewBox'))).toEqual(['0 0 34 34', '0 0 12 12']);
    expect(numbers(glyph, 'x', 'y', 'width', 'height')).toEqual([(34 - 14) / 2, (34 - 14) / 2, 14, 14]);
    expect(glyph.querySelector('path')!.getAttribute('d')).toBe('M6 2.8V6.8M6 9h.01');
  });

  it('leads to what is wrong', () => {
    const { signs, asked } = show(() => live, 'plan');
    signs()[0].click();
    expect(asked).toEqual(['alerts of ravi']);
  });

  it.each(['iso', 'plan'] as const)('blinks with the one on the canvas by one write a frame, and then stays on: %s', (perspective) => {
    const { layer, overlay, beacons } = show(() => live, perspective);
    const [lamp] = lamps(layer);
    const frame = (bright?: number) => {
      if (bright === undefined) beacons.delete('ravi');
      else beacons.set('ravi', bright);
      return [written(layer, overlay.follow).length, lamp.style.opacity];
    };
    expect(lamp.style.opacity).toBe('');
    // At the beginning of a blink it is as bright as ever.
    expect([0.9, 0.35, 0.61234, 1, 0.5].map(frame)).toEqual([[1, '0.9'], [1, '0.35'], [1, '0.612'], [1, ''], [1, '0.5']]);
    expect([frame(), frame()]).toEqual([[1, ''], [0, '']]);
  });

  it('blinks on in the other view', () => {
    const { layer, overlay, beacons, turn } = show(() => live);
    beacons.set('ravi', 0.4);
    overlay.follow();
    for (const view of ['plan', 'iso'] as const) {
      turn(view);
      expect(lamps(layer).map((lamp) => lamp.style.opacity)).toEqual(['0.4']);
    }
  });

  it('hands the focus on when it is over', () => {
    const [office, setOffice] = createSignal(live);
    const { signs, button, turn } = show(office, 'plan');
    const over: [string, () => void, string][] = [
      ['they work again', () => setOffice(but(live, 'ravi', { state: 'CODING' })), 'Ravi'],
      ['one looks at the room', () => turn('iso'), 'Ravi'],
      ['they leave', () => setOffice(without(live, 'ravi')), 'Open desk B2'],
    ];
    for (const [what, act, next] of over) {
      turn('plan');
      setOffice(live);
      signs()[0].focus();
      act();
      expect([what, document.activeElement]).toEqual([what, button(next)]);
      expect(signs()).toEqual([]);
      // Whoever is elsewhere stays there.
      turn('plan');
      setOffice(live);
      button('Omar').focus();
      act();
      expect([what, document.activeElement]).toEqual([what, button('Omar')]);
    }
  });

  it('is not hidden by a question', () => {
    const { camera, overlay, questions, model } = show(() => asking(live, ['omar', 'mia']), 'plan');
    camera.resize(620, 420);
    overlay.follow();
    const px = 1 / camera.base;
    const [x, y] = questions()[0].style.translate.split(' ').map((v) => parseFloat(v) * px);
    const [left, top, right, bottom] = beaconBox(model().desks.find((d) => d.id === 'B2')!, px);
    // Halfway between the two it would be.
    const [from, to] = ['omar', 'mia'].map((id) => model().people.find((p) => p.id === id)!.at).map((at) => PLAN.project(at.x, at.y));
    const meets = ([cx, cy]: Pt, r: number) => cx + r > left && cx - r < right && cy + r > top && cy - r < bottom;
    expect(meets([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2 - 14], 12 * px)).toBe(true);
    expect(meets([x, y], 12 * px)).toBe(false);
  });
});

// ADR-0004: "The floor draws a dotted link from a waiting agent to whatever it waits on (a colleague,
// a slot or you)."
describe('somebody who waits', () => {
  const tap = officeScene('tap', 8, NOW);
  /** The lines from each of them, and where they have to be. */
  const watch = (office: () => OfficeData, perspective: FloorPerspective) => {
    const shown = show(office, perspective);
    const { layer, model, walkers, camera } = shown;
    const view = PERSPECTIVES[perspective];
    const head = (id: string) => view.headOf(model().people.find((p) => p.id === id)!, walkers.get(id));
    const paths = () => [...layer.querySelectorAll('.floor-line path')].map((path) => path.getAttribute('d'));
    const toHead = (from: string, to: string) => lineToHead(head(from), head(to), view.levelOf(head(from), head(to)));
    const toPlace = (from: string, kind: string) => {
      const spot = spotsOf(model().layout.hotspots).find((s) => s.kind === kind)!;
      const px = 1 / camera.base;
      return lineToPlace(head(from), (perspective === 'iso' ? chipFoot : planLineEnd)(spot, px));
    };
    return { ...shown, paths, toHead, toPlace };
  };

  it.each(['iso', 'plan'] as const)('has a dotted line to whatever they wait for: %s', (perspective) => {
    const [office, setOffice] = createSignal(tap);
    const { layer, camera, paths, toHead, toPlace, button } = watch(office, perspective);
    // Kai waits for you, and Sara for Ravi.
    expect(paths()).toEqual([toPlace('kai', 'YOUR_DESK'), toHead('sara', 'ravi')]);
    const [line] = layer.querySelectorAll('.floor-line');
    expect([line.getAttribute('aria-hidden'), line.querySelector('path')!.getAttribute('transform')]).toEqual(['true', `scale(${camera.base})`]);
    expect(line.previousElementSibling).toBe(button('Kai').parentElement);
    setOffice(but(tap, 'kai', { state: 'WAITING_SLOT' }));
    expect(paths()).toEqual([toPlace('kai', 'SANDBOX'), toHead('sara', 'ravi')]);
    setOffice(but(tap, 'kai', { state: 'CODING' }));
    expect(paths()).toEqual([toHead('sara', 'ravi')]);
    // Ravi's task is done.
    setOffice({ ...tap, tasks: Object.fromEntries(Object.entries(tap.tasks).map(([id, t]) => [id, t.status === 'BLOCKED' ? { ...t, status: 'DONE' } : t])) });
    expect(paths()).toEqual([toPlace('kai', 'YOUR_DESK')]);
  });

  it.each(['iso', 'plan'] as const)('takes it along, and so does whoever they wait for: %s', (perspective) => {
    const { paths, toHead, toPlace, walkers, overlay, layer, camera } = watch(() => tap, perspective);
    const wanted = () => [toPlace('kai', 'YOUR_DESK'), toHead('sara', 'ravi')];
    const before = paths();
    for (const id of ['ravi', 'sara', 'kai']) {
      for (const x of [8.5, 8.7]) {
        walkers.set(id, onTheWay(tap, { x, y: 7.6 }));
        overlay.follow();
        expect(paths()).toEqual(wanted());
        expect(paths()).not.toEqual(before);
      }
      walkers.clear();
      overlay.follow();
      expect(paths()).toEqual(before);
    }
    // Nothing is written while everybody stays where they are, and who else walks does not matter.
    walkers.set('nora', onTheWay(tap, { x: 5 }));
    overlay.follow();
    walkers.set('nora', onTheWay(tap, { x: 5.2 }));
    expect(written(layer, overlay.follow)).toEqual(['style of floor-person']);
    walkers.clear();
    camera.resize(700, 500);
    overlay.follow();
    expect(paths()).toEqual(wanted());
  });

  it('has one line and not two: whoever has asked a question waits for its answer', () => {
    const waiting = but(tap, 'kai', { state: 'WAITING_FOR_PEER' });
    const [office, setOffice] = createSignal(waiting);
    const { paths, questions, layer } = watch(office, 'iso');
    expect(paths()).toHaveLength(1);
    const asked = { ...waiting, consults: officeScene('live', 8, NOW).consults };
    setOffice(asked);
    expect([paths().length, questions().length]).toEqual([2, 1]);
    // Even if there is more they could wait for.
    setOffice(but(asked, 'kai', { state: 'PAUSED_HITL' }));
    expect(layer.querySelectorAll('.floor-line').length).toBe(2);
  });

  it('has none to somebody or something that is not there', () => {
    const [office, setOffice] = createSignal<OfficeData>(tap);
    const { paths } = watch(office, 'iso');
    setOffice(without(tap, 'ravi'));
    expect(paths()).toHaveLength(1);
    setOffice({ ...tap, layout: { ...tap.layout, hotspots: [] } });
    expect(paths()).toHaveLength(1);
    setOffice(without(tap, 'sara', 'kai'));
    expect(paths()).toEqual([]);
  });
});
