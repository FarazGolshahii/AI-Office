// View state that outlives a page visit (plan P2.3): the floor's selected agent, side-panel tab,
// camera and filters. Kept in memory only; a restart starts from the defaults.

import { createRoot, createSignal } from 'solid-js';
import { Camera } from '../office-canvas/camera';

export type SideTab = 'inspector' | 'team' | 'activity';
export type TeamFilter = 'all' | 'idle' | 'needs';

const view = createRoot(() => {
  const [selectedAgent, setSelectedAgent] = createSignal<string | null>(null);
  const [sideTab, setSideTab] = createSignal<SideTab>('inspector');
  const [teamFilter, setTeamFilter] = createSignal<TeamFilter>('all');
  const [liveTab, setLiveTab] = createSignal<'code' | 'think'>('code');
  return { selectedAgent, setSelectedAgent, sideTab, setSideTab, teamFilter, setTeamFilter, liveTab, setLiveTab };
});

export const selectedAgent = view.selectedAgent;
export const sideTab = view.sideTab;
export const setSideTab = view.setSideTab;
export const teamFilter = view.teamFilter;
export const setTeamFilter = view.setTeamFilter;
/** Where on the floor one looks, and how closely (plan P3.2). */
export const floorCamera = new Camera();

/** Selects an agent in the side-panel inspector. */
export function selectAgent(id: string | null): void {
  view.setSelectedAgent(id);
  if (id) view.setSideTab('inspector');
}
