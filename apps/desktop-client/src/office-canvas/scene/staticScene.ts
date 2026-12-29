// The room on the canvas (plan P3.3), and the baked pictures everything on the floor is made of. The
// room has a page of its own, and desks and people have another, so that they stay sharp in a large
// office. Both are baked again only when the floor plan, the theme or the screen's density changes,
// or when the graphics context was lost. Board cards and rack lights are drawn on top of the room
// and never touch it.

import { Container, type Renderer, type Sprite } from 'pixi.js';
import type { FloorLayout } from '../../protocol';
import type { BoardCounts } from '../floorModel';
import { getFloorPalette, type FloorMode } from '../palette';
import { depthKey } from '../projection';
import { avatarPictures } from './avatars';
import { Bake } from './bake';
import { BoardWall } from './boardWall';
import type { Standing } from './depthLayer';
import { deskPictures } from './desks';
import { Outcome } from './outcome';
import { Prints } from './prints';
import { RackLeds } from './racks';
import { roomKey, scenePictures, slabShadow, type ScenePicture } from './room';
import { routePictures } from './routes';

/** How often a room is baked at most. Then it is shown, whatever the graphics have lost of it. */
const TRIES = 3;

interface Scene {
  layout: FloorLayout;
  mode: FloorMode;
  density: number;
  /** Changes with anything that has to be baked again. */
  key: string;
}

/** A scene that is being baked, or was. */
interface Build {
  scene: Scene;
  pictures: ScenePicture[];
  shadow: Sprite;
  /** The room, then desks and people. */
  bakes: Bake[];
  /** What the graphics made of it, once all of it is baked. */
  outcome: Outcome | null;
  /** How often this room has been baked, with this time. */
  tries: number;
}

export class StaticScene {
  /** Every picture that was baked. Whoever is on the floor gets their sprites here. */
  readonly prints = new Prints();
  /** Behind everything: the slab's shadow, the room and the cards on its board. */
  readonly back = new Container();
  /** What stands in the room. A new list whenever the room was built. */
  standing: readonly Standing[] = [];
  /** How often the room was built: once for every change that needs it. */
  builds = 0;
  private wanted: Scene | null = null;
  /** Whether something else is wanted than in the frame before. */
  private fresh = false;
  private coming: Build | null = null;
  private shown: Build | null = null;
  private contexts = 0;
  private readonly board = new BoardWall();
  private racks: RackLeds[] = [];
  private counts: BoardCounts | null = null;
  private runners = 0;

  /** What to show from now on. Costs nothing when it looks the same as before. */
  setScene(layout: FloorLayout, mode: FloorMode, density: number): void {
    const key = `${this.contexts} ${density} ${roomKey(layout, mode)}`;
    this.fresh ||= key !== this.wanted?.key;
    this.wanted = { layout, mode, density, key };
  }

  /** The graphics context was lost and is back: whatever was baked is blank now. */
  contextRestored(): void {
    this.contexts++;
    if (this.wanted) this.setScene(this.wanted.layout, this.wanted.mode, this.wanted.density);
  }

  setBoard(counts: BoardCounts): void {
    this.counts = counts;
    this.hangCards();
  }

  setRunners(busy: number): void {
    this.runners = busy;
    for (const rack of this.racks) rack.setRunners(busy);
  }

  /** How bright the lights of running builds are right now, 0 … 1. */
  setBrightness(level: number): void {
    for (const rack of this.racks) rack.setBrightness(level);
  }

  /** Whether something has to be baked. Then every frame has to call `step`. */
  get pending(): boolean {
    return this.wanted !== null && this.wanted.key !== this.shown?.scene.key;
  }

  /** What all pictures take up on the graphics card, the coming ones as well. */
  get bytes(): number {
    const bakes = [...(this.shown?.bakes ?? []), ...(this.coming?.bakes ?? [])];
    return bakes.reduce((sum, bake) => sum + bake.bytes, 0);
  }

