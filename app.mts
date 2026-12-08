import Homey from 'homey';
import { HomeyAPI } from 'homey-api';

import { buttonReportsIn, isKeyRefused, listenToEvents } from './lib/HueBridge.mts';
import type { BridgeAddress } from './lib/HueBridge.mts';
import type { ButtonReport } from './lib/HoldDetector.mts';
import type { DevicesApi } from './lib/homeyDevices.mts';

/** What a switch hears from its bridge. */
export interface BridgeListener {
  /** The event stream is open. */
  connected(): void;
  /**
   * The event stream closed; presses and releases are missed until it opens again. `refused`
   * says the bridge no longer accepts the app's key, so its link button must be pressed again.
   */
  disconnected(refused: boolean): void;
  /** The button reports of one message, for every switch on the bridge. */
  reports(reports: ButtonReport[]): void;
}

interface Stream {
  readonly listeners: Set<BridgeListener>;
  host: string | undefined;
  connection: { close(): void } | undefined;
  // whether the stream is open now, so a switch that starts listening later is told so
  connected: boolean;
}

/** The Homey app: the bridges it has keys for, with one event stream each that their switches share. */
export default class HoldMyHueApp extends Homey.App {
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

  /** Forgets a key the bridge refused, so pairing asks for its link button again. */
  forgetApplicationKey(bridgeId: string): void {
    this.homey.settings.unset(`applicationKey.${bridgeId.toLowerCase()}`);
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
    const id = bridgeId.toLowerCase();
    let stream = this.#streams.get(id);
    if (!stream) {
      stream = { listeners: new Set(), connected: false, host: undefined, connection: undefined };
      this.#streams.set(id, stream);
    }
    stream.listeners.add(listener);
    if (stream.connected) listener.connected();
    this.#open(id);
    return () => {
      if (!stream.listeners.delete(listener) || stream.listeners.size > 0) return;
      stream.connection?.close();
      if (this.#streams.get(id) === stream) this.#streams.delete(id);
    };
  }

  // opens the stream of a bridge that a switch listens to, or reopens it at a new address
  #open(bridgeId: string) {
    const id = bridgeId.toLowerCase();
    const stream = this.#streams.get(id);
    const address = this.bridges().find((bridge) => bridge.bridgeId === id);
    const applicationKey = this.applicationKey(id);
    if (!stream || !address || !applicationKey || stream.host === address.host) return;
    // closing tells the stream's own listener nothing, so the switches hear it here: a press under
    // way can't be released on the old connection
    if (stream.connection) this.#disconnected(stream, false);
    stream.connection?.close();
    stream.host = address.host;
    stream.connection = listenToEvents(address, applicationKey, {
      connected: () => {
        stream.connected = true;
        for (const listener of stream.listeners) listener.connected();
      },
      disconnected: (error) => {
        const refused = isKeyRefused(error);
        // a stream retrying tells only once that it is down
        if (stream.connected || refused) this.log(`Bridge ${id}: ${error.message}`);
        if (refused) {
          this.forgetApplicationKey(id);
          stream.connection?.close();
          stream.connection = undefined;
          stream.host = undefined;
        }
        this.#disconnected(stream, refused);
      },
      events: (containers) => {
        let reports: ButtonReport[];
        try {
          reports = buttonReportsIn(containers);
        } catch (error) {
          this.error(error);
          return;
        }
        if (reports.length > 0) for (const listener of stream.listeners) listener.reports(reports);
      },
    });
  }

  #disconnected(stream: Stream, refused: boolean) {
    if (!stream.connected && !refused) return;
    stream.connected = false;
    for (const listener of stream.listeners) listener.disconnected(refused);
  }
}
