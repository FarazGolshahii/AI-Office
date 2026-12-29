// Everything on the floor that changes while people work (plan P3.4, P3.7 – P3.9): desks, people at
// their places and on their way, new ones, their signals, and who stands in front of whom. What was
// made once is used again, so that nothing is created while people walk.

import { Container, type PointData } from 'pixi.js';
import type { WalkInfo } from '../../data/state';
import type { FloorPoint } from '../../protocol';
import type { FloorModel, PersonModel } from '../floorModel';
import { entryAt, justHired, type LayoutChange } from '../growth';
import type { Pose } from '../hitTest';
import type { FloorMode } from '../palette';
import { BURST_MS, packetColour, WalkController, type Walker } from '../pathfinding/walker';
import { depthKey, project } from '../projection';
import type { Signals } from '../signals';
import { Figure, Halo, pulseOutline, StandingFigure } from './avatars';
import { DepthLayer, type Standing } from './depthLayer';
import { appear, Workplace } from './desks';
import type { Prints } from './prints';
import { Route } from './routes';

/** Somebody on their feet. */
interface Upright {
  readonly figure: StandingFigure;
  readonly halo: Halo;
  readonly standing: Standing;
}

/** Somebody who is not at their own place. */
interface Traveller extends Upright {
  readonly route: Route;
}

interface Person {
  model: PersonModel;
  /** At their own place: in a chair or, the Scrum Master, on their feet at the board. */
  readonly figure: Figure;
  readonly halo: Halo;
  readonly standing: Standing | null;
  /** While a walk takes them somewhere else. */
  away: Traveller | null;
}

export class DynamicScene {
  /** What lies on the floor: routes, halos and the ring around the selected person. */
  readonly marks = new Container();
  /** What stands on it, the farthest first. */
  readonly standing: Container;
  /** A render group of its own: it changes when somebody sets out or arrives, not while they walk. */
  private readonly routes = this.marks.addChild(new Container({ isRenderGroup: true, visible: false }));
  private readonly layer = new DepthLayer();
  private readonly pulses = { seated: pulseOutline('seated'), standing: pulseOutline('standing') };
  private furniture: readonly Standing[] = [];
  private readonly workplaces = new Map<string, Workplace>();
  private readonly people = new Map<string, Person>();
  private readonly walks: WalkController;
  /** Whoever was dismissed on their way. They fade where they are. */
  private readonly leaving = new Map<string, Traveller>();
  /** Desks that are coming in: since when, and how much of each is there. */
  private readonly entries = new Map<string, { readonly since: number; share: number }>();
  /** Travellers who are back. The next one to set out takes over from them. */
  private readonly spare: Traveller[] = [];
  private mode: FloorMode = 'day';

  constructor(
    private readonly prints: Prints,
    private readonly signals: Signals,
    walkMsPerTile?: number,
  ) {
    this.standing = this.layer.node;
    this.walks = new WalkController(walkMsPerTile);
  }

  /** The room was built: its furniture takes the place of the old one's. */
  furnish(furniture: readonly Standing[]): void {
    for (const thing of this.furniture) this.layer.remove(thing);
    for (const thing of furniture) this.layer.add(thing);
    this.furniture = furniture;
  }

  /**
   * Shows these desks and people from now on. With a `change` of the floor plan, whoever was just
   * hired comes in.
   */
  show({ layout, mode, reducedMotion, desks, people }: FloorModel, now: number, change?: LayoutChange): void {
    this.mode = mode;
    for (const desk of desks) this.workplace(desk.id).show(desk);
    const places = new Map<string, FloorPoint>();
    for (const person of people) {
      this.seat(person);
      places.set(person.id, person.at);
    }
    for (const [id, person] of this.people) {
      if (places.has(id)) continue;
      if (person.away) this.leaving.set(id, person.away);
      person.away = null;
      this.dismiss(person);
    }
    for (const [id, place] of this.workplaces) if (!desks.some((desk) => desk.id === id)) this.clear(id, place);

    for (const id of change?.freed ?? []) this.entries.delete(id);
    for (const { desk, hired } of people) if (desk !== null && change?.taken.includes(desk) && justHired(hired, now)) this.entries.set(desk, { since: now, share: 0 });
    if (reducedMotion) this.finishEntries();

    this.walks.setReducedMotion(reducedMotion, now);
    this.walks.setFloor(layout, places, now);
    for (const { id, state } of people) if (state === 'paused' || state === 'error') this.walks.interrupt(id, now);
  }

