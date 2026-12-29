// @vitest-environment jsdom
// Names, chips and questions as they are on the page (plan P3.6): what they are called, in which
// order the keyboard reaches them, and what is written when the camera or somebody moves.

import { cleanup, render } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import { createStore, produce, reconcile } from 'solid-js/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deskOrder, type OfficeData } from '../data/state';
import type { Agent } from '../protocol';
import { FloorStage } from '../screens/office/FloorStage';
import { Camera } from './camera';
import { OFFICE_SCENES, officeScene } from './fixtures';
import { floorModel } from './floorModel';
import { OverlayLayer, type OverlayHandle } from './OverlayLayer';
import { consultLine, headOf, hireAt, layerStyle, nameAt, spotAt, spotsOf } from './overlayModel';
import type { Walker } from './pathfinding/walker';
import { floorBounds, type Pt } from './projection';
import { FakeResizeObserver } from './testingDom';

const NOW = Date.UTC(2026, 0, 5, 9);
const STAGE = [934, 624] as const;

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
function show(office: () => OfficeData) {
  const camera = new Camera();
  camera.fitToViewport(floorBounds(office().layout.tiles_w, 13), ...STAGE);
  const [selected, select] = createSignal<string | null>(null);
  const [now, setNow] = createSignal(NOW);
  const walkers = new Map<string, Walker>();
  /** Whom the layer has asked for. */
  const lookedFor = new Set<string>();
  const asked: string[] = [];
  let overlay!: OverlayHandle;
  const model = () => floorModel(office(), { mode: 'day', selectedId: selected(), reducedMotion: false });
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
  const layer = container.querySelector<HTMLElement>('.floor-overlay')!;
  const buttons = () => [...layer.querySelectorAll('button')];
  const button = (name: string) => {
    const found = buttons().filter((b) => nameOf(b).startsWith(name));
    if (found.length !== 1) throw new Error(`${found.length} buttons begin with “${name}”: ${buttons().map(nameOf).join(' | ')}`);
    return found[0];
  };
  const place = (point: Pt) => point.map((v) => `${+(v * camera.base).toFixed(1)}px`).join(' ');
  return { camera, overlay, layer, buttons, button, place, model, select, setNow, walkers, lookedFor, asked };
}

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
  it.each(OFFICE_SCENES)('are called what they are called on the old floor: %s', (scene) => {
    const office = officeScene(scene, 16, NOW);
    const now = NOW + 7 * 60_000;
    const old = render(() => (
      <FloorStage data={office} night={false} now={now} zoom={1} selectedId="kai" onPick={() => {}} onHire={() => {}} onHotspot={() => {}} />
    ));
    const before = [...old.container.querySelectorAll('button')].map(nameOf);
    const floor = show(() => office);
    floor.setNow(now);
    floor.select('kai');
    expect(before.length).toBeGreaterThan(20);
    expect(floor.buttons().map(nameOf).sort()).toEqual(before.sort());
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

  it('show who is selected, with their role', () => {
    const { button, buttons, select } = show(() => officeScene('live', 8, NOW));
    const pressed = () => buttons().filter((b) => b.getAttribute('aria-pressed') === 'true');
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
    const { buttons, button, place, model } = show(() => office);
    const before = buttons();
    button('Kai').focus();
    // An event, a second later, and a full snapshot, which brings everything as new objects.
    setOffice(produce((d) => Object.assign(d.agents.kai, { state: 'BLOCKED', status_bubble: 'TSK-7 needs you' } satisfies Partial<Agent>)));
    expect(nameOf(button('Kai'))).toBe('Kai TSK-7 needs you, Frontend, Needs you. TSK-7 · blocked. Show in the inspector');
    setOffice(reconcile(officeScene('tap', 8, NOW), { key: 'id', merge: false }));
    expect(nameOf(button('Kai'))).toBe('Kai Paused for you, Frontend, Waiting. Paused · waiting for you. Show in the inspector');
    expect(buttons()).toEqual(before);
    expect(document.activeElement).toBe(button('Kai'));
    const kai = model().people.find((p) => p.id === 'kai')!;
    expect(button('Kai').style.translate).toBe(place(nameAt(headOf(kai, undefined))));
  });

  it('hand the focus on when somebody is hired for a desk or leaves it', () => {
    const empty = officeScene('kickoff', 8, NOW);
    const full = officeScene('done', 8, NOW);
    const [office, setOffice] = createSignal(empty);
    const { button, buttons } = show(office);
    button('Hire someone for open desk A4').focus();
    setOffice(full);
    expect(document.activeElement).toBe(button('Theo'));
    setOffice(empty);
    expect(document.activeElement).toBe(button('Hire someone for open desk A4'));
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
    const { button, place, model } = show(() => office);
    for (const person of model().people) expect(button(office.agents[person.id].name).style.translate).toBe(place(nameAt(headOf(person, undefined))));
    for (const desk of model().desks.filter((d) => d.state === null)) expect(button(`Hire someone for open desk ${desk.id}`).style.translate).toBe(place(hireAt(desk)));
    for (const spot of spotsOf(office.layout.hotspots)) expect(button(spot.label).style.translate).toBe(place(spotAt(spot)));
  });

  it('moves with the camera by a single write, however much is in it', () => {
    const { camera, overlay, layer } = show(() => officeScene('live', 32, NOW));
    const moves = [() => camera.zoomTo(1.2), () => camera.panBy(-40, 12), () => camera.zoomBy(1.1, 100, 500), () => camera.reveal(0, 0, 50, 50)];
    for (const move of moves) {
      // The first of them ends at another level. That is an attribute of its own.
      move();
      overlay.follow();
      // The page writes the depth with its unit.
      expect(layer.getAttribute('style')).toBe(layerStyle(camera).replace(', 0)', ', 0px)'));
      camera.panBy(-3, 2);
      expect(written(layer, overlay.follow)).toEqual(['style of floor-overlay']);
    }
    // Nothing moved: nothing is written.
    expect(written(layer, overlay.follow)).toEqual([]);
  });

  it('puts its things elsewhere only when the stage changes its size', () => {
    const { camera, overlay, layer, button, place, model } = show(() => officeScene('live', 8, NOW));
    camera.resize(700, 500);
    const writes = written(layer, overlay.follow).filter((w) => w.startsWith('style'));
    expect(writes).toHaveLength(1 + layer.querySelectorAll('button, .floor-question').length);
    const kai = model().people.find((p) => p.id === 'kai')!;
    expect(button('Kai').style.translate).toBe(place(nameAt(headOf(kai, undefined))));
  });

  it('switches between names, tokens and dots with the zoom, on the same buttons', () => {
    const { camera, overlay, layer, buttons, button } = show(() => officeScene('live', 8, NOW));
    const before = buttons();
    button('Kai').focus();
    for (const [zoom, level] of [[0.75, 'tag'], [0.74, 'token'], [0.5, 'token'], [1.5, 'tag']] as const) {
      camera.zoomTo(zoom);
      overlay.follow();
      expect([layer.dataset.level, camera.zoom]).toEqual([level, zoom]);
      expect(buttons()).toEqual(before);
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
    const { walkers, overlay, layer, button, buttons, place, model } = show(() => office);
    const mia = button('Mia');
    const person = model().people.find((p) => p.id === 'mia')!;
    const text = () => mia.querySelector('.floor-name__text')?.textContent;
    const bubble = () => mia.querySelector('.floor-name__bubble')?.textContent;
    expect([text(), bubble()]).toEqual(['Mia', 'Bug report · TSK-11 → Ravi']);

    walkers.set('mia', onTheWay(office));
    overlay.follow();
    expect([text(), bubble()]).toEqual(['Mia → Ravi', undefined]);
    expect(nameOf(mia)).toBe('Mia → Ravi, QA Tester, Working. Bug report · TSK-11 → Ravi. Show in the inspector');
    expect(mia.style.translate).toBe(place(nameAt(headOf(person, walkers.get('mia')))));

    // The next step moves her name and nothing else.
    walkers.set('mia', onTheWay(office, { x: 8.7 }));
    expect(new Set(written(layer, overlay.follow))).toEqual(new Set(['style of floor-name']));
    expect(mia.style.translate).toBe(place(nameAt(headOf(person, walkers.get('mia')))));

    walkers.set('mia', onTheWay(office, { phase: 'home' }));
    overlay.follow();
    expect([text(), bubble()]).toEqual(['Mia', undefined]);

    walkers.delete('mia');
    overlay.follow();
    expect(mia.style.translate).toBe(place(nameAt(headOf(person, undefined))));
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

  it('is still over their own head when the window changes its size', () => {
    const office = officeScene('live', 8, NOW);
    const { walkers, overlay, camera, button, place, model } = show(() => office);
    walkers.set('mia', onTheWay(office));
    overlay.follow();
    camera.resize(700, 500);
    overlay.follow();
    const person = model().people.find((p) => p.id === 'mia')!;
    expect(button('Mia').style.translate).toBe(place(nameAt(headOf(person, walkers.get('mia')))));
  });
});

describe('a question', () => {
  it('hangs on a line between two heads, and goes with them', () => {
    const office = officeScene('live', 8, NOW);
    const { walkers, overlay, camera, layer, place, model } = show(() => office);
    const [kai, omar] = ['kai', 'omar'].map((id) => model().people.find((p) => p.id === id)!);
    const bubble = layer.querySelector<HTMLElement>('.floor-question')!;
    const path = layer.querySelector('path[transform]')!;
    const expected = () => consultLine(headOf(kai, walkers.get('kai')), headOf(omar, walkers.get('omar')));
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
      const { bubble: drawn } = consultLine(headOf(kai, walkers.get('kai')), headOf(omar, walkers.get('omar')));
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
