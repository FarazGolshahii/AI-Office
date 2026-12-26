// Names, chips and questions over the canvas (plan P3.6): real buttons and text in one layer that
// moves with the camera. Solid builds what lies in it. Where the layer is, and whoever is on their
// way, is written straight to the page in each frame. The plan of the office (plan P3.11) has the
// same buttons at other places, and with another look.

import { batch, createEffect, createMemo, createSignal, For, onCleanup, onMount, Show, untrack } from 'solid-js';
import { StatusGlyph } from '../components/product/Agent';
import type { OfficeData } from '../data/state';
import { statusVar, type VisibleState } from '../design/status';
import { initial, plural } from '../lib/format';
import type { Agent } from '../protocol';
import { agentName, tintInk } from '../stores/selectors';
import { boxAt, type Box, type Size } from './boxes';
import type { Camera } from './camera';
import type { FloorModel, PersonModel } from './floorModel';
import { justHired } from './growth';
import {
  awaitedBy,
  consultLine,
  consultText,
  errandOf,
  labelSize,
  layerStyle,
  lineToHead,
  lineToPlace,
  nameDetails,
  nameLevel,
  openConsults,
  readingOrder,
  spotAcross,
  spotLabel,
  spotsOf,
  stuckText,
  type ConsultLine,
  type Errand,
  type NameLevel,
  type NameText,
  type Spot,
} from './overlayModel';
import type { Walker } from './pathfinding/walker';
import { PERSPECTIVES } from './perspective';
import { EmptySeat, Lamp, Token, You } from './PlanPieces';
import { beaconAt, beaconBox, cardTurns, queueAt, wingNames } from './planView';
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
  /** How bright the beacon of somebody who is stuck is, 0 … 1. */
  beacon: (agentId: string) => number;
  /** The time, for how long somebody has been free. */
  now: number;
  onPick: (agentId: string) => void;
  /** Somebody is stuck: what is wrong? */
  onAlert: (agentId: string) => void;
  onHire: (slotId: string) => void;
  onHotspot: (spot: Spot) => void;
  ref: (overlay: OverlayHandle) => void;
}

/**
 * Things by their id. There is a row for each id, so that a change of a thing keeps its row and the
 * focus in it.
 */
const byId = <T extends { id: string }>(things: () => readonly T[]) => createMemo(() => new Map(things().map((thing) => [thing.id, thing])));

/** What a row is about. When it goes, its row still sees it as it was until the row goes, too. */
const kept = <T extends object>(find: () => T | undefined) => createMemo<T>((last) => find() ?? last!);

/**
 * Somebody's name over their head in the room, with their state and what they are doing. It hides the
 * beacon on their desk, so there is one on it as well.
 */
function Tag(props: { agent: Agent; state: VisibleState; text: NameText; beacon: (el: HTMLElement) => void }) {
  return (
    <>
      <span class="floor-name__token" aria-hidden="true" style={{ background: props.agent.avatar_tint, color: tintInk(props.agent.avatar_tint) }}>
        {initial(props.agent.name)}
      </span>
      <StatusGlyph state={props.state} />
      <span class="floor-name__text">
        {props.text.name}
        <Show when={props.text.role}>{(role) => <span aria-hidden="true">{` · ${role()}`}</span>}</Show>
      </span>
      <Show when={props.text.bubble}>
        {(bubble) => (
          <>
            {' '}
            <span class="floor-name__bubble">{bubble()}</span>
          </>
        )}
      </Show>
      <Show when={props.state === 'error'}>
        <span class="floor-name__beacon" aria-hidden="true" ref={props.beacon} />
      </Show>
    </>
  );
}