  /**
   * Somebody brings a colleague something. They set out with the next frame, or once they are back
   * from another walk.
   */
  walk(walk: WalkInfo): void {
    this.walks.add(walk);
  }

  /** Somebody who is on their way. Everybody else is at their own place. */
  walker(agentId: string): Walker | undefined {
    return this.walks.walker(agentId);
  }

  /** Everyone who is not simply at their own place. */
  get walkers(): Iterable<Walker> {
    return this.walks.walkers;
  }

  /** Goes through the places people are drawn at, in world px. Whoever fades is at two of them. */
  locate(see: (id: string, at: PointData) => void): void {
    for (const { model, halo, away } of this.people.values()) {
      if (halo.node.visible) see(model.id, halo.node.position);
      if (away) see(model.id, away.figure.node.position);
    }
    for (const [id, { figure }] of this.leaving) see(id, figure.node.position);
  }

  /** The office was read afresh, or its clock was set back: nobody can go on from where they are. */
  stopWalks(now: number): void {
    this.walks.reset(now);
    this.finishEntries();
  }

  /**
   * Puts everyone where they are at `now`, on the office's clock, and shows the signals as they
   * are. Nobody sets out if there is `news` that they have not been shown. Gives when somebody looks
   * different next.
   */
  update(now: number, news = false): number {
    const due = this.walks.update(now, news);
    const { width } = this.signals.ring;
    this.pulses.seated.grow(width);
    this.pulses.standing.grow(width);
    let routes = false;
    for (const person of this.people.values()) {
      this.follow(person, this.walks.walker(person.model.id), this.enter(person.model.desk, now));
      this.signal(person);
      routes ||= person.away !== null && person.away.route.node.visible;
    }
    for (const [id, traveller] of this.leaving) {
      const walker = this.walks.walker(id);
      if (walker) {
        this.move(traveller, walker);
        continue;
      }
      this.rest(traveller);
      this.leaving.delete(id);
    }
    this.routes.visible = routes;
    this.layer.sort();
    return this.entries.size > 0 ? now : due;
  }

  /**
   * Has everyone who walks and every desk that comes in go on, without showing people: what the plan
   * needs of this scene. Gives when somebody or something looks different next.
   */
  pass(now: number): number {
    const due = this.walks.update(now);
    for (const desk of this.entries.keys()) this.enter(desk, now);
    return this.entries.size > 0 ? now : due;
  }

  /** How much of a desk is there, 0 … 1. That is all of it, unless it is coming in. */
  arrived(desk: string): number {
    return this.entries.get(desk)?.share ?? 1;
  }

  /** Shows as much of a desk that is coming in as there is by now. Gives how much that is. */
  private enter(desk: string | null, now: number): number {
    const entry = desk === null ? undefined : this.entries.get(desk);
    if (desk === null || !entry) return 1;
    entry.share = entryAt(now - entry.since);
    this.workplace(desk).enter(entry.share);
    if (entry.share === 1) this.entries.delete(desk);
    return entry.share;
  }

  private finishEntries(): void {
    for (const desk of this.entries.keys()) this.workplace(desk).enter(1);
    this.entries.clear();
  }

  private workplace(id: string): Workplace {
    let place = this.workplaces.get(id);
    if (!place) {
      place = new Workplace(this.prints);
      this.workplaces.set(id, place);
      this.layer.add(place.desk);
      this.layer.add(place.chair);
    }
    return place;
  }

  private clear(id: string, place: Workplace): void {
    this.workplaces.delete(id);
    for (const thing of [place.desk, place.chair]) {
      this.layer.remove(thing);
      thing.node.destroy({ children: true });
    }
  }

