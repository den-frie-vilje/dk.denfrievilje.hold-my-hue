import Homey from 'homey';

import type ButtonHoldApp from '../../app.mts';
import { rampChoices } from '../../lib/homeyDevices.mts';
import type { RampChoice } from '../../lib/homeyDevices.mts';
import {
  createApplicationKey,
  getResources,
  LinkButtonNotPressedError,
} from '../../lib/HueBridge.mts';
import type { Resource } from '../../lib/HueBridge.mts';
import type SwitchDevice from './device.mts';

/** What a switch keeps between restarts: its bridge, and the control id of each of its buttons. */
export interface SwitchStore {
  /** The bridge the switch is paired to. */
  readonly bridgeId: string;
  /** The control id of each button, by the button's resource id. */
  readonly buttons: Readonly<Record<string, number>>;
}

/** A bridge as the pairing view shows it. */
interface PairingBridge {
  readonly id: string;
  readonly name: string;
  readonly linked: boolean;
}

// the bridge allows at most 40 characters (openHAB, CreateUserRequest.java)
const DEVICE_TYPE = 'button-hold-for-hue#homey';

/** Friends of Hue switches: pairing them through their bridge, and the Flow cards they share. */
export default class SwitchDriver extends Homey.Driver {
  /**
   * Lets each trigger run only the Flows set for the button that was used, and lets the action
   * bind another device's value to a hold.
   */
  override async onInit(): Promise<void> {
    const ramp = this.homey.flow.getActionCard('ramp');
    ramp.registerArgumentAutocompleteListener('target', async (query: string) =>
      rampChoices(Object.values(await (await this.#app.devicesApi()).getDevices()), query),
    );
    ramp.registerRunListener(
      async (args: {
        device: SwitchDevice;
        button: string;
        target: RampChoice;
        change: number;
      }) => {
        await args.device.bindToHold(args.button, args.target, args.change);
      },
    );
    for (const id of ['pressed', 'hold_started', 'held', 'released'])
      this.homey.flow
        .getDeviceTriggerCard(id)
        .registerRunListener(
          async (args: { button: string }, state: { button: string }) =>
            args.button === state.button,
        );
  }

  /**
   * Pairs in two steps: the link button, pressed on each bridge Homey has no key for yet, then
   * the switches on the bridges it has keys for.
   */
  override async onPair(session: Homey.Driver.PairSession): Promise<void> {
    session.setHandler('bridges', async () => this.#bridges());
    session.setHandler('link', async () => {
      await Promise.all(
        this.#app.bridges().map(async (bridge) => {
          if (this.#app.applicationKey(bridge.bridgeId) !== undefined) return;
          try {
            this.#app.saveApplicationKey(
              bridge.bridgeId,
              await createApplicationKey(bridge, DEVICE_TYPE),
            );
          } catch (error) {
            if (!(error instanceof LinkButtonNotPressedError)) this.error(error);
          }
        }),
      );
      return this.#bridges();
    });
    session.setHandler('list_devices', async () => this.#switches());
  }

  get #app() {
    return this.homey.app as Homey.App &
      Pick<ButtonHoldApp, 'bridges' | 'applicationKey' | 'saveApplicationKey' | 'devicesApi'>;
  }

  #bridges(): PairingBridge[] {
    const results = this.homey.discovery.getStrategy('hue').getDiscoveryResults();
    return Object.values(results).map((result) => ({
      id: result.id,
      name: ('name' in result ? result.name : undefined) ?? result.id,
      linked: this.#app.applicationKey(result.id.toLowerCase()) !== undefined,
    }));
  }

  // the Friends of Hue switches on every bridge with a key, each with its buttons; a bridge that
  // can't be reached leaves out its switches, unless no bridge could be
  async #switches() {
    const found = await Promise.allSettled(
      this.#app.bridges().map(async (bridge) => {
        const applicationKey = this.#app.applicationKey(bridge.bridgeId);
        if (applicationKey === undefined) return [];
        const [devices, buttons] = await Promise.all([
          getResources(bridge, applicationKey, 'device'),
          getResources(bridge, applicationKey, 'button'),
        ]);
        return devices
          .filter((device) => field(device, 'product_data', 'model_id') === 'FOHSWITCH')
          .map((device) => {
            const store: SwitchStore = {
              bridgeId: bridge.bridgeId,
              buttons: Object.fromEntries(
                buttons
                  .filter((button) => field(button, 'owner', 'rid') === device.id)
                  .map((button) => [button.id, Number(field(button, 'metadata', 'control_id'))]),
              ),
            };
            const name = field(device, 'metadata', 'name');
            return {
              name: typeof name === 'string' ? name : device.id,
              data: { id: device.id },
              store,
            };
          });
      }),
    );
    const switches = found.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
    const failure = found.find((result) => result.status === 'rejected');
    if (switches.length === 0 && failure) throw failure.reason;
    return switches;
  }
}

const field = (resource: Resource, group: string, name: string): unknown =>
  (resource[group] as Record<string, unknown> | undefined)?.[name];