  /**
   * Bakes for about `budget` ms. What is shown stays until everything new is ready and the graphics
   * have lost nothing of it. The frame that swaps it bakes nothing: desks, people and their names are
   * all drawn anew in it. Neither does the frame in which something else is wanted: with a theme, the
   * browser has the whole page to style and paint again.
   */
  step(renderer: Renderer, budget: number): void {
    const { fresh } = this;
    this.fresh = false;
    if (this.coming && this.coming.scene.key !== this.wanted?.key) {
      // The newest wish wins: what was half done for an older one is thrown away.
      this.giveUp();
    }
    if (!this.wanted || !this.pending || (fresh && this.shown)) return;
    if (!this.coming) {
      this.coming = this.begin(renderer, this.wanted, 1);
    } else if (!this.coming.outcome) {
      // One page after the other: `every` stops at the first that is not ready.
      const until = performance.now() + budget;
      if (this.coming.bakes.every((bake) => bake.step(until - performance.now()))) this.coming.outcome = new Outcome(renderer);
    } else {
      const { outcome, tries } = this.coming;
      const well = outcome.ask();
      if (well === undefined) return;
      if (well || tries === TRIES) {
        this.show(this.coming);
      } else {
        this.giveUp();
        this.coming = this.begin(renderer, this.wanted, tries + 1);
      }
    }
  }

  destroy(): void {
    this.giveUp();
    this.wanted = null;
    this.clear();
    this.shown?.bakes.forEach((bake) => bake.destroy());
    this.shown = null;
    this.board.node.destroy();
    this.back.destroy();
  }

  private begin(renderer: Renderer, scene: Scene, tries: number): Build {
    const { layout, mode, density } = scene;
    const pictures = scenePictures(layout, mode);
    const movable = [...deskPictures(mode), ...avatarPictures(mode), ...routePictures(mode)];
    const bakes = [pictures, movable].map((page) => new Bake(renderer, page, density));
    return { scene, pictures, shadow: slabShadow(layout, mode), bakes, outcome: null, tries };
  }

  /** Swaps every picture, old for new, between two frames. */
  private show(build: Build): void {
    const old = this.shown;
    this.clear();
    this.shown = build;
    this.coming = null;
    this.builds++;
    this.prints.load(new Map(build.bakes.flatMap((bake) => [...bake.baked])));
    // Nobody shows the old pictures any more.
    old?.bakes.forEach((bake) => bake.destroy());

    const { layout } = build.scene;
    this.back.addChild(build.shadow, ...this.prints.pieces('room'), this.board.node);
    const racks = layout.furniture.filter((f) => f.kind === 'RACK');
    this.racks = racks.map((f, i) => new RackLeds(i, f.x, f.y));
    this.standing = build.pictures.flatMap(({ id, stands }) => {
      if (stands.length === 0) return [];
      const lights = this.racks[racks.findIndex((f) => f.id === id)]?.node;
      return this.prints.pieces(id).map((sprite, i): Standing => {
        const node = new Container();
        node.addChild(sprite);
        if (lights) node.addChild(lights);
        const { x, y, w, d } = stands[i];
        return { node, k: depthKey(x + w / 2, y + d / 2) };
      });
    });
    this.setRunners(this.runners);
    this.hangCards();
  }

  private hangCards(): void {
    if (!this.shown || !this.counts) return;
    const { layout, mode } = this.shown.scene;
    this.board.show(layout.furniture.find((f) => f.kind === 'SPRINT_BOARD'), this.counts, getFloorPalette(mode));
  }

  private giveUp(): void {
    this.coming?.shadow.destroy();
    this.coming?.bakes.forEach((bake) => bake.destroy());
    this.coming = null;
  }

  /** Takes the room and its furniture off the floor. */
  private clear(): void {
    this.back.removeChild(this.board.node);
    for (const child of this.back.removeChildren()) child.destroy();
    // The lights of the racks are drawings, and are given up with them.
    for (const { node } of this.standing) node.destroy({ children: true, context: true });
    this.standing = [];
    this.racks = [];
  }
}
