// Everything on the floor that changes while people work (plan P3.4, P3.7, P3.9): desks, people at
// their places and on their way, their signals, and who stands in front of whom. What was made once
// is used again, so that nothing is created while people walk.

import { Container } from 'pixi.js';
import type { WalkInfo } from '../../data/state';
import type { FloorPoint } from '../../protocol';
import type { FloorModel, PersonModel } from '../floorModel';
import type { Pose } from '../hitTest';
import type { FloorMode } from '../palette';
import { BURST_MS, packetColour, WalkController, type Walker } from '../pathfinding/walker';
import { depthKey, project } from '../projection';
import type { Signals } from '../signals';
import { Figure, Halo, pulseOutline, StandingFigure } from './avatars';
import { DepthLayer, type Standing } from './depthLayer';
import { Workplace } from './desks';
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

export interface DynamicUpdate {
  /** When somebody on their way looks different next (`Infinity` once nobody is on their way). */
  readonly due: number;
  /** True if any visible transform, opacity, pose, packet, route, or depth order changed. */
  readonly dirty: boolean;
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
  private readonly walks = new WalkController();
  /** Travellers who are back. The next one to set out takes over from them. */
  private readonly spare: Traveller[] = [];
  private mode: FloorMode = 'day';

  constructor(
    private readonly prints: Prints,
    private readonly signals: Signals,
  ) {
    this.standing = this.layer.node;
  }

  /** Shows or hides all dynamic layers (e.g. while recovering from context loss). */
  setVisible(visible: boolean): void {
    this.marks.visible = visible;
    this.standing.visible = visible;
  }

  /** The room was built: its furniture takes the place of the old one's. */
  furnish(furniture: readonly Standing[]): void {
    for (const thing of this.furniture) this.layer.remove(thing);
    for (const thing of furniture) this.layer.add(thing);
    this.furniture = furniture;
  }

  /** Shows these desks and people from now on. */
  show({ layout, mode, reducedMotion, desks, people }: FloorModel, now: number): void {
    this.mode = mode;
    const deskIds = new Set(desks.map((d) => d.id));
    for (const desk of desks) this.workplace(desk.id).show(desk);
    const places = new Map<string, FloorPoint>();
    for (const person of people) {
      if (person.desk !== null && !deskIds.has(person.desk)) continue;
      this.seat(person);
      places.set(person.id, person.at);
    }
    for (const [id, person] of this.people) if (!places.has(id)) this.dismiss(person);
    for (const [id, place] of this.workplaces) if (!deskIds.has(id)) this.clear(id, place);

    this.walks.setReducedMotion(reducedMotion, now);
    this.walks.setFloor(layout, places, now);
    for (const { id, state } of people) if (state === 'paused' || state === 'error') this.walks.interrupt(id, now);
  }

  /** Somebody brings a colleague something. They set out with the next frame, or once they are back from another walk. */
  walk(walk: WalkInfo): void {
    this.walks.add(walk);
  }

  /** The office's clock was set back: nobody can go on from where they are. */
  stopWalks(now: number): void {
    this.walks.reset(now);
  }

  /** Puts everyone where they are at `now`, on the office's clock, and shows the signals as they are. Gives when somebody on their way looks different next. */
  update(now: number, startNew = true): DynamicUpdate {
    const due = this.walks.update(now, startNew);
    const { width } = this.signals.ring;
    this.pulses.seated.grow(width);
    this.pulses.standing.grow(width);
    let routes = false;
    let dirty = false;
    for (const person of this.people.values()) {
      if (this.follow(person, this.walks.walker(person.model.id))) dirty = true;
      this.signal(person);
      routes ||= person.away !== null && person.away.route.node.visible;
    }
    if (this.routes.visible !== routes) {
      this.routes.visible = routes;
      dirty = true;
    }
    if (this.layer.sort()) dirty = true;
    return { due, dirty };
  }

  /** Explicitly destroys all dynamic nodes and owned GraphicsContexts (e.g. `Route.end`). */
  destroy(): void {
    this.furniture = [];
    this.workplaces.clear();
    this.people.clear();
    this.spare.length = 0;
    if (!this.marks.destroyed) this.marks.destroy({ children: true, context: true });
    if (!this.standing.destroyed) this.standing.destroy({ children: true, context: true });
    this.pulses.seated.destroy();
    this.pulses.standing.destroy();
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
    // Detach any remaining figures before destroying the chair container so no live Person is destroyed.
    place.seat.removeChildren();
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
    const person: Person = { model, ...home, away: null };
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

  /** Draws somebody where the walk has them: at their own place, on their way, or fading from one to the other. */
  private follow(person: Person, walker: Walker | undefined): boolean {
    const share = walker?.away ?? 0;
    let dirty = appear(person.figure.node, 1 - share);
    if (appear(person.halo.node, 1 - share)) dirty = true;
    if (!walker || share === 0) {
      if (this.comeBack(person)) dirty = true;
      return dirty;
    }
    if (!person.away) {
      person.away = this.setOut(person.model);
      dirty = true;
    }
    const { figure, halo, standing, route } = person.away;
    if (stand(standing, walker.x, walker.y)) dirty = true;
    if (halo.node.position.x !== figure.node.position.x || halo.node.position.y !== figure.node.position.y) {
      halo.node.position.copyFrom(figure.node.position);
      dirty = true;
    }
    if (appear(figure.node, share)) dirty = true;
    if (appear(halo.node, share)) dirty = true;
    const { walk, phase, since, trip, fade, walked } = walker;
    if (figure.step(fade ? 0 : walked)) dirty = true;
    if (phase !== 'stopped') {
      // Without a walk to see, the packet itself shows the handoff: it stays beside the colleague and does not burst.
      if (figure.carry(phase === 'out' || (fade && phase !== 'home') ? packetColour(walk) : null)) dirty = true;
    }
    if (figure.burst(phase === 'burst' && !fade ? since / BURST_MS : null)) dirty = true;
    if (route.show(phase === 'out' && !fade ? trip : null, this.mode)) dirty = true;
    return dirty;
  }

  /** The pulse of somebody who is working, wherever they are, and the beacon over the desk of somebody who is stuck. */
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

  private comeBack(person: Person): boolean {
    if (!person.away) return false;
    const { figure, halo, route } = person.away;
    appear(figure.node, 0);
    appear(halo.node, 0);
    figure.burst(null);
    figure.carry(null);
    route.show(null, this.mode);
    this.spare.push(person.away);
    person.away = null;
    return true;
  }
}

/** Moves something that stands to a point of the floor. Returns true if it changed. */
function stand(thing: Standing, x: number, y: number): boolean {
  const [px, py] = project(x, y);
  const k = depthKey(x, y);
  if (thing.node.position.x === px && thing.node.position.y === py && thing.k === k) return false;
  thing.node.position.set(px, py);
  thing.k = k;
  return true;
}

/** Shows as much of something as there is, 0 … 1. Returns true if it changed. */
function appear(node: Container, share: number): boolean {
  const visible = share > 0;
  if (node.alpha === share && node.visible === visible) return false;
  node.alpha = share;
  node.visible = visible;
  return true;
}
