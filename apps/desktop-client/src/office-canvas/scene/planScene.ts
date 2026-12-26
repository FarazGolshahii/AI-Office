// The office from above on the canvas (plan P3.11): its room, what changes in it, the desks, the ways
// of whoever brings somebody something, and the packets that land. People are not in here: seen from
// above they are their names, which the overlay moves. So the canvas draws when the office changes
// and not in every frame in which somebody walks. No view of the office asks less of a computer.

import { Container, type Graphics } from 'pixi.js';
import type { DeskModel, FloorModel } from '../floorModel';
import { entryScale } from '../growth';
import type { FloorMode } from '../palette';
import type { Trip } from '../pathfinding/astar';
import { BURST_MS, type Walker } from '../pathfinding/walker';
import { papersAt, PLAN, planHireAt, wingToCome } from '../planView';
import type { Pt } from '../projection';
import { scatter, speckParts } from './avatars';
import { appear } from './desks';
import { drawing } from './isoBox';
import { drawDesk, drawRoom, drawRoute, drawWork } from './planRoom';

/** A drawing that knows what it was made from. */
class Sheet {
  readonly node = drawing();
  private shown = '';

  /** Draws anew if `what` is something else than before. */
  show(what: unknown, draw: (g: Graphics) => void): void {
    const wanted = JSON.stringify(what);
    if (wanted === this.shown) return;
    this.shown = wanted;
    draw(this.node.clear());
  }
}

/** From the corner of a desk to its middle. */
const MIDDLE = planHireAt({ x: 0, y: 0 });

/** Somebody's desk, or the outline of an open one. While somebody's comes in there is some of both. */
class Place {
  readonly node = new Container();
  private readonly outline = new Sheet();
  private readonly desk = new Sheet();
  private taken = true;
  private share = 1;
  private drawOutline = () => {};

  constructor() {
    this.node.addChild(this.outline.node, this.desk.node);
    appear(this.outline.node, 0);
    // It grows from its middle.
    this.desk.node.pivot.set(...MIDDLE);
    this.desk.node.position.set(...MIDDLE);
  }

  /** Shows this desk as it is, all at once. */
  show(desk: DeskModel, mode: FloorMode): void {
    const { x, y, seat, state, papers } = desk;
    this.node.position.set(...PLAN.project(x, y));
    if (state) this.desk.show([mode, state, papers > 0], (g) => drawDesk(g, desk, mode));
    this.drawOutline = () => this.outline.show([mode, seat.x - x, seat.y - y], (g) => drawDesk(g, { ...desk, state: null }, mode));
    this.taken = state !== null;
    if (!this.enter(1) && !this.taken) this.drawOutline();
  }

  /**
   * Shows this much of somebody's desk, 0 … 1, and of the outline the rest. False if that is so
   * already.
   */
  enter(arrived: number): boolean {
    const share = this.taken ? arrived : 0;
    if (share === this.share) return false;
    // Nobody has seen it for a while.
    if (this.share === 1) this.drawOutline();
    this.share = share;
    appear(this.outline.node, 1 - share);
    appear(this.desk.node, share);
    this.desk.node.scale.set(entryScale(share));
    return true;
  }
}

export class PlanScene {
  /** A render group: PixiJS goes through it only when something in it has changed. */
  readonly node = new Container({ isRenderGroup: true, visible: false });
  private readonly room = new Sheet();
  private readonly work = new Sheet();
  private readonly places = new Container();
  private readonly desks = new Map<string, Place>();
  /** A render group of its own, like that of the specks: it changes when somebody sets out or arrives. */
  private readonly ways = new Container({ isRenderGroup: true });
  private readonly routes = new Map<Trip, Graphics>();
  /** Drawings of ways that nobody is on any more. The next one takes over from them. */
  private readonly spare: Graphics[] = [];
  /** The specks of packets that land, and which of them are to be seen: where, and how far they are. */
  private readonly bursts = new Container({ isRenderGroup: true });
  private landed = '[]';
  /** Where a packet lands, by whom it is for. Null is you. */
  private readonly papers = new Map<string | null, Pt>();
  private mode: FloorMode = 'day';

