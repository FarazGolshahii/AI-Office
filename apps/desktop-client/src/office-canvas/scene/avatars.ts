// People (plan P3.4), drawn with Office-Iso's numbers: seated, standing and walking. Everything that
// differs from one person to the next is baked in white and coloured on the floor, so a new
// colleague bakes nothing. Around each of them lies a halo in the colour of their state.

import { Container, type Graphics, type Sprite } from 'pixi.js';
import type { VisibleState } from '../../design/status';
import type { Look } from '../floorModel';
import type { Pose } from '../hitTest';
import { getFloorPalette, parseColor, STATE_COLORS, type FloorMode, type FloorPalette, type HairStyle } from '../palette';
import { TH, TW, type Pt } from '../projection';
import type { Picture } from './bake';
import { dashes, disc, lines, oval, part, pill } from './isoBox';
import type { Prints } from './prints';

const WHITE = '#FFFFFF';
const EYES = '#17181C';
/** Radius of a halo in tiles. The ring around the selected person is wider by `RING`. */
const HALO: Readonly<Record<Pose, number>> = { seated: 0.62, standing: 0.42 };
const RING = 0.2;
/** How far a foot is off the ground in a step. */
const LIFT = 3;

/** One layer of a figure, drawn as if they sat or stood at world (0, 0). */
interface Layer {
  readonly id: string;
  /** Which of a person's colours it takes. */
  readonly paint: 'shirt' | 'hi' | 'lo' | 'skin' | 'hair';
  /** Only people with this hair have it. */
  readonly style?: HairStyle;
  readonly draw: (g: Graphics) => void;
}

/** People sit a little back on their chairs. */
const [SX, SY] = [0.08 * TW, -0.08 * TH];

/** From behind: they look at their screens. */
const SEATED: readonly Layer[] = [
  { id: 'seated-shirt', paint: 'shirt', draw: (g) => pill(g, SX - 12, SY - 58, 24, 36, 11, WHITE) },
  { id: 'seated-shoulders', paint: 'hi', draw: (g) => oval(g, [SX, SY - 53], [13, 6], WHITE) },
  { id: 'seated-neck', paint: 'skin', draw: (g) => pill(g, SX - 3.5, SY - 66, 7, 9, 3, WHITE) },
  { id: 'seated-long', paint: 'hair', style: 'long', draw: (g) => pill(g, SX - 9.5, SY - 76, 19, 25, 8, WHITE) },
  { id: 'seated-ears', paint: 'skin', draw: (g) => pair(g, 9, [SX, SY - 70], [2.2, 3]) },
  { id: 'seated-head', paint: 'hair', draw: (g) => oval(g, [SX, SY - 73], [9, 10], WHITE) },
  { id: 'seated-bun', paint: 'hair', style: 'bun', draw: (g) => oval(g, [SX, SY - 84], [4.6, 4], WHITE) },
];

/** From the front, without the legs. */
const STANDING: readonly Layer[] = [
  { id: 'standing-shirt', paint: 'shirt', draw: (g) => pill(g, -11, -71, 22, 38, 9, WHITE) },
  { id: 'standing-arms', paint: 'lo', draw: (g) => [-15.5, 10].forEach((x) => pill(g, x, -67, 5.5, 28, 2.75, WHITE)) },
  {
    id: 'standing-hands',
    paint: 'skin',
    draw: (g) => {
      pair(g, 12.75, [0, -38], [3, 3]);
      pill(g, -3.5, -77, 7, 8, 3, WHITE);
    },
  },
  { id: 'standing-long', paint: 'hair', style: 'long', draw: (g) => pill(g, -10.5, -92, 21, 26, 9, WHITE) },
  { id: 'standing-face', paint: 'skin', draw: (g) => oval(g, [0, -85], [9, 10], WHITE) },
  { id: 'standing-hair', paint: 'hair', draw: (g) => oval(g, [0, -90.5], [9.6, 6.2], WHITE) },
  { id: 'standing-bun', paint: 'hair', style: 'bun', draw: (g) => oval(g, [0, -97], [4.5, 4], WHITE) },
];

/** Two ovals side by side, `apart` px left and right of a point. */
function pair(g: Graphics, apart: number, [x, y]: Pt, half: Pt, css = WHITE): void {
  for (const side of [-apart, apart]) oval(g, [x + side, y], half, css);
}

/** Shade, trousers and shoes. In a step the left or the right foot is off the ground. */
function legs(g: Graphics, C: Readonly<FloorPalette>, left: number, right: number): void {
  oval(g, [0, 0], disc(0.28), C.shade);
  // The leg that stands still is the shorter one at its top: the hip on that side is lower.
  const length = 34 - Math.max(left, right);
  pill(g, -6.5, -36 + right, 5.5, length, 2.5, C.pants);
  pill(g, 1, -36 + left, 5.5, length, 2.5, C.pants);
  oval(g, [-4, -2 - left], [4.2, 2.2], C.shoe);
  oval(g, [4, -2 - right], [4.2, 2.2], C.shoe);
}

