import { useNavigate } from '@solidjs/router';
import { batch, createMemo, createSignal, For, Show } from 'solid-js';
import { ROUTES, useOverlays } from '../../components/shell/nav';
import { WaitForOffice } from '../../components/shell/Wait';
import { PipelineStrip } from '../../components/product/Pipeline';
import { EmptyState } from '../../components/ui/Feedback';
import { Icon } from '../../design/Icon';
import type { Camera } from '../../office-canvas/camera';
import { OfficeCanvas, type OfficeCanvasHandle } from '../../office-canvas/OfficeCanvas';
import type { Alert, Hotspot } from '../../protocol';
import { now, office } from '../../stores/office';
import { agentName, floorStatusLine, officeFrozen, pipeline, topAlert } from '../../stores/selectors';
import { floorView, setFloorView, setThemeChoice, theme } from '../../stores/ui';
import { floorCamera, selectAgent } from '../../stores/view';
import { inspectedAgent, SidePanel } from './SidePanel';
import './office.css';

const LEGEND = [
  { label: 'Idle', color: '#2E9B55' },
  { label: 'Working', color: '#E3A008' },
  { label: 'Waiting', color: '#EE6A1F' },
  { label: 'Needs you', color: '#D63030' },
  { label: 'Paused', color: '#8B9099' },
];

/** The office floor (Main / Main-Night artboards, plan P2.8 and P3.10). */
export default function Office() {
  return (
    <WaitForOffice needProject>
      <OfficeFloor />
    </WaitForOffice>
  );
}

