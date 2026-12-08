// A Hue bridge over CLIP API v2, on the local network. The bridge's certificate is checked against
// Hue's own root authorities and must name the bridge, the way hb-hue-tools does it
// (ebaauw/hb-hue-tools, lib/HueClient.js:199-205); bridge certificates carry the bridge id as a
// name but no IP address, so the id is what the connection checks (docs/protocol.md).

import https from 'node:https';
import { TLSSocket } from 'node:tls';

import { EventStreamParser } from './eventStream.mts';
import type { ButtonReport } from './HoldDetector.mts';
import { HUE_ROOT_CERTIFICATES } from './hueRootCertificates.mts';

/** Where a bridge is, and which bridge it must be. */
export interface BridgeAddress {
  /** A host name or an IP address. */
  readonly host: string;
  /** The bridge id, 16 hexadecimal digits, as mDNS and the bridge's certificate give it. */
  readonly bridgeId: string;
}

/** A partial resource, as an event container carries it. */
export interface Resource {
  readonly id: string;
  readonly type: string;
  readonly [field: string]: unknown;
}

/** One entry of a message on the event stream. */
export interface EventContainer {
  readonly id: string;
  readonly creationtime: string;
  readonly type: 'add' | 'update' | 'delete' | 'error';
  readonly data: readonly Resource[];
}

/** The bridge answered with an HTTP error status, such as 403 for a key it no longer knows. */
export class BridgeAnswerError extends Error {
  /** The HTTP status the bridge answered with. */
  readonly status: number;

  /** Names the request and the status the bridge gave it. */
  constructor(status: number, what: string) {
    super(`The bridge answered ${status} to ${what}`);
    this.status = status;
  }
}

/** Whether the bridge refused the application key: it was reset, or the app's key was removed. */
export const isKeyRefused = (error: unknown): boolean =>
  error instanceof BridgeAnswerError && (error.status === 401 || error.status === 403);

/** Thrown while pairing until someone presses the bridge's link button (error type 101). */
export class LinkButtonNotPressedError extends Error {
  /** Names the press that is missing. */
  constructor() {
    super('Press the link button on the bridge');
  }
}

// the bridge refuses more than three requests at once (aiohue, v2/__init__.py, limit_per_host=3)
const agents = new Map<string, https.Agent>();
const agentFor = (bridgeId: string) => {
  let agent = agents.get(bridgeId);
  if (!agent) {
    agent = new https.Agent({ keepAlive: true, maxSockets: 3 });
    agents.set(bridgeId, agent);
  }
  return agent;
};

const tlsOptions = (address: BridgeAddress) => ({
  host: address.host,
  ca: HUE_ROOT_CERTIFICATES,
  // the certificate is checked against this name, the bridge id it carries
  servername: address.bridgeId.toUpperCase(),
});

/** Sends one request to the bridge and returns its answer, parsed. */
export async function bridgeRequest(
  address: BridgeAddress,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  applicationKey?: string,
  body?: unknown,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const request = https.request(
      {
        ...tlsOptions(address),
        agent: agentFor(address.bridgeId),
        method,
        path,
        timeout: 10_000,
        headers: {
          ...(applicationKey === undefined ? {} : { 'hue-application-key': applicationKey }),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
      },
      (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => (text += chunk));
        // a connection closed before the answer is complete would otherwise never settle
        response.on('error', reject);
        response.on('close', () => {
          if (!response.complete)
            reject(new Error(`The bridge closed the connection during ${method} ${path}`));
        });
        response.on('end', () => {
          const status = response.statusCode ?? 0;
          if (status >= 400) {
            reject(new BridgeAnswerError(status, `${method} ${path}`));
            return;
          }
          try {
            resolve(JSON.parse(text));
          } catch {
            reject(new Error(`The bridge's answer to ${method} ${path} is not JSON`));
          }
        });
      },
    );
    request.on('timeout', () => request.destroy(new Error(`No answer to ${method} ${path}`)));
    request.on('error', reject);
    request.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

/**
 * Asks the bridge at a host for its id, without knowing it yet: the certificate must still chain
 * to Hue's root, and the id the bridge reports must be the one its certificate names.
 */
export async function readBridgeId(host: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const request = https.get(
      {
        host,
        path: '/api/0/config',
        ca: HUE_ROOT_CERTIFICATES,
        checkServerIdentity: () => undefined,
        timeout: 10_000,
      },
      (response) => {
        const { socket } = response;
        const name =
          socket instanceof TLSSocket ? socket.getPeerCertificate().subject.CN : undefined;
        const named = typeof name === 'string' ? name : name?.[0];
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => (text += chunk));
        response.on('end', () => {
          const { bridgeid } = JSON.parse(text) as { bridgeid?: string };
          if (bridgeid && bridgeid.toUpperCase() === named?.toUpperCase())
            resolve(bridgeid.toLowerCase());
          else reject(new Error(`The bridge at ${host} is not the one its certificate names`));
        });
      },
    );
    request.on('timeout', () => request.destroy(new Error(`No answer from ${host}`)));
    request.on('error', reject);
  });
}

