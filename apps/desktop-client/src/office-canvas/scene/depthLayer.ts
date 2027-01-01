// What stands on the floor (plan P3.4): furniture, desks, chairs and people, painted in the order
// `depthSort` gives them. PixiJS is told only when that order changes.

import { Container } from 'pixi.js';
import { depthSort } from './depthSort';

/** Something people can walk around. */
export interface Standing {
  readonly node: Container;
  /** Painter's key: what has the greater one is nearer to the viewer. */
  k: number;
}

export class DepthLayer {
  readonly node = new Container();
  /** In the order of the node's children. */
  private readonly things: Standing[] = [];

  add(thing: Standing): void {
    this.things.push(thing);
    this.node.addChild(thing.node);
  }

  /** Takes something off the floor. Its node may be gone already. */
  remove(thing: Standing): void {
    const at = this.things.indexOf(thing);
    if (at < 0) return;
    this.things.splice(at, 1);
    this.node.removeChild(thing.node);
  }

  /** Puts everything in order after something came or moved. Returns true if the order changed. */
  sort(): boolean {
    let pruned = false;
    for (let i = this.things.length - 1; i >= 0; i--) {
      const { node } = this.things[i];
      if (node.destroyed || node.parent !== this.node) {
        this.things.splice(i, 1);
        pruned = true;
      }
    }
    const moved = depthSort(this.things);
    if (!moved && !pruned) return false;
    this.things.forEach(({ node }, i) => {
      if (this.node.children[i] !== node) this.node.setChildIndex(node, i);
    });
    return moved;
  }
}
