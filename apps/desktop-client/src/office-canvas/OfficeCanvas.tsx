// The office floor as the Office screen shows it (plan P3): the canvas, over it names and chips that
// one can reach with the keyboard, and the pointer on both. PixiJS comes in a file of its own, after
// the page. Until it is there, and wherever it cannot draw, everything but the picture works.

import { createEffect, createMemo, createSignal, onCleanup, onMount, Show } from 'solid-js';
import { Button } from '../components/ui/Button';
import { Notice } from '../components/ui/Feedback';
import type { OfficeData } from '../data/state';
import { reducedMotion } from '../stores/ui';
import { ZOOM_STEP_MS, type Camera, type Margins } from './camera';
import { floorModel, type FloorModel, type FloorPerspective } from './floorModel';
import { watchGestures } from './gestures';
import { diffLayout } from './growth';
import { hitTest, targetsOf } from './hitTest';
import type { FloorOptions, FloorView, RendererState } from './index';
import { OverlayLayer, type OverlayHandle } from './OverlayLayer';
import { floorSummary, type Spot } from './overlayModel';
import type { FloorMode } from './palette';
import { PERSPECTIVES } from './perspective';
import type { Bounds } from './projection';
import './office-canvas.css';

/**
 * What has the focus stays so far, in CSS px, from the edge of the stage. Its ring takes 4 of them.
 */
const FOCUS_ROOM = 8;
/**
 * The browser gives a lost graphics context back within a moment. After so many ms we stop counting
 * on it.
 */
const PATIENCE_MS = 5000;

/**
 * What the office says now, for good. Its store keeps its objects, and writes a whole new state into
 * those of the old one.
 */
function copyOf<T>(part: T): T {
  return JSON.parse(JSON.stringify(part));
}

export interface OfficeCanvasHandle {
  /** Moves the camera and shows what it sees then. Passes on whether that changed anything. */
  look(move: (camera: Camera) => boolean): boolean;
}

export interface OfficeCanvasProps {
  data: OfficeData;
  mode: FloorMode;
  /** The room, or the plan of it. */
  perspective: FloorPerspective;
  /** The time, for how long somebody has been free. */
  now: number;
  selectedId: string | null;
  /** Where the floor is on the screen. Whoever keeps it finds the floor as they left it. */
  camera: Camera;
  /** What draws the floor from the start: WebGL2, unless one wants to compare (ADR-0028). */
  preference?: FloorOptions['preference'];
  /** What lies over the stage. Nothing that gets the focus ends up under it (WCAG 2.4.11). */
  covers?: () => Iterable<Element>;
  onPick: (agentId: string) => void;
  /** Somebody is stuck: what is wrong? */
  onAlert: (agentId: string) => void;
  onHire: (slotId: string) => void;
  onHotspot: (spot: Spot) => void;
  /** The view has changed. */
  onView?: (camera: Camera) => void;
  /** The canvas started, lost its graphics context, got it back or failed. */
  onState?: (state: RendererState) => void;
  /** At the end of each frame's work. */
  onFrame?: (floor: FloorView) => void;
  ref?: (floor: OfficeCanvasHandle) => void;
}