function OfficeFloor() {
  const navigate = useNavigate();
  const overlays = useOverlays();
  const steps = createMemo(() => pipeline(office));
  const frozen = () => officeFrozen(office);
  const alert = createMemo(() => topAlert(office));
  const staffed = () => Object.keys(office.agents).length > 0;

  let stage!: HTMLElement;
  let floor!: OfficeCanvasHandle;
  const [canZoomOut, setCanZoomOut] = createSignal(false);
  const [canZoomIn, setCanZoomIn] = createSignal(false);
  const onView = (camera: Camera) =>
    batch(() => {
      setCanZoomOut(camera.canStep(-1));
      setCanZoomIn(camera.canStep(1));
    });
  const zoomBy = (dir: 1 | -1) => staffed() && floor.look((camera) => camera.step(dir));

  const onHotspot = (h: Hotspot) => {
    if (h.kind === 'HIRE') overlays.openDialog('hire', { step: '1' });
    else navigate(h.route || '/office');
  };

  return (
    <div class="office">
      <div class="office__main">
        <header class="office__head">
          <div style={{ 'min-width': 0 }}>
            <h1 class="page__title">Office floor</h1>
            <p class="office__status" aria-live="polite">
              {floorStatusLine(office, now())}
            </p>
          </div>
          <PipelineStrip steps={steps()} frozen={frozen()} onGate={(taskId) => navigate(ROUTES.gate(taskId))} />
        </header>

        <section class="stage" aria-label="Office floor" ref={stage}>
          <Show
            when={staffed()}
            fallback={
              <EmptyState icon="hire" title="The floor is empty" action={<button type="button" class="btn btn--primary" onClick={() => overlays.openDialog('hire', { step: '1' })}>Hire agent</button>}>
                Hire your first agent, or seat a team from your desk.
              </EmptyState>
            }
          >
            <div class="stage__room" />
            <OfficeCanvas
              data={office}
              mode={theme()}
              perspective={floorView()}
              now={now()}
              selectedId={inspectedAgent()?.id ?? null}
              camera={floorCamera}
              covers={() => stage.querySelectorAll('.stage__hud, .stage__alert')}
              onPick={(id) => selectAgent(id)}
              onHire={(slot) => overlays.openDialog('hire', { step: '1', slot })}
              onHotspot={onHotspot}
              onView={onView}
              ref={(handle) => (floor = handle)}
            />
          </Show>

          <div class="stage__hud">
            <div class="hud-group" role="group" aria-label="Floor view">
              <button type="button" aria-pressed={floorView() === 'iso'} aria-label="Isometric view" title="Isometric view" onClick={() => setFloorView('iso')}>
                <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M12 3.5 20 8v8l-8 4.5L4 16V8zM4 8l8 4.5L20 8M12 12.5v8" />
                </svg>
              </button>
              <button type="button" aria-pressed={floorView() === 'plan'} aria-label="Plan view" title="Plan view" onClick={() => setFloorView('plan')}>
                <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M4 4.5h16v15H4zM11 4.5v6H4M11 15v4.5M15 13h5" />
                </svg>
              </button>
            </div>
            <div class="hud-group" role="group" aria-label="Office lighting">
              <button type="button" aria-pressed={theme() === 'day'} aria-label="Day lighting" title="Day lighting" onClick={() => setThemeChoice('day')}>
                <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round">
                  <path d="M12 3.5V2M12 22v-1.5M3.5 12H2M22 12h-1.5M6 6 4.9 4.9M19.1 19.1 18 18M6 18l-1.1 1.1M19.1 4.9 18 6M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0" />
                </svg>
              </button>
              <button type="button" aria-pressed={theme() === 'night'} aria-label="Night lighting" title="Night lighting" onClick={() => setThemeChoice('night')}>
                <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
                </svg>
              </button>
            </div>
            <div class="hud-group" role="group" aria-label="Zoom">
              <button
                type="button"
                aria-label="Zoom out"
                title="Zoom out"
                aria-disabled={staffed() && canZoomOut() ? 'false' : 'true'}
                onClick={() => zoomBy(-1)}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round">
                  <path d="M10.5 17a6.5 6.5 0 1 0 0-13a6.5 6.5 0 0 0 0 13zM20 20l-4.6-4.6M7.5 10.5h6" />
                </svg>
              </button>
              <button
                type="button"
                aria-label="Zoom in"
                title="Zoom in"
                aria-disabled={staffed() && canZoomIn() ? 'false' : 'true'}
                onClick={() => zoomBy(1)}
              >
                <Icon name="zoom-in" size={16} />
              </button>
            </div>
          </div>

          <Show when={alert()}>{(a) => <StageAlert alert={a()} onOpen={() => overlays.openPanel('alerts', { alert: a().id })} />}</Show>
        </section>

        <div class="legend" role="group" aria-label="Status legend">
          <For each={LEGEND}>
            {(l) => (
              <span>
                <i aria-hidden="true" style={{ background: l.color }} />
                {l.label}
              </span>
            )}
          </For>
        </div>
      </div>

      <SidePanel />
    </div>
  );
}

/** The alert toast at the bottom left of the stage (Main artboard). */
function StageAlert(props: { alert: Alert; onOpen: () => void }) {
  const a = () => props.alert;
  const tone = () => (a().severity === 'NEEDS_YOU' ? 'decision' : a().severity === 'WARNING' ? 'warning' : 'error');
  const sub = () => {
    const who = a().agent_id ? agentName(office, a().agent_id) : null;
    const task = a().task_id ? office.tasks[a().task_id!] : undefined;
    return [who, task?.key, a().message].filter(Boolean).join(' · ');
  };
  const cta = () => (a().severity === 'NEEDS_YOU' ? 'Decide' : 'Review');
  // Named by what it shows (WCAG 2.5.3); the hidden end says where "Review" goes.
  return (
    <button type="button" class="stage__alert" data-tone={tone()} onClick={props.onOpen}>
      <span class="stage__alert-icon" aria-hidden="true">
        <Icon name={tone() === 'decision' ? 'info' : tone() === 'warning' ? 'bottleneck' : 'warning'} size={16} />
      </span>
      <span class="stage__alert-text">
        <span class="stage__alert-title">{a().title}</span>
        <span class="stage__alert-sub">{sub()}</span>
      </span>
      <span class="stage__alert-cta">
        {cta()}
        <span class="visually-hidden"> in alerts and approvals</span>
      </span>
    </button>
  );
}
