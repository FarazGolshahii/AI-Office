// What names and places look like in the plan (plan P3.11): round tokens with a name below them, as
// on the Floor artboard. The buttons around them are those of `OverlayLayer`, in the plan as in the
// room, so that the focus stays where it is when one takes the place of the other.

import { onCleanup, onMount, Show } from 'solid-js';
import { StatusGlyph } from '../components/product/Agent';
import type { VisibleState } from '../design/status';
import { initial } from '../lib/format';
import type { Agent } from '../protocol';
import { tintInk } from '../stores/selectors';
import type { NameText, Parcel } from './overlayModel';
import './plan-view.css';

/** Somebody seen from above. `measure` gets the element with their name, for as long as it is there. */
export function Token(props: { agent: Agent; state: VisibleState; text: NameText; measure: (name: HTMLElement) => () => void }) {
  let name!: HTMLSpanElement;
  onMount(() => onCleanup(props.measure(name)));
  return (
    <>
      <span class="floor-token__face" aria-hidden="true">
        <span class="floor-token__ring">
          <span class="floor-token__disc" style={{ 'background-color': props.agent.avatar_tint, color: tintInk(props.agent.avatar_tint) }}>
            {initial(props.agent.name)}
          </span>
        </span>
        <StatusGlyph state={props.state} />
      </span>
      <span class="floor-token__name" ref={name}>
        {props.text.name}
        <span aria-hidden="true"> {props.text.role}</span>
      </span>
      <Show when={props.text.parcel}>{(parcel) => <Card parcel={parcel()} />}</Show>
    </>
  );
}

/** What somebody is on their way with. It takes the place of their name, which stays at their desk. */
function Card(props: { parcel: Parcel }) {
  return (
    <>
      {' '}
      <span class="floor-token__card">
        <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true" style={{ stroke: `var(--${props.parcel.tone}-ink)` }}>
          <path d="M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h4" />
        </svg>
        <strong>{props.parcel.what}</strong>
        <Show when={props.parcel.which}>{(which) => <span class="mono"> {which()}</span>}</Show>
      </span>
    </>
  );
}

/** Where somebody belongs who is on their way right now. While they carry something their name is here. */
export function EmptySeat(props: { name: string | null; place: string; ref: (el: HTMLElement) => void }) {
  return (
    <span class="floor-seat" aria-hidden="true" ref={props.ref}>
      <Show when={props.name}>
        {(name) => (
          <span class="floor-token__name">
            {name()}
            <span> away from {props.place}</span>
          </span>
        )}
      </Show>
    </span>
  );
}

/** You, at your own desk. A click leads to that: `place` says so to whoever does not see it. */
export function You(props: { place: string }) {
  return (
    <>
      <span class="floor-token__face" aria-hidden="true">
        <span class="floor-token__ring">
          <span class="floor-token__disc">You</span>
        </span>
      </span>
      <span class="floor-token__name">
        You<span> CEO</span>
      </span>
      <span class="visually-hidden">, {props.place}</span>
    </>
  );
}

/** The sign over the desk of somebody who is stuck. */
export function Lamp(props: { ref: (el: SVGElement) => void }) {
  return (
    <svg class="floor-beacon__lamp" viewBox="0 0 34 34" aria-hidden="true" ref={props.ref}>
      <circle cx="17" cy="17" r="17" />
      <circle cx="17" cy="17" r="12" />
      <svg x="10" y="10" width="14" height="14" viewBox="0 0 12 12">
        <path d="M6 2.8V6.8M6 9h.01" />
      </svg>
    </svg>
  );
}