export function OfficeCanvas(props: OfficeCanvasProps) {
  let stage!: HTMLDivElement;
  let picture!: HTMLDivElement;
  let notice!: HTMLDivElement;
  let overlay!: OverlayHandle;
  let gone = false;
  const { camera } = props;
  const [floor, setFloor] = createSignal<FloorView>();
  const [state, setState] = createSignal<RendererState>('starting');
  /** Only then there are frames that take names and chips along. */
  const drawing = () => state() === 'ready';
  /** What is on the canvas. */
  const [canvas, setCanvas] = createSignal<FloorModel | null>(null);
  /** Whether the canvas shows the office as it is now. */
  const [drawn, setDrawn] = createSignal(false);
  /** The floor cannot be drawn. That is so until it has been. */
  const [trouble, setTrouble] = createSignal(false);
  let patience: ReturnType<typeof setTimeout> | undefined;

  /** Another object whenever anything about it has changed, and only then. */
  const layout = createMemo(() => copyOf(props.data.layout));
  const model = createMemo(() =>
    floorModel(props.data, { mode: props.mode, perspective: props.perspective, selectedId: props.selectedId, reducedMotion: reducedMotion() }, layout()),
  );
  /**
   * The model as far as the canvas shows it: a new wing is not there before it is built, and then
   * with everybody in it. So is the other way to look at the office.
   */
  const shown = createMemo<FloorModel>((before) => {
    const [next, there] = [model(), drawing() ? canvas() : null];
    if (!before || !there || (there.perspective === next.perspective && !diffLayout(there.layout, next.layout).resized)) return next;
    // The office may not know all of them any more.
    return { ...before, people: before.people.filter((p) => props.data.agents[p.id]) };
  });
  /** Where the camera has the floor, unless there is a canvas that sees to it. */
  const ground = createMemo(() => {
    const { perspective, layout } = model();
    const { projection, bounds } = PERSPECTIVES[perspective];
    return { projection, bounds: bounds(layout.tiles_w, layout.tiles_h) };
  });
  /** Somebody who is on their way. Where nothing is drawn nobody is: they would never arrive. */
  const walker = (agentId: string) => (drawing() ? floor()?.walker(agentId) : undefined);
  /** How bright a beacon is. Without frames it is simply on. */
  const beacon = (agentId: string) => (drawing() ? floor()?.beacon(agentId) : undefined) ?? 1;

  let seen = -1;
  const follow = () => {
    overlay.follow();
    if (camera.version === seen) return;
    seen = camera.version;
    props.onView?.(camera);
  };
  const look = (move: (camera: Camera) => boolean): boolean => {
    const view = floor();
    if (view && drawing()) return view.look(move);
    const moved = move(camera);
    follow();
    return moved;
  };

  props.ref?.({ look });

  const under = (x: number, y: number) => hitTest(targetsOf(shown(), walker, PERSPECTIVES[shown().perspective]), ...camera.screenToWorld(x, y));
  const click = (x: number, y: number) => {
    const hit = under(x, y);
    if (hit?.kind === 'agent') props.onPick(hit.id);
    else if (hit) props.onHire(hit.id);
    // The way around a large floor for whoever cannot drag it (WCAG 2.5.7).
    else if (camera.zoom > camera.fitZoom) look(() => camera.reveal(...camera.screenToWorld(x, y), Infinity, Infinity, ZOOM_STEP_MS));
  };
  /** Where something is on the stage. */
  const boxOf = (el: Element): Bounds => {
    const [{ left, top, width, height }, view] = [el.getBoundingClientRect(), stage.getBoundingClientRect()];
    return { x: left - view.left, y: top - view.top, w: width, h: height };
  };
  /** Whatever the Tab key reaches comes into view. */
  const onFocusIn = ({ target }: FocusEvent) => {
    if (!(target instanceof HTMLElement) || target === picture || !target.matches(':focus-visible')) return;
    const { x, y, w, h } = boxOf(target);
    const covers = [...(props.covers?.() ?? []), ...(trouble() ? [notice] : [])].map(boxOf);
    const middle = camera.screenToWorld(x + w / 2, y + h / 2);
    look(() => camera.reveal(...middle, w / 2 + FOCUS_ROOM, h / 2 + FOCUS_ROOM, ZOOM_STEP_MS, covers));
  };
  /** The stage as the camera wants to know it: how large it is, and its padding. */
  const measure = (): [width: number, height: number, margins: Margins] => {
    const style = getComputedStyle(stage);
    const px = (length: string) => parseFloat(length) || 0;
    const margins = { top: px(style.paddingTop), right: px(style.paddingRight), bottom: px(style.paddingBottom), left: px(style.paddingLeft) };
    return [stage.clientWidth, stage.clientHeight, margins];
  };

  onMount(() => {
    const { bounds, projection } = ground();
    camera.setFloor(bounds, 0, projection);
    if (camera.fitted) camera.fitToViewport(bounds, ...measure());
    // Somebody moved it, and comes back to it.
    else camera.resize(...measure());
    follow();
    // Before the canvas has one of its own: that one knows of the size only.
    const observer = new ResizeObserver(() => look(() => camera.resize(...measure())));
    observer.observe(stage);
    const ignoreGestures = watchGestures(stage, { camera, look, click, clickable: (x, y) => under(x, y) !== null });
    onCleanup(() => {
      gone = true;
      clearTimeout(patience);
      observer.disconnect();
      ignoreGestures();
      floor()?.dispose();
    });
    open();
  });

  const tell = (next: RendererState) => {
    setState(next);
    clearTimeout(patience);
    if (next !== 'ready') setDrawn(false);
    if (next === 'failed') setTrouble(true);
    if (next === 'lost') patience = setTimeout(() => setTrouble(true), PATIENCE_MS);
    props.onState?.(next);
  };
  const open = () => {
    setState('starting');
    start().catch((e) => {
      if (gone) return;
      console.error('[office] the floor cannot be loaded', e);
      tell('failed');
    });
  };
  /** Starts anew, with a canvas and a graphics context of its own. */
  const retry = () => {
    floor()?.dispose();
    setFloor(undefined);
    open();
  };
  /** The notice goes. If the focus was on it, it goes to what is there instead. */
  const recovered = () => {
    const focused = notice.contains(document.activeElement);
    setTrouble(false);
    if (focused) picture.focus({ preventScroll: true });
  };
  const start = async () => {
    const { createFloor } = await import('./index');
    if (gone) return;
    const view = createFloor(picture, {
      camera,
      preference: props.preference,
      walkMsPerTile: Number(getComputedStyle(picture).getPropertyValue('--walk-ms-per-tile')) || undefined,
      onState: tell,
      onFrame: (view) => {
        setCanvas(view.model);
        setDrawn(view.model !== null && !view.pending);
        if (drawn() && trouble()) recovered();
        follow();
        props.onFrame?.(view);
      },
    });
    setFloor(view);
    tell(view.state);
  };

  // Without frames nobody moves the camera bit by bit, or tells it that the office has grown or is
  // looked at from somewhere else.
  createEffect(() => {
    const [instant, { bounds, projection }] = [reducedMotion() || !drawing(), ground()];
    look(() => {
      const { version } = camera;
      camera.instant = instant;
      if (!drawing()) camera.setFloor(bounds, 0, projection);
      return camera.version !== version;
    });
  });
  createEffect(() => floor()?.update(model()));

  /** Walks the canvas has heard of, and when the office counts them as over. */
  let known = new Map<string, number>();
  createEffect(() => {
    const view = floor();
    if (!view) {
      // The next canvas has heard of none.
      known = new Map();
      return;
    }
    // Somebody may have something for two colleagues at once.
    const listed = new Map(props.data.walks.map((w) => [`${w.agentId} ${w.toAgentId} ${w.startedAt} ${w.label}`, copyOf(w)]));
    // The page lists a walk until it is over, and the office for longer. A fresh snapshot knows of
    // none: nobody is on their way.
    const now = Date.now();
    if (!listed.size && [...known.values()].some((until) => until > now)) view.stopWalks();
    for (const [key, walk] of listed) if (!known.has(key) && walk.until > now) view.walk(walk);
    known = new Map(Array.from(listed, ([key, { until }]) => [key, until]));
  });

  return (
    <>
      <div class="office-canvas" ref={stage} onFocusIn={onFocusIn}>
        <div class="office-canvas__picture" role="img" aria-label={floorSummary(shown())} aria-busy={drawn() || trouble() ? undefined : 'true'} tabindex="-1" ref={picture} />
        <OverlayLayer
          data={props.data}
          model={shown()}
          camera={camera}
          walker={walker}
          beacon={beacon}
          now={props.now}
          onPick={props.onPick}
          onAlert={props.onAlert}
          onHire={props.onHire}
          onHotspot={props.onHotspot}
          ref={(handle) => (overlay = handle)}
        />
        {/* Nobody sees this. Its styles say what it is for. */}
        <Show when={shown().perspective === 'plan'}>
          <div class="floor-rehearsal" />
        </Show>
      </div>
      <Show when={trouble()}>
        <div class="office-canvas__notice" ref={notice}>
          <Notice
            tone="error"
            role="status"
            title="The floor could not be drawn"
            action={
              <Button size="sm" busy={state() === 'starting' || drawing()} onClick={retry}>
                Try again
              </Button>
            }
          >
            Names, desks and places still work.
          </Notice>
        </div>
      </Show>
    </>
  );
}
