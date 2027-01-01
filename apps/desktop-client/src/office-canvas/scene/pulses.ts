// The pulse around whoever is working (plan P3.9): a ring on the floor that grows out of their halo.
// Everybody pulses together, so all rings around the same kind of halo share one outline. It is
// worked out once a frame, and PixiJS draws the rings along with everything around them.

import { Mesh, MeshGeometry } from 'pixi.js';
import type { Pt } from '../projection';

/** Corners of each of the two edges. PixiJS draws a shape of up to 100 corners along with others. */
const CORNERS = 48;
/** x and y of every corner. The inner edge has the even corners, the outer one the odd. */
const NUMBERS = 4 * CORNERS;
/** Two triangles between each corner and the next. */
const TRIANGLES = Array.from({ length: CORNERS }, (_, i) => {
  const [inner, outer, nextInner, nextOuter] = [0, 1, 2, 3].map((n) => (2 * i + n) % (2 * CORNERS));
  return [inner, outer, nextOuter, inner, nextOuter, nextInner];
}).flat();

export class PulseOutline {
  private readonly geometry = new MeshGeometry({ positions: new Float32Array(NUMBERS), uvs: new Float32Array(NUMBERS), indices: new Uint32Array(TRIANGLES) });
  /** Where the corners are while the ring has no width, and how far they go for every px of it. */
  private readonly start = new Float32Array(NUMBERS);
  private readonly way = new Float32Array(NUMBERS);
  private width = 0;
  private disposed = false;

  /** Around halos with these half axes. */
  constructor([rx, ry]: Pt) {
    for (let i = 0; i < CORNERS; i++) {
      const turn = (2 * Math.PI * i) / CORNERS;
      const [dx, dy] = [Math.cos(turn), Math.sin(turn)];
      this.start.set([rx * dx, ry * dy, rx * dx, ry * dy], 4 * i);
      // On the floor everything is half as long up and down.
      this.way.set([0, 0, dx, dy / 2], 4 * i);
    }
  }

  /** One more ring with this outline. */
  ring(): Mesh {
    return new Mesh({ geometry: this.geometry });
  }

  /** Lets every ring reach `width` px beyond its halo. */
  grow(width: number): void {
    if (this.disposed) return;
    const safe = Number.isFinite(width) && width > 0 ? width : 0;
    if (safe === this.width) return;
    this.width = safe;
    const { positions } = this.geometry;
    for (let i = 0; i < NUMBERS; i++) positions[i] = this.start[i] + this.way[i] * safe;
    this.geometry.getBuffer('aPosition').update();
  }

  /** Destroys the shared MeshGeometry and its GPU buffers. */
  destroy(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.geometry.destroy(true);
  }
}
