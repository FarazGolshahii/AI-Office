// A stand-in for the office service (plan P3.10): it speaks the wire protocol and has nothing behind
// it. What there is to know it is told by whoever starts it. With it the real Office screen runs
// where nobody has built the daemon: in CI's browser suite and in the TC-UI-02 check
// (scripts/tc-ui-02.mjs).

import { decode, encode } from '@msgpack/msgpack';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { WebSocketServer, type WebSocket } from 'ws';
import type { OfficeData } from '../../src/data/state';
import type { ClientCommand, ClientFrame, Envelope, OfficeSnapshot, ServerEvent, ServerFrame } from '../../src/protocol';
import { REPO, type Office } from './office';

const TOKEN = 'stand-in';
const GOLDEN = join(REPO, 'crates', 'office-protocol', 'fixtures', 'parity', 'event-00-OfficeSnapshot.json');
/** The project was started so many ms ago. */
const UNDER_WAY = 20 * 60_000;
/** Events that are over once they are sent: they have no number and are never sent again. */
const PASSING: readonly ServerEvent['type'][] = ['OfficeSnapshot', 'TokenStreamChunk', 'CommandAck', 'DaemonStatus'];

export interface StandIn extends Pick<Office, 'url' | 'token' | 'clock' | 'stop'> {
  /** The office as its clients were last told. */
  readonly snapshot: OfficeSnapshot;
  /** What they have asked for. All they get is an error. */
  readonly commands: readonly ClientCommand[];
  /** Tells every client what has happened, all at once. `ts` is when: at `clock` if left out. */
  send(events: readonly ServerEvent[], ts?: number): void;
  /**
   * The office has changed: tells them who is new or different, what is being built, and then the
   * floor plan.
   */
  change(office: OfficeData, ts?: number): void;
  /** Hangs up. The clients come back by themselves and read this office afresh. */
  restart(office: OfficeData): void;
}

/** The golden project, with the people, desks, tasks, builds and alerts of another office. */
function snapshotOf({ agents, tasks, alerts, layout, sandbox }: OfficeData, clock: number): OfficeSnapshot {
  const { snapshot } = JSON.parse(readFileSync(GOLDEN, 'utf8')) as Extract<ServerEvent, { type: 'OfficeSnapshot' }>;
  const project = { ...snapshot.project!, created_at: clock - UNDER_WAY, started_at: clock - UNDER_WAY };
  const here = <T extends object>(things: Record<string, T>) => Object.values(things).map((thing) => ({ ...thing, project_id: project.id }));
  const nothing = { approvals: [], leases: [], docs: [], activity: [], dependencies: [], doc_readers: [], streams: [] };
  return { ...snapshot, ...nothing, project, agents: here(agents), tasks: here(tasks), alerts: here(alerts), layout, sandbox };
}

/** Starts one on a free port of this machine. `clock` is the time in the office, in ms. */
export async function startStandIn(office: OfficeData, clock = Date.now()): Promise<StandIn> {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0, path: '/v1' });
  await new Promise((resolve, reject) => server.once('listening', resolve).once('error', reject));
  const clients = new Set<WebSocket>();
  const commands: ClientCommand[] = [];
  let snapshot = snapshotOf(office, clock);

  const envelope = (event: ServerEvent, ts: number): Envelope => {
    const seq = PASSING.includes(event.type) ? 0 : ++snapshot.last_seq;
    return { v: 1, seq, project_id: snapshot.project!.id, ts, event };
  };
  const tell = (client: WebSocket, frame: ServerFrame) => client.send(encode(frame));
  const answer = (client: WebSocket, frame: ClientFrame) => {
    if (frame.type === 'Hello') {
      if (frame.token !== TOKEN) return client.close(4001, 'bad token');
      tell(client, { type: 'Welcome', daemon_version: '0.0.0-stand-in', protocol: 1, session_id: 'ses_stand_in', project_id: snapshot.project!.id, replay: false });
      tell(client, { type: 'Envelope', envelope: envelope({ type: 'OfficeSnapshot', snapshot }, clock) });
      clients.add(client);
    } else if (frame.type === 'Ping') {
      tell(client, { type: 'Pong', nonce: frame.nonce });
    } else if (frame.type === 'Command') {
      commands.push(frame.command);
      const error = { code: 'ERR_NOT_FOUND', message: `The stand-in does not answer ${frame.command.type}.` } as const;
      tell(client, { type: 'Envelope', envelope: envelope({ type: 'CommandAck', request_id: frame.request_id, ok: false, error, result: null }, clock) });
    }
  };
  server.on('connection', (client) => {
    client.on('message', (data: Buffer, binary) => answer(client, (binary ? decode(data) : JSON.parse(String(data))) as ClientFrame));
    client.on('close', () => clients.delete(client));
  });

  const send = (events: readonly ServerEvent[], ts = clock) => {
    const frame = encode({ type: 'Batch', events: events.map((event) => envelope(event, ts)) } satisfies ServerFrame);
    for (const client of clients) client.send(frame);
  };
  return {
    url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    token: TOKEN,
    clock,
    commands,
    get snapshot() {
      return snapshot;
    },
    send,
    change(next, ts) {
      const { agents: before, last_seq } = snapshot;
      snapshot = { ...snapshotOf(next, clock), last_seq };
      const { agents, sandbox, layout } = snapshot;
      const changed = agents.filter((agent) => !before.some((old) => isDeepStrictEqual(old, agent)));
      const people = changed.map((agent) => ({ type: 'AgentUpdated' as const, agent }));
      send([...people, { type: 'SandboxStatus', status: sandbox }, { type: 'DeskLayoutChanged', layout }], ts);
    },
    restart(next) {
      snapshot = { ...snapshotOf(next, clock), last_seq: snapshot.last_seq };
      for (const client of clients) client.terminate();
    },
    async stop() {
      for (const client of server.clients) client.terminate();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
