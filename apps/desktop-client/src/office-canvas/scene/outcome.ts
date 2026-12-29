// Whether the graphics did all they were asked to (plan P3.3). They work on it after us, in a
// process of their own. What fails there is left out, and only GL knows. Without a graphics card,
// Chrome loses about one in 60,000 of the copies that smooth a drawing: while the canvas is at it,
// something else in the browser makes the copy read from where it writes to. On the canvas the next
// frame makes up for that. A baked picture would keep the fault for good.

import type { Renderer } from 'pixi.js';

/**
 * How many frames the graphics have before the page waits for them. Without a graphics card Chrome
 * draws the page first, and does not get to the canvas for as long as anything on the page moves:
 * the spinner that turns until the floor is there, for one. Whoever waits is let in.
 */
const PATIENCE = 10;

/** What becomes of everything that was drawn before this was made. */
export class Outcome {
  private readonly gl: WebGL2RenderingContext | null;
  /** The graphics pass it once they are through. Null without GL, or if its context is gone. */
  private readonly mark: WebGLSync | null;
  private asked = 0;

  constructor(renderer: Renderer) {
    // PixiJS's other renderers, and WebGL 1, make no such copies.
    this.gl = 'gl' in renderer && renderer.context.webGLVersion === 2 ? renderer.gl : null;
    this.mark = this.gl?.fenceSync(this.gl.SYNC_GPU_COMMANDS_COMPLETE, 0) ?? null;
    // Or the graphics would not hear of it before something is drawn on the canvas.
    this.gl?.flush();
  }

  /**
   * Whether all of it was drawn. Undefined while the graphics are still at it: ask again in the next
   * frame.
   */
  ask(): boolean | undefined {
    const { gl, mark } = this;
    if (!gl) return true;
    if (!mark) return false;
    if (gl.clientWaitSync(mark, 0, 0) === gl.TIMEOUT_EXPIRED && ++this.asked < PATIENCE) return undefined;
    gl.deleteSync(mark);
    let well = true;
    // GL keeps one error of each kind until somebody asks for it, and answers when it has got so far.
    while (gl.getError() !== gl.NO_ERROR) well = false;
    return well;
  }
}
