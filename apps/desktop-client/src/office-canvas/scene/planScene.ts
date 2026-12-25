// The office from above on the canvas (plan P3.11): its room, what changes in it, the desks and the
// ways of whoever brings somebody something. People are not in here: seen from above they are their
// names, which the overlay moves. So the canvas draws when the office changes and not in every frame
// in which somebody walks. No view of the office asks less of a computer.

import { Container, type Graphics } from 'pixi.js';
import type { FloorModel } from '../floorModel';
import type { FloorMode } from '../palette';
import type { Trip } from '../pathfinding/astar';
import type { Walker } from '../pathfinding/walker';
import { PLAN, wingToCome } from '../planView';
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

export class PlanScene {
  /** A render group: PixiJS goes through it only when something in it has changed. */
  readonly node = new Container({ isRenderGroup: true, visible: false });
  private readonly room = new Sheet();
  private readonly work = new Sheet();
  private readonly places = new Container();
  private readonly desks = new Map<string, Sheet>();
  private readonly ways = new Container();
  private readonly routes = new Map<Trip, Graphics>();
  /** Drawings of ways that nobody is on any more. The next one takes over from them. */
  private readonly spare: Graphics[] = [];
  private mode: FloorMode = 'day';

  constructor() {
    this.node.addChild(this.room.node, this.work.node, this.places, this.ways);
  }

  /** Shows the office like this from now on, and draws only what is not there yet. */
  show({ layout, mode, board, runnersBusy, desks }: FloorModel): void {
    const { tiles_w, tiles_h, zones } = layout;
    // Desks and chairs are not in it: a hire draws a desk and nothing else.
    const furniture = layout.furniture.filter((f) => f.kind !== 'DESK' && f.kind !== 'CHAIR');
    this.room.show([mode, tiles_w, tiles_h, zones, furniture, wingToCome(layout)], (g) => drawRoom(g, layout, mode));
    this.work.show([mode, furniture, board, runnersBusy], (g) => drawWork(g, layout, board, runnersBusy, mode));
    for (const desk of desks) {
      const { id, x, y, seat, state, papers } = desk;
      const sheet = this.desk(id);
      sheet.node.position.set(...PLAN.project(x, y));
      sheet.show([mode, state, papers > 0, seat.x - x, seat.y - y], (g) => drawDesk(g, desk, mode));
    }
    for (const [id, { node }] of this.desks) {
      if (desks.some((desk) => desk.id === id)) continue;
      this.desks.delete(id);
      node.destroy();
    }
    if (mode !== this.mode) for (const [trip, way] of this.routes) drawRoute(way.clear(), trip, mode);
    this.mode = mode;
  }

  /**
   * Shows the ways of whoever is on their way to a colleague. True if that is another picture than
   * before.
   */
  update(walkers: Iterable<Walker>): boolean {
    const trips = Array.from(walkers).flatMap(({ phase, fade, trip }) => (phase === 'out' && !fade ? [trip] : []));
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

  private desk(id: string): Sheet {
    let sheet = this.desks.get(id);
    if (!sheet) {
      sheet = new Sheet();
      this.desks.set(id, sheet);
      this.places.addChild(sheet.node);
    }
    return sheet;
  }
}
