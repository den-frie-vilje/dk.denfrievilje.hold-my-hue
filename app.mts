import Homey from 'homey';
import { HomeyAPI } from 'homey-api';

import { buttonReportsIn, listenToEvents } from './lib/HueBridge.mts';
import type { BridgeAddress } from './lib/HueBridge.mts';
import type { ButtonReport } from './lib/HoldDetector.mts';
import type { DevicesApi } from './lib/homeyDevices.mts';

/** What a switch hears from its bridge. */
export interface BridgeListener {
  /** The event stream is open. */
  connected(): void;
  /** The event stream closed; presses and releases are missed until it opens again. */
  disconnected(): void;
  /** The button reports of one message, for every switch on the bridge. */
  reports(reports: ButtonReport[]): void;
}

interface Stream {
  readonly listeners: Set<BridgeListener>;
  host?: string;
  connection?: { close(): void };
}

/** The Homey app: the bridges it has keys for, with one event stream each that their switches share. */
export default class ButtonHoldApp extends Homey.App {
  readonly #streams = new Map<string, Stream>();
  #devicesApi: Promise<DevicesApi> | undefined;

  /** Follows the bridges Homey finds, so a stream moves with its bridge's address. */
  override async onInit(): Promise<void> {
    const discovery = this.homey.discovery.getStrategy('hue');
    const followed = new Set<string>();
    const follow = (result: Homey.DiscoveryResult) => {
      if (followed.has(result.id)) return;
      followed.add(result.id);
      result.on('addressChanged', () => {
        this.#open(result.id);
      });
    };
    for (const result of Object.values(discovery.getDiscoveryResults())) follow(result);
    discovery.on('result', (result) => {
      follow(result);
      this.#open(result.id);
    });
  }

  /** Closes every stream. */
  override async onUninit(): Promise<void> {
    for (const stream of this.#streams.values()) stream.connection?.close();
    this.#streams.clear();
  }

  /** The bridges Homey has found on the network, by id, with their addresses. */
  bridges(): BridgeAddress[] {
    return Object.values(this.homey.discovery.getStrategy('hue').getDiscoveryResults()).map(
      (result) => ({ host: result.address, bridgeId: result.id.toLowerCase() }),
    );
  }

  /** The key the bridge gave this app when its link button was pressed, if it has. */
  applicationKey(bridgeId: string): string | undefined {
    return (this.homey.settings.get(`applicationKey.${bridgeId}`) as string | null) ?? undefined;
  }

  /** Keeps the key a bridge gave, and opens its stream if a switch is waiting for it. */
  saveApplicationKey(bridgeId: string, applicationKey: string): void {
    this.homey.settings.set(`applicationKey.${bridgeId}`, applicationKey);
    this.#open(bridgeId);
  }

  /** Homey's Web API for other apps' devices, which a hold can turn up and down. */
  devicesApi(): Promise<DevicesApi> {
    this.#devicesApi ??= (
      HomeyAPI.createAppAPI({ homey: this.homey as never }) as Promise<{ devices: DevicesApi }>
    )
      .then((api) => api.devices)
      .catch((error: unknown) => {
        // try again next time rather than keep the failure
        this.#devicesApi = undefined;
        throw error;
      });
    return this.#devicesApi;
  }

  /** Lets a switch hear its bridge until the function returned is called. */
  listen(bridgeId: string, listener: BridgeListener): () => void {
    let stream = this.#streams.get(bridgeId);
    if (!stream) {
      stream = { listeners: new Set() };
      this.#streams.set(bridgeId, stream);
    }
    stream.listeners.add(listener);
    this.#open(bridgeId);
    return () => {
      stream.listeners.delete(listener);
      if (stream.listeners.size > 0) return;
      stream.connection?.close();
      this.#streams.delete(bridgeId);
    };
  }

  // opens the stream of a bridge that a switch listens to, or reopens it at a new address
  #open(bridgeId: string) {
    const id = bridgeId.toLowerCase();
    const stream = this.#streams.get(id);
    const address = this.bridges().find((bridge) => bridge.bridgeId === id);
    const applicationKey = this.applicationKey(id);
    if (!stream || !address || !applicationKey || stream.host === address.host) return;
    stream.connection?.close();
    stream.host = address.host;
    stream.connection = listenToEvents(address, applicationKey, {
      connected: () => {
        for (const listener of stream.listeners) listener.connected();
      },
      disconnected: (error) => {
        this.log(`Bridge ${id}: ${error.message}`);
        for (const listener of stream.listeners) listener.disconnected();
      },
      events: (containers) => {
        const reports = buttonReportsIn(containers);
        if (reports.length > 0) for (const listener of stream.listeners) listener.reports(reports);
      },
    });
  }
}
