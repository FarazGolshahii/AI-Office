// Dev-only page for the office canvas (plan P3, route `/__ds/floor`): the floor on its own, without
// a daemon, in every state a real office can put it in. The browser suite takes its pictures and
// does its measuring here.

import { createEffect, createSignal, For, onCleanup, onMount } from 'solid-js';
import { LogoMark } from '../../components/shell/LogoMark';
import { BOARD_COLUMNS, type BoardColumn } from '../../design/status';
import type { FloorView, RendererState } from '../../office-canvas';
import { drawnLayout, floorLayout } from '../../office-canvas/fixtures';
import { applyTheme, theme as appTheme, type Theme } from '../../stores/ui';
import './DsGallery.css';
import './FloorLab.css';

/** Cards per column in Office-Iso's scenes. */
const BOARDS = { Working: [4, 2, 2, 2, 1, 6], Kickoff: [0, 0, 0, 0, 0, 0], Done: [0, 0, 0, 0, 0, 17] };
type Board = keyof typeof BOARDS;

const THEMES = [
  ['day', 'Day'],
  ['night', 'Night'],
] as const;
/** Desks for these many people fill the base room and one, two and three wings. */
const PEOPLE = [8, 16, 24, 32].map((n) => [n, String(n)] as const);
/** The furniture where the office puts it, or where Office-Iso draws it, to compare the two. */
const PLANS = [
  ['office', 'Office'],
  ['drawing', 'Drawing'],
] as const;
const BUILDS = [0, 1, 2].map((n) => [n, String(n)] as const);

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
  const [people, setPeople] = createSignal(8);
  const [plan, setPlan] = createSignal<'office' | 'drawing'>('office');
  const [board, setBoard] = createSignal<Board>('Working');
  const [builds, setBuilds] = createSignal(1);
  const [moving, setMoving] = createSignal(false);

  const pick = (next: Theme) => {
    setTheme(next);
    applyTheme(next);
  };
  const toggleMoving = () => {
    const next = !moving();
    setMoving(next);
    floor()?.setAnimating(next);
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
  createEffect(() =>
    floor()?.update({
      layout: plan() === 'drawing' ? drawnLayout() : floorLayout(people()),
      mode: theme(),
      board: Object.fromEntries(BOARD_COLUMNS.map((c, i) => [c.key, BOARDS[board()][i]])) as Record<BoardColumn, number>,
      runnersBusy: builds(),
    }),
  );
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
          <Choice label="Theme" options={THEMES} value={theme()} onPick={pick} />
          <Choice label="People" options={PEOPLE} value={people()} onPick={setPeople} />
          <Choice label="Floor plan" options={PLANS} value={plan()} onPick={setPlan} />
          <Choice label="Board" options={(Object.keys(BOARDS) as Board[]).map((b) => [b, b] as const)} value={board()} onPick={setBoard} />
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
