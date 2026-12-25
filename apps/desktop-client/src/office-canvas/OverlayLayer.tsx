// Names, chips and questions over the canvas (plan P3.6): real buttons and text in one layer that
// moves with the camera. Solid builds what lies in it. Where the layer is, and whoever is on their
// way, is written straight to the page in each frame.

import { batch, createEffect, createMemo, createSignal, For, onCleanup, onMount, Show, untrack } from 'solid-js';
import { StatusGlyph } from '../components/product/Agent';
import type { OfficeData } from '../data/state';
import { statusVar } from '../design/status';
import { initial } from '../lib/format';
import type { Hotspot } from '../protocol';
import { tintInk } from '../stores/selectors';
import type { Camera } from './camera';
import type { FloorModel, PersonModel } from './floorModel';
import { justHired } from './growth';
import {
  CHIPS_TOUCH_BELOW,
  consultLine,
  consultText,
  errandOf,
  headOf,
  hireAt,
  labelSize,
  layerStyle,
  nameAt,
  nameBox,
  nameDetails,
  nameLevel,
  nameText,
  openConsults,
  readingOrder,
  spotAt,
  spotLabel,
  spotsOf,
  type Errand,
  type NameLevel,
} from './overlayModel';
import type { Walker } from './pathfinding/walker';
import type { Pt } from './projection';
import './office-canvas.css';

export interface OverlayHandle {
  /**
   * Puts everything where the camera and whoever is on their way are now. Next to nothing if nobody
   * moved.
   */
  follow(): void;
}

export interface OverlayLayerProps {
  data: OfficeData;
  /** Who is where, as the canvas shows it. */
  model: FloorModel;
  camera: Camera;
  /** Somebody who is on their way. Everybody else is at their own place. */
  walker: (agentId: string) => Walker | undefined;
  /** The time, for how long somebody has been free. */
  now: number;
  onPick: (agentId: string) => void;
  onHire: (slotId: string) => void;
  onHotspot: (hotspot: Hotspot) => void;
  ref: (overlay: OverlayHandle) => void;
}

/**
 * Things by their id. There is a row for each id, so that a change of a thing keeps its row and the
 * focus in it.
 */
const byId = <T extends { id: string }>(things: () => readonly T[]) => createMemo(() => new Map(things().map((thing) => [thing.id, thing])));

/** What a row is about. When it goes, its row still sees it as it was until the row goes, too. */
const kept = <T extends object>(find: () => T | undefined) => createMemo<T>((last) => find() ?? last!);

