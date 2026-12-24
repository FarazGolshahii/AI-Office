// The office floor as the Office screen shows it (plan P3): the canvas, over it names and chips that
// one can reach with the keyboard, and the pointer on both. PixiJS comes in a file of its own, after
// the page. Until it is there, and wherever it cannot draw, everything but the picture works.

import { createEffect, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import type { OfficeData } from '../data/state';
import type { FloorLayout, Hotspot } from '../protocol';
import { reducedMotion } from '../stores/ui';
import { Camera, ZOOM_STEP_MS } from './camera';
import { floorModel, type FloorModel } from './floorModel';
import { watchGestures } from './gestures';
import { diffLayout } from './growth';
import { hitTest, targetsOf } from './hitTest';
import type { FloorView, RendererState } from './index';
import { OverlayLayer, type OverlayHandle } from './OverlayLayer';
import { floorSummary } from './overlayModel';
import type { FloorMode } from './palette';
import { floorBounds } from './projection';
import './office-canvas.css';

/**
 * What has the focus stays so far, in CSS px, from the edge of the stage. Its ring takes 4 of them.
 */
const FOCUS_ROOM = 8;

export interface OfficeCanvasHandle {
  /** Moves the camera and shows what it sees then. Passes on whether that changed anything. */
  look(move: (camera: Camera) => boolean): boolean;
}

export interface OfficeCanvasProps {
  data: OfficeData;
  mode: FloorMode;
  /** The time, for how long somebody has been free. */
  now: number;
  selectedId: string | null;
  onPick: (agentId: string) => void;
  onHire: (slotId: string) => void;
  onHotspot: (hotspot: Hotspot) => void;
  /** The canvas started, lost its graphics context, got it back or failed. */
  onState?: (state: RendererState) => void;
  /** At the end of each frame's work. */
  onFrame?: (floor: FloorView) => void;
  ref?: (floor: OfficeCanvasHandle) => void;
}

export function OfficeCanvas(props: OfficeCanvasProps) {
  let stage!: HTMLDivElement;
  let picture!: HTMLDivElement;
  let overlay!: OverlayHandle;
  let gone = false;
  const camera = new Camera();
  const [floor, setFloor] = createSignal<FloorView>();
  const [state, setState] = createSignal<RendererState>('starting');
  /** Only then there are frames that take names and chips along. */
  const drawing = () => state() === 'ready';
  /** The floor plan that is on the canvas. */
  const [plan, setPlan] = createSignal<FloorLayout | null>(null);

  const model = createMemo(() => floorModel(props.data, { mode: props.mode, selectedId: props.selectedId, reducedMotion: reducedMotion() }));
  /**
   * The model as far as the canvas shows it: a new wing is not there before it is built, and then
   * with everybody in it.
   */
  const shown = createMemo<FloorModel>((before) => {
    const [next, there] = [model(), drawing() ? plan() : null];
    if (!before || !there || !diffLayout(there, next.layout).resized) return next;
    // The office may not know all of them any more.
    return { ...before, people: before.people.filter((p) => props.data.agents[p.id]) };
  });
  const bounds = createMemo(() => floorBounds(model().layout.tiles_w, model().layout.tiles_h));
  const walker = (agentId: string) => floor()?.walker(agentId);

  const look = (move: (camera: Camera) => boolean): boolean => {
    const view = floor();
    if (view && drawing()) return view.look(move);
    const moved = move(camera);
    overlay.follow();
    return moved;
  };

  props.ref?.({ look });

  const under = (x: number, y: number) => hitTest(targetsOf(shown(), walker), ...camera.screenToWorld(x, y));
  const click = (x: number, y: number) => {
    const hit = under(x, y);
    if (hit?.kind === 'agent') props.onPick(hit.id);
    else if (hit) props.onHire(hit.id);
    // The way around a large floor for whoever cannot drag it (WCAG 2.5.7).
    else if (camera.zoom > camera.fitZoom) look(() => camera.reveal(...camera.screenToWorld(x, y), Infinity, Infinity, ZOOM_STEP_MS));
  };
  /** Whatever the Tab key reaches comes into view. */
  const onFocusIn = ({ target }: FocusEvent) => {
    if (!(target instanceof HTMLElement) || !target.matches(':focus-visible')) return;
    const [at, view] = [target.getBoundingClientRect(), stage.getBoundingClientRect()];
    const middle = camera.screenToWorld(at.left + at.width / 2 - view.left, at.top + at.height / 2 - view.top);
    look(() => camera.reveal(...middle, at.width / 2 + FOCUS_ROOM, at.height / 2 + FOCUS_ROOM, ZOOM_STEP_MS));
  };

  onMount(() => {
    camera.fitToViewport(bounds(), stage.clientWidth, stage.clientHeight);
    overlay.follow();
    const observer = new ResizeObserver(() => look(() => camera.resize(stage.clientWidth, stage.clientHeight)));
    observer.observe(stage);
    const ignoreGestures = watchGestures(stage, { camera, look, click, clickable: (x, y) => under(x, y) !== null });
    onCleanup(() => {
      gone = true;
      observer.disconnect();
      ignoreGestures();
      floor()?.dispose();
    });
    start().catch((e) => {
      if (gone) return;
      console.error('[office] the floor cannot be loaded', e);
      tell('failed');
    });
  });

  const tell = (next: RendererState) => {
    setState(next);
    props.onState?.(next);
  };
  const start = async () => {
    const { createFloor } = await import('./index');
    if (gone) return;
    const view = createFloor(picture, {
      camera,
      onState: tell,
      onFrame: (view) => {
        setPlan(view.layout);
        overlay.follow();
        props.onFrame?.(view);
      },
    });
    setFloor(view);
    tell(view.state);
  };

  // Without frames nobody moves the camera bit by bit, or tells it that the office has grown.
  createEffect(() => {
    const [instant, floor] = [reducedMotion() || !drawing(), bounds()];
    look(() => {
      const { version } = camera;
      camera.instant = instant;
      if (!drawing()) camera.setFloor(floor);
      return camera.version !== version;
    });
  });
  createEffect(() => floor()?.update(model()));

  /** Walks the canvas has heard of, and when the office counts them as over. */
  let known = new Map<string, number>();
  createEffect(() => {
    const view = floor();
    if (!view) return;
    const listed = new Map(props.data.walks.map((w) => [`${w.agentId} ${w.startedAt}`, w]));
    // The office lists a walk until it is over. A fresh snapshot knows of none: nobody is on their
    // way.
    if (!listed.size && [...known.values()].some((until) => until > Date.now())) view.stopWalks();
    for (const [key, walk] of listed) if (!known.has(key)) view.walk(walk);
    known = new Map(Array.from(listed, ([key, { until }]) => [key, until]));
  });

  return (
    <div class="office-canvas" ref={stage} onFocusIn={onFocusIn}>
      <div class="office-canvas__picture" role="img" aria-label={floorSummary(shown())} ref={picture} />
      <OverlayLayer
        data={props.data}
        model={shown()}
        camera={camera}
        walker={walker}
        now={props.now}
        onPick={props.onPick}
        onHire={props.onHire}
        onHotspot={props.onHotspot}
        ref={(handle) => (overlay = handle)}
      />
    </div>
  );
}
