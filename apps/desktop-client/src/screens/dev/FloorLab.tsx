// Dev-only page for the office canvas (plan P3, route `/__ds/floor`): the floor on its own, without
// a daemon, in every state a real office can put it in. The browser suite takes its pictures and
// does its measuring here.

import { createEffect, createMemo, createSignal, For, onCleanup, onMount } from 'solid-js';
import { LogoMark } from '../../components/shell/LogoMark';
import type { FloorView, RendererState } from '../../office-canvas';
import { drawnLayout, officeScene, type OfficeScene } from '../../office-canvas/fixtures';
import { floorModel } from '../../office-canvas/floorModel';
import { applyTheme, reducedMotion, theme as appTheme, type Theme } from '../../stores/ui';
import './DsGallery.css';
import './FloorLab.css';

const THEMES = [
  ['day', 'Day'],
  ['night', 'Night'],
] as const;
/** Office-Iso's five. */
const SCENES: readonly (readonly [OfficeScene, string])[] = [
  ['kickoff', 'Kickoff'],
  ['live', 'Live'],
  ['tap', 'Tap'],
  ['frozen', 'Frozen'],
  ['done', 'Done'],
];
/** Desks for these many people fill the base room and one, two and three wings. */
const PEOPLE = [8, 16, 24, 32].map((n) => [n, String(n)] as const);
const SELECTED: readonly (readonly [string | null, string])[] = [
  [null, 'Nobody'],
  ['kai', 'Kai'],
  ['mia', 'Mia'],
  ['sam', 'Sam'],
];
/** The furniture where the office puts it, or where Office-Iso draws it, to compare the two. */
const PLANS = [
  ['office', 'Office'],
  ['drawing', 'Drawing'],
] as const;
const BUILDS = [0, 1, 2].map((n) => [n, String(n)] as const);
/** What they bring each other: blue packets and red ones. */
const HANDOFFS = ['DEV_DONE', 'QA_REJECT'];

function Choice<T>(props: { label: string; options: readonly (readonly [T, string])[]; value: T; onPick: (value: T) => void }) {
  return (
    <div class="floor-lab__choice">
      <span aria-hidden="true">{props.label}</span>
      <div class="dsg-theme" role="group" aria-label={props.label}>
        <For each={props.options}>
          {([value, text]) => (
            <button type="button" aria-pressed={props.value === value} onClick={() => props.onPick(value)}>
              {text}
            </button>
          )}
        </For>
      </div>
    </div>
  );
}

export default function FloorLab() {
  let stage!: HTMLDivElement;
  let left = false;
  const [floor, setFloor] = createSignal<FloorView>();
  // Nothing until there is a canvas.
  const [state, setState] = createSignal<RendererState>();
  const [theme, setTheme] = createSignal<Theme>(appTheme());
  // The button of a scene that is on starts its walks once more.
  const [scene, setScene] = createSignal<OfficeScene>('kickoff', { equals: false });
  const [people, setPeople] = createSignal(8);
  const [selected, setSelected] = createSignal<string | null>(null);
  const [plan, setPlan] = createSignal<'office' | 'drawing'>('office');
  const [builds, setBuilds] = createSignal(0);
  const [moving, setMoving] = createSignal(false);

  const office = createMemo(() => officeScene(scene(), people(), Date.now()));
  const layout = createMemo(() => (plan() === 'drawing' ? drawnLayout(office().layout) : office().layout));
  const model = createMemo(() =>
    floorModel(
      { ...office(), layout: layout(), sandbox: { ...office().sandbox, runners_busy: builds() } },
      { mode: theme(), selectedId: selected(), reducedMotion: reducedMotion() },
    ),
  );

  const pickTheme = (next: Theme) => {
    setTheme(next);
    applyTheme(next);
  };
  const toggleMoving = () => {
    const next = !moving();
    setMoving(next);
    floor()?.setAnimating(next);
  };
  const pickScene = (next: OfficeScene) => {
    setScene(next);
    setBuilds(office().sandbox.runners_busy);
  };
  /** The first `count` people who can get up bring somebody else something, and every sixth asks you. */
  const send = (count: number) => {
    const able = model().people.filter((p) => p.desk && p.state !== 'paused' && p.state !== 'error');
    const now = Date.now();
    able.slice(0, count).forEach((from, i) => {
      const to = able[(i + 5) % able.length];
      const ends = { from: from.at, to: to.at, startedAt: now, until: now };
      floor()?.walk({ ...ends, agentId: from.id, toAgentId: to.id, label: '', handoffType: HANDOFFS[i % 2], escalation: i % 6 === 5 });
    });
  };

  onMount(async () => {
    const { createFloor } = await import('../../office-canvas');
    if (left) return;
    const view = createFloor(stage, {
      onState: setState,
      onFrame: ({ builds, pending }) => Object.assign(stage.dataset, { builds, pending }),
    });
    setState(view.state);
    view.setAnimating(moving());
    setFloor(view);
  });
  createEffect(() => floor()?.update(model()));
  // Another scene is another office: whoever was on their way there is not here.
  createEffect(() => {
    const { walks } = office();
    const view = floor();
    view?.stopWalks();
    for (const walk of walks) view?.walk(walk);
  });
  // Leave the app in the theme the person chose.
  onCleanup(() => {
    left = true;
    floor()?.dispose();
    applyTheme();
  });

  return (
    <div class="dsg">
      <header class="dsg-head">
        <div class="dsg-brand">
          <LogoMark />
          <span class="t-overline">Office Core DS v1.0 · Floor (dev)</span>
        </div>
        <h1 class="t-title-xl">The office floor, on its own</h1>
        <p class="t-body-lg dsg-lede">
          The canvas of the Office screen without a daemon behind it. Compare with the Office-Iso and DS-Floor-Kit
          artboards in <span class="mono">design/</span>.
        </p>
        <div class="floor-lab__controls">
          <Choice label="Theme" options={THEMES} value={theme()} onPick={pickTheme} />
          <Choice label="Scene" options={SCENES} value={scene()} onPick={pickScene} />
          <Choice label="People" options={PEOPLE} value={people()} onPick={setPeople} />
          <Choice label="Selected" options={SELECTED} value={selected()} onPick={setSelected} />
          <Choice label="Floor plan" options={PLANS} value={plan()} onPick={setPlan} />
          <Choice label="Builds running" options={BUILDS} value={builds()} onPick={setBuilds} />
          <div class="floor-lab__choice">
            <span aria-hidden="true">Motion</span>
            <div class="dsg-theme" role="group" aria-label="Motion">
              <button type="button" aria-pressed={moving()} onClick={toggleMoving}>
                Keep drawing
              </button>
            </div>
          </div>
          <div class="floor-lab__choice">
            <span aria-hidden="true">Send out</span>
            <div class="dsg-theme" role="group" aria-label="Send out">
              <button type="button" onClick={() => send(1)}>
                One
              </button>
              <button type="button" onClick={() => send(12)}>
                Twelve
              </button>
            </div>
          </div>
          <div class="floor-lab__choice">
            <span aria-hidden="true">Zoom</span>
            <div class="dsg-theme" role="group" aria-label="Zoom">
              <button type="button" onClick={() => floor()?.look((camera) => camera.step(-1))}>
                Out
              </button>
              <button type="button" onClick={() => floor()?.look((camera) => camera.step(1))}>
                In
              </button>
            </div>
          </div>
        </div>
      </header>
      <section class="floor-lab__stage" aria-label="Office floor" data-state={state()} ref={stage} />
    </div>
  );
}