export function OverlayLayer(props: OverlayLayerProps) {
  let layer!: HTMLDivElement;
  const [base, setBase] = createSignal(1);
  const [fitZoom, setFitZoom] = createSignal(1);
  const [level, setLevel] = createSignal<NameLevel>('tag');
  const [tight, setTight] = createSignal(false);
  /**
   * Esc puts away the name that a token or a dot shows while the pointer or the focus is on it
   * (WCAG 1.4.13).
   */
  const [hushed, setHushed] = createSignal(false);

  const desks = byId(() => readingOrder(props.model.desks));
  const people = byId(() => props.model.people);
  const spots = byId(() => spotsOf(props.model.layout.hotspots));
  const consults = byId(() => openConsults(props.data, people()));
  const owners = createMemo(() => new Map(props.model.people.map((p) => [p.desk, p.id])));

  /** How large each name is at zoom 1, in CSS px. Its words change that, its level and the font. */
  const names = new Map<string, HTMLElement>();
  const [sizes, setSizes] = createSignal<ReadonlyMap<string, readonly [width: number, height: number]>>(new Map());
  const sizing = new ResizeObserver(() => setSizes(new Map(Array.from(names, ([id, el]) => [id, [el.offsetWidth, el.offsetHeight]]))));

  const followers = new Set<() => void>();
  let version = -1;
  /** Whoever was here when the layer came is simply there. */
  let opened = false;
  onMount(() => (opened = true));

  const follow = () => {
    const { camera } = props;
    if (camera.version !== version) {
      version = camera.version;
      layer.style.cssText = layerStyle(camera);
      batch(() => {
        setBase(camera.base);
        setFitZoom(camera.fitZoom);
        setLevel(nameLevel(camera.zoom));
        setTight(camera.scale < CHIPS_TOUCH_BELOW);
      });
    }
    for (const catchUp of followers) catchUp();
  };

  /**
   * Runs `place` now and after every change of what it reads, in each frame while somebody is on
   * their way, and once more when they are back.
   */
  const keepWith = (onTheirWay: () => boolean, place: () => void) => {
    let away = false;
    const catchUp = () => {
      const was = away;
      away = onTheirWay();
      if (away || was) place();
    };
    followers.add(catchUp);
    onCleanup(() => followers.delete(catchUp));
    createEffect(place);
  };

  /** A point of the floor as it is at zoom 1. The layer does the rest. */
  const at = ([x, y]: Pt) => [`${(x * base()).toFixed(1)}px`, `${(y * base()).toFixed(1)}px`] as const;
  const put = (el: HTMLElement, point: Pt) => {
    el.style.translate = at(point).join(' ');
  };

  const Name = (row: { id: string; ref?: (el: HTMLElement) => void }) => {
    let place!: HTMLDivElement;
    let el!: HTMLButtonElement;
    const agent = kept(() => props.data.agents[row.id]);
    const person = kept(() => people().get(row.id));
    const [errand, setErrand] = createSignal<Errand>();
    /** Somebody who was just hired comes in, as their desk does. */
    const comesIn = opened && justHired(person().hired, Date.now());
    const text = createMemo(() => nameText(props.data, agent(), person().selected, errand()));

    onMount(() => {
      names.set(row.id, el);
      sizing.observe(el);
    });
    onCleanup(() => {
      names.delete(row.id);
      sizing.unobserve(el);
    });
    const walker = () => props.walker(row.id);
    keepWith(
      () => walker() !== undefined,
      () => {
        setErrand(errandOf(walker()));
        place.style.transform = `translate(${at(nameAt(headOf(person(), walker()))).join(', ')})`;
      },
    );

    // Whoever walks is moved in each frame. So their place is an element that has nothing but a
    // transform: browsers move that without working out the style of the name or painting it again.
    return (
      <div class="floor-person" data-walking={errand() === undefined ? undefined : 'true'} data-selected={person().selected ? 'true' : undefined} ref={place}>
        <button
          type="button"
          class="floor-name"
          ref={(button) => {
            el = button;
            row.ref?.(button);
          }}
          style={{ '--floor-ring': statusVar(person().state) }}
          data-new={comesIn ? 'true' : undefined}
          aria-pressed={person().selected}
          onClick={() => props.onPick(row.id)}
          onMouseEnter={() => setHushed(false)}
          onFocus={() => setHushed(false)}
        >
          <span class="floor-name__token" aria-hidden="true" style={{ background: agent().avatar_tint, color: tintInk(agent().avatar_tint) }}>
            {initial(agent().name)}
          </span>
          <StatusGlyph state={person().state} />
          <span class="floor-name__text">
            {text().name}
            <Show when={text().role}>{(role) => <span aria-hidden="true">{` · ${role()}`}</span>}</Show>
          </span>
          <Show when={text().bubble}>
            {(bubble) => (
              <>
                {' '}
                <span class="floor-name__bubble">{bubble()}</span>
              </>
            )}
          </Show>
          <span class="visually-hidden">{nameDetails(props.data, agent(), props.now)}</span>
        </button>
      </div>
    );
  };

  const Hire = (row: { desk: string; ref: (el: HTMLElement) => void }) => {
    let el!: HTMLButtonElement;
    const desk = kept(() => desks().get(row.desk));
    createEffect(() => put(el, hireAt(desk())));
    return (
      <button
        type="button"
        class="floor-chip floor-chip--hire"
        ref={(button) => {
          el = button;
          row.ref(button);
        }}
        onClick={() => props.onHire(row.desk)}
      >
        <span aria-hidden="true">+</span>
        <span class="floor-chip__word">Hire</span>
        <span class="visually-hidden"> someone for open desk {row.desk}</span>
      </button>
    );
  };

  /**
   * Whoever works at a desk, or the chip to hire somebody for it. When one takes the place of the
   * other the focus stays at the desk.
   */
  const Desk = (row: { id: string }) => {
    let el!: HTMLElement;
    let focused = false;
    const keepFocus = () => {
      onMount(() => focused && el.focus({ preventScroll: true }));
      onCleanup(() => (focused = el === document.activeElement));
      return (next: HTMLElement) => (el = next);
    };
    return (
      <Show when={owners().get(row.id)} keyed fallback={<Hire desk={row.id} ref={keepFocus()} />}>
        {(owner) => <Name id={owner} ref={keepFocus()} />}
      </Show>
    );
  };

  const Place = (row: { id: string }) => {
    let el!: HTMLButtonElement;
    const spot = kept(() => spots().get(row.id));
    createEffect(() => put(el, spotAt(spot())));
    return (
      <button type="button" class="floor-chip" data-kind={spot().kind} ref={el} onClick={() => props.onHotspot(spot())}>
        {spotLabel(spot(), props.data.sandbox)}
      </button>
    );
  };

  /** Somebody asks a colleague something. */
  const Question = (row: { id: string }) => {
    let path!: SVGPathElement;
    let bubble!: HTMLSpanElement;
    const consult = kept(() => consults().get(row.id));
    const from = kept(() => people().get(consult().from_agent_id));
    const to = kept(() => people().get(consult().to_agent_id));
    /**
     * These two wherever they are, everybody else at their own place: whoever passes by does not
     * disturb them.
     */
    const head = (person: PersonModel) => headOf(person, person.id === from().id || person.id === to().id ? props.walker(person.id) : undefined);
    keepWith(
      () => (props.walker(from().id) ?? props.walker(to().id)) !== undefined,
      () => {
        const px = labelSize(level(), fitZoom()) / base();
        const around = [...people().values()].flatMap((person) => {
          const size = sizes().get(person.id);
          return size ? [nameBox(head(person), size[0] * px, size[1] * px)] : [];
        });
        const line = consultLine(head(from()), head(to()), around, px);
        path.setAttribute('d', line.path);
        put(bubble, line.bubble);
      },
    );
    return (
      <>
        <svg class="floor-line" aria-hidden="true">
          <path ref={path} transform={`scale(${base()})`} />
        </svg>
        <span class="floor-question" role="img" aria-label={consultText(props.data, consult())} title={consultText(props.data, consult())} ref={bubble}>
          ?
        </span>
      </>
    );
  };

  const hush = (e: KeyboardEvent) => e.key === 'Escape' && setHushed(true);
  document.addEventListener('keydown', hush);
  onCleanup(() => document.removeEventListener('keydown', hush));
  props.ref({ follow: () => untrack(follow) });

  // Lines lie under everything. The Tab key goes from desk to desk as one reads them, then to
  // whoever has none, then to the places of the office. What belongs to one of them is in an element
  // of its own. In one list with all the rest, a button would be taken out of the page and put back
  // when something comes before it and after it at once, and the focus would be gone.
  return (
    <div class="floor-overlay" data-level={level()} data-tight={tight() ? 'true' : undefined} data-hushed={hushed() ? 'true' : undefined} ref={layer}>
      <For each={[...consults().keys()]}>{(id) => <Question id={id} />}</For>
      <For each={[...desks().keys()]}>
        {(id) => (
          <div>
            <Desk id={id} />
          </div>
        )}
      </For>
      <For each={props.model.people.filter((p) => p.desk === null).map((p) => p.id)}>
        {(id) => (
          <div>
            <Name id={id} />
          </div>
        )}
      </For>
      <For each={[...spots().keys()]}>{(id) => <Place id={id} />}</For>
    </div>
  );
}