  /** Puts somebody at their own place, a new colleague as well. */
  private seat(model: PersonModel): void {
    const { id, look, state, selected, at, desk } = model;
    let person = this.people.get(id);
    if (person && (person.model.desk === null) !== (desk === null)) {
      // Somebody else is the Scrum Master now.
      this.dismiss(person);
      person = undefined;
    }
    person ??= this.welcome(model);
    person.model = model;
    for (const body of [person, person.away]) {
      body?.figure.dress(look);
      body?.halo.show(state, selected);
    }
    person.halo.node.position.set(...project(at.x, at.y));
    if (person.standing) stand(person.standing, at.x, at.y);
    if (desk === null) return;
    const { seat } = this.workplace(desk);
    if (person.figure.node.parent !== seat) seat.addChild(person.figure.node);
  }

  private welcome(model: PersonModel): Person {
    const home = model.desk === null ? this.upright() : { figure: new Figure(this.prints, 'seated'), halo: this.halo('seated'), standing: null };
    const person: Person = { model, ...home, away: this.leaving.get(model.id) ?? null };
    this.leaving.delete(model.id);
    this.people.set(model.id, person);
    return person;
  }

  private dismiss(person: Person): void {
    this.people.delete(person.model.id);
    this.comeBack(person);
    if (person.standing) this.layer.remove(person.standing);
    person.figure.node.destroy({ children: true });
    person.halo.node.destroy({ children: true });
  }

  private upright(): Upright {
    const figure = new StandingFigure(this.prints);
    const standing: Standing = { node: figure.node, k: 0 };
    this.layer.add(standing);
    return { figure, halo: this.halo('standing'), standing };
  }

  private halo(pose: Pose): Halo {
    const halo = new Halo(this.prints, pose, this.pulses[pose]);
    this.marks.addChild(halo.node);
    return halo;
  }

  /**
   * Draws somebody where the walk has them: at their own place, on their way, or fading from one to
   * the other. `there` is how much of their desk has come in.
   */
  private follow(person: Person, walker: Walker | undefined, there: number): void {
    const share = walker?.away ?? 0;
    appear(person.figure.node, 1 - share);
    appear(person.halo.node, (1 - share) * there);
    if (walker && share > 0) this.move((person.away ??= this.setOut(person.model)), walker);
    else this.comeBack(person);
  }

  /** Shows a traveller where the walk has them, and as much of them as is there. */
  private move({ figure, halo, standing, route }: Traveller, { x, y, away, walk, phase, since, trip, fade, walked }: Walker): void {
    stand(standing, x, y);
    halo.node.position.copyFrom(figure.node.position);
    appear(figure.node, away);
    appear(halo.node, away);
    figure.step(fade ? 0 : walked);
    if (phase !== 'stopped') {
      // Without a walk to see, the packet itself shows the handoff: it stays beside the colleague
      // and does not burst.
      figure.carry(phase === 'out' || (fade && phase !== 'home') ? packetColour(walk) : null);
      figure.burst(phase === 'burst' && !fade ? since / BURST_MS : null);
    }
    route.show(phase === 'out' && !fade ? trip : null, this.mode);
  }

  /**
   * The pulse of somebody who is working, wherever they are, and the beacon over the desk of
   * somebody who is stuck.
   */
  private signal({ model, halo, away }: Person): void {
    const { opacity } = this.signals.ring;
    halo.setPulse(opacity);
    away?.halo.setPulse(opacity);
    if (model.desk !== null) this.workplace(model.desk).setBeacon(this.signals.beacon(model.id));
  }

  private setOut({ look, state, selected }: PersonModel): Traveller {
    let traveller = this.spare.pop();
    if (!traveller) {
      const route = new Route(this.prints);
      this.routes.addChild(route.node);
      traveller = { ...this.upright(), route };
    }
    traveller.figure.dress(look);
    traveller.halo.show(state, selected);
    return traveller;
  }

  private comeBack(person: Person): void {
    if (person.away) this.rest(person.away);
    person.away = null;
  }

  /** Takes a traveller off the floor, for the next one to set out. */
  private rest(traveller: Traveller): void {
    appear(traveller.figure.node, 0);
    appear(traveller.halo.node, 0);
    traveller.route.show(null, this.mode);
    this.spare.push(traveller);
  }
}

/** Moves something that stands to a point of the floor. */
function stand(thing: Standing, x: number, y: number): void {
  const [px, py] = project(x, y);
  thing.node.position.set(px, py);
  thing.k = depthKey(x, y);
}
