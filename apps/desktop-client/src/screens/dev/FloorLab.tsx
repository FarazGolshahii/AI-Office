// Dev-only page for the office canvas (plan P3, route `/__ds/floor`): the floor on its own, without
// a daemon, in both themes. The browser suite takes its pictures and does its measuring here.

import { createSignal, For, onCleanup, onMount } from 'solid-js';
import { LogoMark } from '../../components/shell/LogoMark';
import type { OfficeRenderer, RendererState } from '../../office-canvas';
import { Camera } from '../../office-canvas/camera';
import { getFloorPalette, parseColor } from '../../office-canvas/palette';
import { floorBounds, project, rectOutline, ROOM_H, ROOM_W } from '../../office-canvas/projection';
import { applyTheme, theme as appTheme, type Theme } from '../../stores/ui';
import './DsGallery.css';
import './FloorLab.css';

export default function FloorLab() {
  let stage!: HTMLDivElement;
  let renderer: OfficeRenderer | null = null;
  let left = false;
  let paint = () => {};
  // Nothing until there is a renderer.
  const [state, setState] = createSignal<RendererState>();
  const [theme, setTheme] = createSignal<Theme>(appTheme());
  const [moving, setMoving] = createSignal(false);

  const pick = (next: Theme) => {
    setTheme(next);
    applyTheme(next);
    paint();
  };
  const move = () => {
    setMoving(!moving());
    renderer?.setAnimating(moving());
  };

  onMount(async () => {
    const [{ createOfficeRenderer }, { Graphics }] = await Promise.all([import('../../office-canvas'), import('pixi.js')]);
    if (left) return;
    const camera = new Camera(floorBounds(ROOM_W, ROOM_H));
    const tiles = new Graphics();
    const floor = createOfficeRenderer(stage, {
      onResize: (width, height) => camera.resize(width, height),
      onFrame: (now) => {
        camera.tick(now);
        floor.stage.position.set(camera.x, camera.y);
        floor.stage.scale.set(camera.scale);
      },
      onContextLost: () => setState(floor.state),
      onContextRestored: () => setState(floor.state),
      onFailed: () => setState(floor.state),
    });
    renderer = floor;
    paint = () => {
      const palette = getFloorPalette(theme());
      const [ground, lines] = [parseColor(palette.floor), parseColor(palette.grid)];
      tiles.clear().poly(rectOutline(0, 0, ROOM_W, ROOM_H).flat()).fill({ color: ground.hex, alpha: ground.alpha });
      for (let x = 1; x < ROOM_W; x++) tiles.moveTo(...project(x, 0)).lineTo(...project(x, ROOM_H));
      for (let y = 1; y < ROOM_H; y++) tiles.moveTo(...project(0, y)).lineTo(...project(ROOM_W, y));
      tiles.stroke({ width: 1, color: lines.hex, alpha: lines.alpha });
      floor.requestRender();
    };
    floor.stage.addChild(tiles);
    paint();
    setState(floor.state);
    setState(await floor.ready);
  });
  // Leave the app in the theme the person chose.
  onCleanup(() => {
    left = true;
    renderer?.dispose();
    applyTheme();
  });

  return (
    <div class="dsg">
      <header class="dsg-head">
        <div class="dsg-brand">
          <LogoMark />
          <span class="t-overline">Office Core DS v1.0 · Floor (dev)</span>
        </div>
        <h1 class="t-title-xl">The office floor, on its own</h1>
        <p class="t-body-lg dsg-lede">
          The canvas of the Office screen without a daemon behind it. Compare with the Office-Iso and DS-Floor-Kit
          artboards in <span class="mono">design/</span>.
        </p>
        <div class="floor-lab__controls">
          <div class="dsg-theme" role="group" aria-label="Theme">
            <For each={['day', 'night'] as Theme[]}>
              {(t) => (
                <button type="button" aria-pressed={theme() === t} onClick={() => pick(t)}>
                  {t === 'day' ? 'Day' : 'Night'}
                </button>
              )}
            </For>
          </div>
          <div class="dsg-theme" role="group" aria-label="Motion">
            <button type="button" aria-pressed={moving()} onClick={move}>
              Keep drawing
            </button>
          </div>
        </div>
      </header>
      <section class="floor-lab__stage" aria-label="Office floor" data-state={state()} ref={stage} />
    </div>
  );
}