/**
 * Asks the bridge for an application key, which it gives only within 30 seconds of its link
 * button being pressed; the device type names this app and is at most 40 characters
 * (openHAB, CreateUserRequest.java).
 */
export async function createApplicationKey(
  address: BridgeAddress,
  deviceType: string,
): Promise<string> {
  const [answer] = (await bridgeRequest(address, 'POST', '/api', undefined, {
    devicetype: deviceType,
  })) as { success?: { username: string }; error?: { type: number; description: string } }[];
  if (answer?.success) return answer.success.username;
  if (answer?.error?.type === 101) throw new LinkButtonNotPressedError();
  throw new Error(answer?.error?.description ?? 'The bridge gave no application key');
}

/** Reads every resource of one type, such as `button` or `device`. */
export async function getResources(
  address: BridgeAddress,
  applicationKey: string,
  type: string,
): Promise<Resource[]> {
  const { data } = (await bridgeRequest(
    address,
    'GET',
    `/clip/v2/resource/${type}`,
    applicationKey,
  )) as { data: Resource[] };
  return data;
}

/** What a listener hears from the event stream. */
export interface EventStreamListener {
  /** The stream is open; events from here on are live. */
  connected(): void;
  /** The stream closed or failed; events may be missed until it reconnects. */
  disconnected(error: Error): void;
  /** One message's event containers, in the bridge's order, with the moment it arrived. */
  events(containers: EventContainer[], arrivedAt: number): void;
}

/**
 * Listens to the bridge's event stream and reopens it when it closes, waiting longer after each
 * failure, up to 30 seconds (HueMagic, huemagic/utils/api.js:139-247). What was missed meanwhile
 * is not asked for again: a press that arrives late would start a hold nobody is holding. TCP
 * keepalive notices a bridge that went away, since the stream itself may stay silent for a long
 * time.
 */
export function listenToEvents(
  address: BridgeAddress,
  applicationKey: string,
  listener: EventStreamListener,
  now: () => number = () => performance.now(),
): { close(): void } {
  let closed = false;
  let failures = 0;
  let request: ReturnType<typeof https.get> | undefined;
  let retry: NodeJS.Timeout | undefined;

  const reconnect = (error: Error) => {
    request = undefined;
    if (closed) return;
    listener.disconnected(error);
    const delay = Math.min(1000 * 2 ** failures, 30_000);
    failures += 1;
    retry = setTimeout(open, delay);
  };

  const open = () => {
    const parser = new EventStreamParser();
    let failed = false;
    // a bridge that takes the connection and never answers would hold the stream for ever; once
    // the answer has begun, the stream may stay silent as long as it likes
    const unanswered = setTimeout(() => {
      request?.destroy(new Error('The event stream did not answer'));
    }, 15_000);
    const fail = (error: Error) => {
      clearTimeout(unanswered);
      if (failed) return;
      failed = true;
      reconnect(error);
    };
    request = https.get(
      {
        ...tlsOptions(address),
        path: '/eventstream/clip/v2',
        headers: {
          'hue-application-key': applicationKey,
          accept: 'text/event-stream',
        },
      },
      (response) => {
        clearTimeout(unanswered);
        if (response.statusCode !== 200) {
          response.resume();
          fail(new BridgeAnswerError(response.statusCode ?? 0, 'the event stream'));
          return;
        }
        failures = 0;
        listener.connected();
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          const arrivedAt = now();
          for (const message of parser.feed(chunk)) {
            let containers: unknown;
            try {
              containers = JSON.parse(message.data);
            } catch {
              // a message that is not JSON is skipped; the stream goes on
              continue;
            }
            if (Array.isArray(containers))
              listener.events(containers as EventContainer[], arrivedAt);
          }
        });
        response.on('end', () => {
          fail(new Error('The event stream ended'));
        });
        response.on('error', fail);
      },
    );
    request.on('socket', (socket) => socket.setKeepAlive(true, 30_000));
    request.on('error', fail);
  };

  open();
  return {
    close() {
      closed = true;
      clearTimeout(retry);
      request?.destroy();
    },
  };
}

/** The button reports in one message from the event stream, each named by its button's id. */
export function buttonReportsIn(containers: readonly EventContainer[]): ButtonReport[] {
  // the containers come from the bridge as JSON, unchecked: anything not shaped as expected is
  // passed over rather than allowed to throw inside the stream's handler
  const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;
  const reports: ButtonReport[] = [];
  for (const container of containers as readonly unknown[]) {
    if (!isObject(container) || container['type'] !== 'update') continue;
    const resources = container['data'];
    if (!Array.isArray(resources)) continue;
    for (const resource of resources as readonly unknown[]) {
      if (!isObject(resource) || resource['type'] !== 'button') continue;
      const button = resource['button'];
      const report = isObject(button) ? button['button_report'] : undefined;
      if (!isObject(report)) continue;
      const { event, updated } = report;
      const time = typeof updated === 'string' ? Date.parse(updated) : NaN;
      if (typeof resource['id'] === 'string' && typeof event === 'string' && !Number.isNaN(time))
        reports.push({ button: resource['id'], event, updated: time });
    }
  }
  return reports;
}