function haloPictures(pose: Pose, C: Readonly<FloorPalette>): Picture[] {
  const halo = part((g) => {
    const half = disc(HALO[pose]);
    oval(g, [0, 0], half, WHITE, C.halo);
    g.ellipse(0, 0, ...half).stroke({ width: 1.25, color: WHITE, alpha: 0.55 });
  });
  const ring = part((g) => {
    const [rx, ry] = disc(HALO[pose] + RING);
    // SVG draws the artboard's ellipses from the left end over the bottom to the right one.
    const outline = Array.from({ length: 121 }, (_, i): Pt => [-rx * Math.cos((i * Math.PI) / 60), ry * Math.sin((i * Math.PI) / 60)]);
    lines(g, dashes(outline, 7, 5), C.sel, 2.5);
  });
  return [
    { id: `halo-${pose}`, parts: [halo] },
    { id: `ring-${pose}`, parts: [ring] },
  ];
}

/** The pictures of people. */
export function avatarPictures(mode: FloorMode): Picture[] {
  const C = getFloorPalette(mode);
  return [
    ...[...SEATED, ...STANDING].map(({ id, draw }) => ({ id, parts: [part(draw)] })),
    { id: 'legs', parts: [part((g) => legs(g, C, 0, 0))] },
    { id: 'legs-left', parts: [part((g) => legs(g, C, LIFT, 0))] },
    { id: 'legs-right', parts: [part((g) => legs(g, C, 0, LIFT))] },
    { id: 'eyes', parts: [part((g) => pair(g, 3.2, [0, -84], [1.1, 1.4], EYES))] },
    { id: 'packet', parts: [part((g) => pill(g, 8, -62, 13, 16, 2, WHITE))] },
    {
      id: 'packet-lines',
      parts: [
        part((g) =>
          lines(
            g,
            [
              [[10.5, -57], [18.5, -57]],
              [[10.5, -53], [16.5, -53]],
            ],
            WHITE,
            1.2,
            0.9,
          ),
        ),
      ],
    },
    ...haloPictures('seated', C),
    ...haloPictures('standing', C),
  ];
}

/** Somebody's figure. Its node goes to where they are. */
export class Figure {
  readonly node = new Container();
  private readonly layers: readonly { sprite: Sprite; layer: Layer }[];

  constructor(
    protected readonly prints: Prints,
    pose: Pose,
  ) {
    const layers = pose === 'seated' ? SEATED : STANDING;
    this.layers = layers.map((layer) => ({ layer, sprite: this.node.addChild(prints.sprite(layer.id)) }));
  }

  dress(look: Look): void {
    for (const { sprite, layer } of this.layers) {
      sprite.tint = parseColor(look[layer.paint]).hex;
      sprite.visible = !layer.style || layer.style === look.style;
    }
  }
}

/** Somebody on their feet, who may also walk and carry something. */
export class StandingFigure extends Figure {
  private readonly legs: Sprite;
  private readonly packet = new Container();
  private readonly cover: Sprite;

  constructor(prints: Prints) {
    super(prints, 'standing');
    this.legs = this.node.addChildAt(prints.sprite('legs'), 0);
    this.cover = this.packet.addChild(prints.sprite('packet'));
    this.packet.addChild(prints.sprite('packet-lines'));
    this.packet.visible = false;
    this.node.addChild(prints.sprite('eyes'), this.packet);
  }

  /** Puts one foot before the other: `walked` tiles are behind them. They stand on a whole number. */
  step(walked: number): boolean {
    const share = walked % 1;
    return this.prints.show(this.legs, share === 0 ? 'legs' : share < 0.5 ? 'legs-left' : 'legs-right');
  }

  /** Gives them a packet of this colour, or takes it. */
  carry(css: string | null): boolean {
    const show = css !== null;
    let changed = this.packet.visible !== show;
    this.packet.visible = show;
    if (css !== null) {
      const tint = parseColor(css).hex;
      if (this.cover.tint !== tint) {
        this.cover.tint = tint;
        changed = true;
      }
    }
    return changed;
  }
}

/** What lies on the floor around somebody: their state, and a dashed ring while they are selected. */
export class Halo {
  readonly node = new Container();
  private readonly state: Sprite;
  private readonly ring: Sprite;

  constructor(prints: Prints, pose: Pose) {
    this.state = this.node.addChild(prints.sprite(`halo-${pose}`));
    this.ring = this.node.addChild(prints.sprite(`ring-${pose}`));
  }

  show(state: VisibleState, selected: boolean): boolean {
    const tint = parseColor((STATE_COLORS[state] ?? STATE_COLORS.idle).ring).hex;
    const changed = this.state.tint !== tint || this.ring.visible !== selected;
    this.state.tint = tint;
    this.ring.visible = selected;
    return changed;
  }
}