export function OverlayLayer(props: OverlayLayerProps) {
  let layer!: HTMLDivElement;
  const plan = () => props.model.perspective === 'plan';
  const view = createMemo(() => PERSPECTIVES[props.model.perspective]);
  const [base, setBase] = createSignal(1);
  const [scale, setScale] = createSignal(1);
  const [fitZoom, setFitZoom] = createSignal(1);
  const [level, setLevel] = createSignal<NameLevel>('tag');
  const tight = createMemo(() => scale() < view().tightBelow);
  /** How many world px a CSS px of a name takes up. */
  const px = () => labelSize(level(), fitZoom()) / base();
  /**
   * Esc puts away the words that a token, a dot or a small open desk shows while the pointer or the
   * focus is on it (WCAG 1.4.13).
   */
  const [hushed, setHushed] = createSignal(false);

  const desks = byId(() => readingOrder(props.model.desks));
  const people = byId(() => props.model.people);
  const spots = byId(() => spotsOf(props.model.layout.hotspots));
  /** The open questions, by who asks. */
  const consults = createMemo(() => new Map(openConsults(props.data, people()).map((c) => [c.from_agent_id, c])));
  /** Whom or what each of those who wait waits for. A question that is open has a line of its own. */
  const awaited = createMemo(() => {
    const all = new Map<string, PersonModel | Spot>();
    for (const id of people().keys()) {
      const agent = props.data.agents[id];
      const what = agent && !consults().has(id) ? awaitedBy(props.data, agent) : null;
      if (!what) continue;
      const there = 'agentId' in what ? people().get(what.agentId) : [...spots().values()].find((spot) => spot.kind === what.place);
      if (there) all.set(id, there);
    }
    return all;
  });
  const owners = createMemo(() => new Map(props.model.people.map((p) => [p.desk, p.id])));
  const wings = createMemo(() => (plan() ? wingNames(props.model.layout) : []));

  /**
   * How large each name and each chip is at zoom 1, in CSS px, by whose it is. The words change that,
   * the level and the font.
   */
  const measured = new Map<string, HTMLElement>();
  const [sizes, setSizes] = createSignal<ReadonlyMap<string, Size>>(new Map());
  const sizing = new ResizeObserver(() => setSizes(new Map(Array.from(measured, ([id, el]) => [id, [el.offsetWidth, el.offsetHeight]]))));
  /** Has an eye on the size of a name or a chip, until the function it gives is called. */
  const measure = (id: string, el: HTMLElement) => {
    measured.set(id, el);
    sizing.observe(el);
    return () => {
      sizing.unobserve(el);
      measured.delete(id);
    };
  };
  /**
   * What the chips cover, and in the plan the beacons, which are on their desks in the room. In the
   * plan the places are along the walls, where no question gets.
   */
  const chips = createMemo(() => {
    const open = [...desks().values()].map(({ id, x, y }) => [id, view().hireAt({ x, y })] as const);
    const places = plan() ? [] : [...spots().values()].map((spot) => [spot.id, view().spotAt(spot), spotAcross(spot.kind, tight())] as const);
    const boxes = [...open, ...places].flatMap(([id, at, across]) => {
      const size = sizes().get(id);
      return size ? [boxAt(at, size, px(), across)] : [];
    });
    return [...boxes, ...(plan() ? [...desks().values()].filter((desk) => desk.state === 'error').map((desk) => beaconBox(desk, px())) : [])];
  });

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
        setScale(camera.scale);
        setFitZoom(camera.fitZoom);
        setLevel(nameLevel(camera.zoom));
      });
    }
    for (const catchUp of followers) catchUp();
  };

  /**
   * Runs `place` now and after every change of what it reads, in each frame while something about it
   * moves, and once more when that is over.
   */
  const keepWith = (moves: () => boolean, place: () => void) => {
    let moving = false;
    const catchUp = () => {
      const was = moving;
      moving = moves();
      if (moving || was) place();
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
  /** Keeps an element where `place` says. */
  const pinned = (place: () => Pt) => (el: HTMLElement) => createEffect(() => put(el, place()));

  /** Has an element blink as somebody's beacon does. */
  const blinks = (agentId: string) => (el: HTMLElement | SVGElement) =>
    keepWith(
      () => props.beacon(agentId) < 1,
      () => {
        const bright = props.beacon(agentId);
        el.style.opacity = bright < 1 ? bright.toFixed(3) : '';
      },
    );

  /** What draws a question, by who asks it. */
  const drawQuestion = new Map<string, (line: ConsultLine) => void>();
  /**
   * Each question belongs between its two, wherever they are. It hides nobody and no chip, and none
   * that was asked before it, and nothing hides it. Whoever passes by does not disturb it: everybody
   * else is taken to be at their own place.
   */
  keepWith(
    () => [...consults().values()].some((c) => (props.walker(c.from_agent_id) ?? props.walker(c.to_agent_id)) !== undefined),
    () => {
      const before: Box[] = [];
      for (const { from_agent_id, to_agent_id } of consults().values()) {
        const [from, to] = [people().get(from_agent_id), people().get(to_agent_id)];
        if (!from || !to) continue;
        const head = (person: PersonModel) => view().headOf(person, person === from || person === to ? props.walker(person.id) : undefined);
        const taken = [...people().values()].flatMap((person) => {
          const size = sizes().get(person.id);
          return size ? view().nameBoxes(person, head(person), px(), size, level()) : [];
        });
        const line = consultLine(head(from), head(to), view().levelOf(head(from), head(to)), [...taken, ...chips(), ...before], px());
        before.push(line.box);
        drawQuestion.get(from_agent_id)?.(line);
      }
    },
  );

  /** A dotted line between two places. Its path is in world px. */
  const Line = (line: { ref: (path: SVGPathElement) => void }) => (
    <svg class="floor-line" aria-hidden="true">
      <path ref={line.ref} transform={`scale(${base()})`} />
    </svg>
  );

  /**
   * Somebody asks a colleague something. The bubble says what, and shows whoever asks. When it goes
   * while it has the focus, that goes `back`.
   */
  const Question = (row: { id: string; back: () => void }) => {
    let path!: SVGPathElement;
    let bubble!: HTMLButtonElement;
    const consult = kept(() => consults().get(row.id));
    const text = () => consultText(props.data, consult());
    const draw = (line: ConsultLine) => {
      path.setAttribute('d', line.path);
      put(bubble, line.bubble);
    };
    drawQuestion.set(row.id, draw);
    onCleanup(() => {
      // Whoever moves to another desk has a new one already.
      if (drawQuestion.get(row.id) === draw) drawQuestion.delete(row.id);
      if (bubble === document.activeElement) row.back();
    });
    return (
      <>
        <Line ref={(el) => (path = el)} />
        <button type="button" class="floor-question" aria-label={text()} title={text()} ref={bubble} onClick={() => props.onPick(row.id)}>
          <span>?</span>
        </button>
      </>
    );
  };

  /** From whoever waits to what they wait for, wherever the two are. */
  const Wait = (row: { id: string }) => {
    let path!: SVGPathElement;
    const person = kept(() => people().get(row.id));
    const goal = kept(() => awaited().get(row.id));
    const head = (who: PersonModel) => view().headOf(who, props.walker(who.id));
    /** From here to there. */
    const line = (from: Pt, to: PersonModel | Spot): string => {
      if ('kind' in to) return lineToPlace(from, view().lineEnd(to, px()));
      const end = head(to);
      return lineToHead(from, end, view().levelOf(from, end));
    };
    keepWith(
      () => (props.walker(row.id) ?? props.walker(goal().id)) !== undefined,
      () => path.setAttribute('d', line(head(person()), goal())),
    );
    return <Line ref={(el) => (path = el)} />;
  };

  /**
   * Somebody is stuck and needs you. In the plan one can press the sign that says so. When it goes
   * while it has the focus, that goes `back`.
   */
  const Beacon = (row: { id: string; desk: string; back: () => void }) => {
    let el!: HTMLButtonElement;
    const agent = kept(() => props.data.agents[row.id]);
    const desk = kept(() => desks().get(row.desk));
    const text = () => stuckText(props.data, agent());
    const pin = pinned(() => beaconAt(desk()));
    onCleanup(() => el === document.activeElement && row.back());
    return (
      <button
        type="button"
        class="floor-beacon"
        aria-label={text()}
        title={text()}
        ref={(button) => {
          el = button;
          pin(button);
        }}
        onClick={() => props.onAlert(row.id)}
      >
        <Lamp ref={blinks(row.id)} />
      </button>
    );
  };

  const Name = (row: { id: string; ref?: (el: HTMLElement) => void }) => {
    let place!: HTMLDivElement;
    let el!: HTMLButtonElement;
    const agent = kept(() => props.data.agents[row.id]);
    const person = kept(() => people().get(row.id));
    const [errand, setErrand] = createSignal<Errand>();
    /** Whether what they carry has more room on their left. */
    const [turned, setTurned] = createSignal(false);
    /** Somebody who was just hired comes in, as their desk does. */
    const comesIn = opened && justHired(person().hired, Date.now());
    const text = createMemo(() => view().nameText(props.data, agent(), person().selected, errand()));
    const card = () => (turned() ? 'left' : 'right');
    /** The focus comes back from something of theirs that goes. */
    const back = () => el.focus({ preventScroll: true });

    // All of a name in the room. In the plan it is the words alone: tokens are all as large.
    createEffect(() => !plan() && onCleanup(measure(row.id, el)));
    const walker = () => props.walker(row.id);
    keepWith(
      () => walker() !== undefined,
      () => {
        const going = walker();
        const head = view().headOf(person(), going);
        const there = view().presence(going);
        setErrand(errandOf(going));
        setTurned(plan() && cardTurns(head, px(), props.model.layout.tiles_w));
        place.style.transform = `translate(${at(view().nameAt(head)).join(', ')})`;
        place.style.opacity = there < 1 ? there.toFixed(3) : '';
      },
    );

    // Whoever walks is moved in each frame. So their place is an element that has nothing but a
    // transform: browsers move that without working out the style of the name or painting it again.
    return (
      <>
        <div
          class="floor-person"
          data-walking={errand() === undefined ? undefined : 'true'}
          data-selected={person().selected ? 'true' : undefined}
          data-standing={person().desk === null ? 'true' : undefined}
          data-card={text().parcel ? card() : undefined}
          ref={place}
        >
          <button
            type="button"
            class={plan() ? 'floor-token' : 'floor-name'}
            ref={(button) => {
              el = button;
              row.ref?.(button);
            }}
            style={{ '--floor-ring': statusVar(person().state) }}
            data-state={person().state}
            data-new={comesIn ? 'true' : undefined}
            aria-pressed={person().selected}
            onClick={() => props.onPick(row.id)}
            onMouseEnter={() => setHushed(false)}
            onFocus={() => setHushed(false)}
          >
            <Show when={plan()} fallback={<Tag agent={agent()} state={person().state} text={text()} beacon={blinks(row.id)} />}>
              <Token agent={agent()} state={person().state} text={text()} measure={(name) => measure(row.id, name)} />
            </Show>
            <span class="visually-hidden">{nameDetails(props.data, agent(), props.now)}</span>
          </button>
        </div>
        <Show when={plan() && errand() !== undefined}>
          <EmptySeat name={text().parcel && agent().name} place={person().desk === null ? 'the board' : 'desk'} ref={pinned(() => view().headOf(person(), undefined))} />
        </Show>
        <Show when={consults().has(row.id)}>
          <Question id={row.id} back={back} />
        </Show>
        <Show when={awaited().has(row.id)}>
          <Wait id={row.id} />
        </Show>
        <Show when={plan() && person().state === 'error' && person().desk}>{(desk) => <Beacon id={row.id} desk={desk()} back={back} />}</Show>
      </>
    );
  };

  const Hire = (row: { desk: string; ref: (el: HTMLElement) => void }) => {
    const desk = kept(() => desks().get(row.desk));
    const pin = pinned(() => view().hireAt(desk()));
    return (
      <button
        type="button"
        class={plan() ? 'floor-open' : 'floor-chip floor-chip--hire'}
        ref={(button) => {
          pin(button);
          createEffect(() => onCleanup(measure(row.desk, button)));
          row.ref(button);
        }}
        onClick={() => props.onHire(row.desk)}
        onMouseEnter={() => setHushed(false)}
        onFocus={() => setHushed(false)}
      >
        <span aria-hidden="true">+</span>
        <span class={plan() ? 'floor-open__word' : 'floor-chip__word'}>{plan() ? 'Open desk' : 'Hire'}</span>
        <span class="visually-hidden">{plan() ? ` ${row.desk}, hire someone for it` : ` someone for open desk ${row.desk}`}</span>
      </button>
    );
  };

  /** How many tasks wait on a desk. In the room one sees them pile up. */
  const Queue = (row: { desk: string; owner: string }) => {
    const desk = kept(() => desks().get(row.desk));
    const waiting = () => `${plural(desk().papers, 'task')} waiting for ${agentName(props.data, row.owner)}`;
    return (
      <Show when={desk().papers > 0}>
        <span class="floor-queue" role="img" aria-label={waiting()} ref={pinned(() => queueAt(desk()))}>
          {desk().papers}
        </span>
      </Show>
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
        {(owner) => (
          <>
            <Name id={owner} ref={keepFocus()} />
            <Show when={plan()}>
              <Queue desk={row.id} owner={owner} />
            </Show>
          </>
        )}
      </Show>
    );
  };

  const Place = (row: { id: string }) => {
    const spot = kept(() => spots().get(row.id));
    const label = () => spotLabel(spot(), props.data.sandbox);
    /** In the plan one sees you at your desk. */
    const you = () => plan() && spot().kind === 'YOUR_DESK';
    const pin = pinned(() => view().spotAt(spot()));
    return (
      <button
        type="button"
        class={you() ? 'floor-token floor-token--you' : 'floor-chip'}
        data-kind={spot().kind}
        style={{ '--floor-across': spotAcross(spot().kind, true) }}
        ref={(button) => {
          pin(button);
          createEffect(() => !plan() && onCleanup(measure(row.id, button)));
        }}
        onClick={() => props.onHotspot(spot())}
      >
        <Show when={you()} fallback={label()}>
          <You place={label()} />
        </Show>
      </button>
    );
  };

  const hush = (e: KeyboardEvent) => e.key === 'Escape' && setHushed(true);
  document.addEventListener('keydown', hush);
  onCleanup(() => document.removeEventListener('keydown', hush));
  props.ref({ follow: () => untrack(follow) });

  // The Tab key goes from desk to desk as one reads them, then to whoever has none, then to the
  // places of the office. The question that somebody asks comes right after their name. What belongs
  // to one of them is in an element of its own. In one list with all the rest, a button would be
  // taken out of the page and put back when something comes before it and after it at once, and the
  // focus would be gone.
  return (
    <div class="floor-overlay" data-view={props.model.perspective} data-level={level()} data-tight={tight() ? 'true' : undefined} data-hushed={hushed() ? 'true' : undefined} ref={layer}>
      <For each={wings()}>
        {(wing) => (
          <span class="floor-wing" data-coming={wing.coming ? 'true' : undefined} style={{ '--floor-room': wing.width }} ref={pinned(() => wing.at)}>
            {wing.name}
          </span>
        )}
      </For>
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