  constructor() {
    this.node.addChild(this.room.node, this.work.node, this.places, this.ways, this.bursts);
  }

  /** Shows the office like this from now on, and draws only what is not there yet. */
  show({ layout, mode, board, runnersBusy, desks, people }: FloorModel): void {
    const { tiles_w, tiles_h, zones } = layout;
    // Desks and chairs are not in it: a hire draws a desk and nothing else.
    const furniture = layout.furniture.filter((f) => f.kind !== 'DESK' && f.kind !== 'CHAIR');
    this.room.show([mode, tiles_w, tiles_h, zones, furniture, wingToCome(layout)], (g) => drawRoom(g, layout, mode));
    this.work.show([mode, furniture, board, runnersBusy], (g) => drawWork(g, layout, board, runnersBusy, mode));
    for (const desk of desks) this.place(desk.id).show(desk, mode);
    for (const [id, { node }] of this.desks) {
      if (desks.some((desk) => desk.id === id)) continue;
      this.desks.delete(id);
      node.destroy({ children: true, context: true });
    }
    this.papers.clear();
    for (const f of furniture) if (f.kind === 'CEO_DESK') this.papers.set(null, papersAt(f));
    for (const { id, desk } of people) {
      const own = desks.find((d) => d.id === desk);
      if (own) this.papers.set(id, papersAt(own));
    }
    if (mode !== this.mode) for (const [trip, way] of this.routes) drawRoute(way.clear(), trip, mode);
    this.mode = mode;
  }

  /**
   * Shows the ways of whoever is on their way to a colleague, the packets that land and as much of
   * each desk as has `arrived`. True if that is another picture than before.
   */
  update(walkers: Iterable<Walker>, arrived: (desk: string) => number): boolean {
    // One may be able to go through them only once.
    const all = [...walkers];
    let changed = this.showWays(all);
    changed = this.land(all) || changed;
    for (const [id, place] of this.desks) changed = place.enter(arrived(id)) || changed;
    return changed;
  }

  private showWays(walkers: readonly Walker[]): boolean {
    const trips = walkers.flatMap(({ phase, fade, trip }) => (phase === 'out' && !fade ? [trip] : []));
    const over = [...this.routes].filter(([trip]) => !trips.includes(trip));
    const begun = trips.filter((trip) => !this.routes.has(trip));
    for (const [trip, way] of over) {
      this.routes.delete(trip);
      way.visible = false;
      this.spare.push(way);
    }
    for (const trip of begun) {
      const way = this.spare.pop() ?? this.ways.addChild(drawing());
      drawRoute(way.clear(), trip, this.mode);
      way.visible = true;
      this.routes.set(trip, way);
    }
    return over.length + begun.length > 0;
  }

  /** Has four specks fly off each packet that lands. False if they are where they were. */
  private land(walkers: readonly Walker[]): boolean {
    const landing = walkers
      .filter(({ phase, fade }) => phase === 'burst' && !fade)
      // Whoever has no desk is handed it.
      .map(({ since, x, y, walk }) => ({ at: this.papers.get(walk.toAgentId) ?? PLAN.project((x + walk.to.x) / 2, (y + walk.to.y) / 2), share: since / BURST_MS }));
    const landed = JSON.stringify(landing);
    if (landed === this.landed) return false;
    this.landed = landed;
    for (const burst of this.bursts.children) burst.visible = false;
    landing.forEach(({ at, share }, i) => {
      const burst = this.bursts.children[i] ?? this.bursts.addChild(new Container({ children: speckParts.map((speck) => speck()) }));
      burst.visible = true;
      scatter(burst, at, share);
    });
    return true;
  }

  private place(id: string): Place {
    let place = this.desks.get(id);
    if (!place) {
      place = new Place();
      this.desks.set(id, place);
      this.places.addChild(place.node);
    }
    return place;
  }
}
