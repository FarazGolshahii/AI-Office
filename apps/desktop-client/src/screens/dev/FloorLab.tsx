// Dev-only page for the office canvas (plan P3, route `/__ds/floor`): the floor on its own, without
// a daemon, in every state a real office can put it in. The browser suite takes its pictures and
// does its measuring here.

import { batch, createMemo, createSignal, For, onCleanup, Show } from 'solid-js';
import { LogoMark } from '../../components/shell/LogoMark';
import type { OfficeData, WalkInfo } from '../../data/state';
import type { FloorView, RendererState } from '../../office-canvas';
import { Camera } from '../../office-canvas/camera';
import { drawnLayout, officeScene, type OfficeScene } from '../../office-canvas/fixtures';
import { floorModel, type FloorPerspective } from '../../office-canvas/floorModel';
import { OfficeCanvas, type OfficeCanvasHandle } from '../../office-canvas/OfficeCanvas';
import { now } from '../../stores/office';
import { applyTheme, theme as appTheme, type Theme } from '../../stores/ui';
import './DsGallery.css';
import './FloorLab.css';

const THEMES = [
  ['day', 'Day'],
  ['night', 'Night'],
] as const;
/** Office-Iso's room, and the plan of the Floor artboard. */
const VIEWS = [
  ['iso', 'Room'],
  ['plan', 'Plan'],
] as const;
/** Office-Iso's five. */
const SCENES: readonly (readonly [OfficeScene, string])[] = [
  ['kickoff', 'Kickoff'],
  ['live', 'Live'],
  ['tap', 'Tap'],
  ['frozen', 'Frozen'],
  ['done', 'Done'],
];
/** The test office has names for so many. */
const MOST_PEOPLE = 32;
/** Desks for these many people fill the base room and one, two and three wings. */
const PEOPLE = [8, 16, 24, MOST_PEOPLE].map((n) => [n, String(n)] as const);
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
/** What draws it. The app takes WebGL2; here one can see how WebGPU does (ADR-0028). */
const RENDERERS = [
  ['webgl', 'WebGL'],
  ['webgpu', 'WebGPU'],
] as const;
/** Names, chips and questions, or the canvas alone. */
const NAMES = [
  [true, 'Shown'],
  [false, 'Hidden'],
] as const;
/** What they bring each other: blue packets and red ones. */
const HANDOFFS = [
  ['Code for review', 'CODE_SUBMIT'],
  ['Bug report', 'QA_REJECT'],
] as const;
/** Everybody is home again by then, wherever they went. */
const WALK_MS = 30_000;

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
  let stage!: HTMLElement;
  let floor!: OfficeCanvasHandle;
  const camera = new Camera();
  // Nothing until there is a canvas.
  const [state, setState] = createSignal<RendererState>();
  const [theme, setTheme] = createSignal<Theme>(appTheme());
  const [view, setView] = createSignal<FloorPerspective>('iso');
  // The button of a scene that is on starts its walks once more.
  const [scene, setScene] = createSignal<OfficeScene>('kickoff', { equals: false });
  const [people, setPeople] = createSignal(8);
  /** When this office was opened, and when somebody was hired since. */
  const [opened, setOpened] = createSignal(Date.now());
  const [hires, setHires] = createSignal<readonly number[]>([]);
  const [selected, setSelected] = createSignal<string | null>(null);
  const [plan, setPlan] = createSignal<'office' | 'drawing'>('office');
  const [builds, setBuilds] = createSignal(0);
  const [names, setNames] = createSignal(true);
  const [renderer, setRenderer] = createSignal<(typeof RENDERERS)[number][0]>('webgl');
  const [walks, setWalks] = createSignal<WalkInfo[]>([]);
  /** What the floor last asked its host for. */
  const [asked, setAsked] = createSignal('');

  const office = createMemo(() => officeScene(scene(), people(), opened(), hires()));
  const layout = createMemo(() => (plan() === 'drawing' ? drawnLayout(office().layout) : office().layout));
  const data = createMemo<OfficeData>(() => ({ ...office(), layout: layout(), sandbox: { ...office().sandbox, runners_busy: builds() }, walks: walks() }));

  const pickTheme = (next: Theme) => {
    setTheme(next);
    applyTheme(next);
  };
  /** Another office: whoever was hired or on their way in the old one is not in the new one. */
  const open = (change: () => void) => {
    batch(() => {
      setWalks([]);
      setHires([]);
      setOpened(Date.now());
      change();
    });
    setWalks(office().walks);
  };
  const pickScene = (next: OfficeScene) =>
    open(() => {
      setScene(next);
      setBuilds(office().sandbox.runners_busy);
    });
  /**
   * The first `count` people who can get up bring somebody else something, and every sixth asks
   * you.
   */
  const send = (count: number) => {
    const { people } = floorModel(office(), { mode: theme(), perspective: view(), selectedId: null, reducedMotion: false });
    const able = people.filter((p) => p.desk && p.state !== 'paused' && p.state !== 'error');
    const startedAt = Date.now();
    const sent = able.slice(0, count).map((from, i): WalkInfo => {
      const to = able[(i + 5) % able.length];
      const trip = { from: from.at, to: to.at, startedAt, until: startedAt + WALK_MS };
      const [[what, handoffType], escalation] = [HANDOFFS[i % 2], i % 6 === 5];
      return { ...trip, agentId: from.id, toAgentId: escalation ? null : to.id, label: `${escalation ? 'Escalation' : what} · TSK-${i + 1}`, handoffType, escalation };
    });
    setWalks((all) => [...all, ...sent]);
  };
  /** What the browser suite waits for. */
  const tell = ({ builds, pending }: FloorView) => Object.assign(stage.dataset, { builds, pending, moving: camera.moving });
  // Leave the app in the theme the person chose.
  onCleanup(() => applyTheme());

  return (
    <div class="dsg">
      <header class="dsg-head">
        <div class="dsg-brand">
          <LogoMark />
          <span class="t-overline">Office Core DS v1.0 · Floor (dev)</span>
        </div>
        <h1 class="t-title-xl">The office floor, on its own</h1>
        <p class="t-body-lg dsg-lede">
          The canvas of the Office screen without a daemon behind it. Compare with the Office-Iso, Floor and
          DS-Floor-Kit artboards in <span class="mono">design/</span>.
        </p>
        <div class="floor-lab__controls">
          <Choice label="Theme" options={THEMES} value={theme()} onPick={pickTheme} />
          <Choice label="View" options={VIEWS} value={view()} onPick={setView} />
          <Choice label="Scene" options={SCENES} value={scene()} onPick={pickScene} />
          <Choice label="People" options={PEOPLE} value={people()} onPick={(n) => open(() => setPeople(n))} />
          <div class="floor-lab__choice">
            <span aria-hidden="true">Team</span>
            <div class="dsg-theme" role="group" aria-label="Team">
              <button type="button" disabled={people() + hires().length >= MOST_PEOPLE} onClick={() => setHires((all) => [...all, Date.now()])}>
                Hire
              </button>
              <button type="button" disabled={!hires().length} onClick={() => setHires((all) => all.slice(0, -1))}>
                Undo
              </button>
            </div>
          </div>
          <Choice label="Selected" options={SELECTED} value={selected()} onPick={setSelected} />
          <Choice label="Floor plan" options={PLANS} value={plan()} onPick={setPlan} />
          <Choice label="Builds running" options={BUILDS} value={builds()} onPick={setBuilds} />
          <Choice label="Names" options={NAMES} value={names()} onPick={setNames} />
          <Choice label="Renderer" options={RENDERERS} value={renderer()} onPick={setRenderer} />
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
              <button type="button" onClick={() => floor.look(() => camera.step(-1))}>
                Out
              </button>
              <button type="button" onClick={() => floor.look(() => camera.step(1))}>
                In
              </button>
            </div>
          </div>
        </div>
      </header>
      <section class="floor-lab__stage" aria-label="Office floor" data-state={state()} data-names={names() ? 'shown' : 'hidden'} ref={stage}>
        <Show when={renderer()} keyed>
          {(preference) => (
            <OfficeCanvas
              data={data()}
              mode={theme()}
              perspective={view()}
              now={now()}
              selectedId={selected()}
              camera={camera}
              preference={preference}
              onPick={setSelected}
              onAlert={(id) => setAsked(`Alerts of ${id}`)}
              onHire={(desk) => setAsked(`Hire for ${desk}`)}
              onHotspot={(spot) => setAsked(`Open ${spot.route}`)}
              onState={setState}
              onFrame={tell}
              ref={(handle) => (floor = handle)}
            />
          )}
        </Show>
      </section>
      <p class="floor-lab__asked" role="status">
        {asked()}
      </p>
    </div>
  );
}
