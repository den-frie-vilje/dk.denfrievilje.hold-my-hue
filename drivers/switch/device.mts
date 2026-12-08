import Homey from 'homey';

import type HoldMyHueApp from '../../app.mts';
import { DEFAULT_HOLD_TIMING, HoldDetector } from '../../lib/HoldDetector.mts';
import type { HoldEvent } from '../../lib/HoldDetector.mts';
import { rampValue } from '../../lib/ramp.mts';
import type { SwitchStore } from './driver.mts';

// the Flow cards' button values, by control id, as a four-button switch numbers its buttons
// (docs/protocol.md)
const BUTTONS: Readonly<Record<number, string>> = {
  1: 'top_left',
  2: 'bottom_left',
  3: 'top_right',
  4: 'bottom_right',
};

const CARDS: Readonly<Record<HoldEvent['type'], string>> = {
  pressed: 'pressed',
  holdStarted: 'hold_started',
  held: 'held',
  released: 'released',
};

/** A value bound to a button's hold: where it goes at a number of steps. */
type Ramp = (steps: number) => void;

/** Another device's capability, as the Flow card's autocomplete chose it. */
export interface RampTargetChoice {
  readonly deviceId: string;
  readonly capabilityId: string;
}

/** One Friends of Hue switch: its buttons' presses and holds, as Flow triggers. */
export default class SwitchDevice extends Homey.Device {
  #detector!: HoldDetector;
  #stopListening: (() => void) | undefined;
  readonly #ramps = new Map<string, Ramp>();
  /** Homey's error log, for a promise's catch. */
  private readonly logError = (error: unknown): void => {
    this.error(error);
  };

  /** Starts hearing the switch's buttons through its bridge. */
  override async onInit(): Promise<void> {
    this.#detector = this.#newDetector();
    // shortcut: the bridge and the button ids are fixed at pairing; a switch removed and added
    // again on the bridge may get new ids and then needs adding again in Homey; read them again
    // under Repair if that turns out to happen
    const { bridgeId, buttons } = this.getStore() as SwitchStore;
    // listening starts before anything is awaited, so a removal meanwhile can stop it; each
    // change of availability waits for the one before it
    let availability = this.setUnavailable(this.homey.__('device.connecting')).catch(this.logError);
    const show = (change: () => Promise<void>) => {
      availability = availability.then(change).catch(this.logError);
    };
    const app = this.homey.app as Homey.App & Pick<HoldMyHueApp, 'listen'>;
    this.#stopListening = app.listen(bridgeId, {
      connected: () => {
        show(() => this.setAvailable());
      },
      disconnected: (refused) => {
        this.#detector.disconnected();
        const message = this.homey.__(refused ? 'device.refused' : 'device.unreachable');
        show(() => this.setUnavailable(message));
      },
      reports: (reports) => {
        const own = reports.flatMap((report) => {
          const button = BUTTONS[buttons[report.button] ?? 0];
          return button === undefined ? [] : [{ ...report, button }];
        });
        if (own.length > 0) this.#detector.receive(own);
      },
    });
  }

  /**
   * Binds another device's value to the button's hold that is under way: the value follows each
   * step, by a share of its range (`change`, negative for down), and ends where it stood when the
   * button was let go by the bridge's times. Without a hold under way it does nothing.
   */
  async bindToHold(button: string, choice: RampTargetChoice, change: number): Promise<void> {
    if (this.#detector.stepsOf(button) === undefined) return;
    const app = this.homey.app as Homey.App & Pick<HoldMyHueApp, 'devicesApi'>;
    const devices = await app.devicesApi();
    const { deviceId, capabilityId } = choice;
    const capability = (await devices.getDevice({ id: deviceId })).capabilitiesObj?.[capabilityId];
    const { value, min, max, decimals } = capability ?? {};
    if (typeof value !== 'number' || min === undefined || max === undefined)
      throw new Error(this.homey.__('ramp.not_a_range'));
    // shortcut: a hold that ended while the value was read is left alone, which only a hold
    // shorter than that read can do
    const steps = this.#detector.stepsOf(button);
    if (steps === undefined) return;
    const target = { start: value, min, max, decimals };
    // one request at a time, and only the newest value waits, so a slow device never falls behind
    let waiting: number | undefined;
    let sending = false;
    const send = async () => {
      sending = true;
      while (waiting !== undefined) {
        const next = waiting;
        waiting = undefined;
        await devices
          .setCapabilityValue({ deviceId, capabilityId, value: next })
          .catch(this.logError);
      }
      sending = false;
    };
    const ramp: Ramp = (at) => {
      waiting = rampValue(target, change, at);
      if (!sending) void send();
    };
    this.#ramps.set(button, ramp);
    ramp(steps);
  }

  /** Takes a new time between steps, from the next press on; a hold under way keeps its own. */
  override async onSettings({
    newSettings,
  }: {
    newSettings: Record<string, unknown>;
  }): Promise<void> {
    this.#detector.retime(timing(newSettings['step_interval']));
  }

  /** Stops hearing the switch. */
  override async onUninit(): Promise<void> {
    // Homey may call this again after onDeleted
    this.#stopListening?.();
    this.#stopListening = undefined;
    this.#detector.close();
  }

  /** Stops hearing the switch once it is removed. */
  override async onDeleted(): Promise<void> {
    await this.onUninit();
  }

  #newDetector() {
    return new HoldDetector(
      (event) => {
        if (event.type === 'held') this.#ramps.get(event.button)?.(event.step);
        if (event.type === 'released') {
          this.#ramps.get(event.button)?.(event.stepsUntilRelease);
          this.#ramps.delete(event.button);
        }
        this.homey.flow
          .getDeviceTriggerCard(CARDS[event.type])
          .trigger(this, event.type === 'held' ? { step: event.step } : {}, {
            button: event.button,
          })
          .catch(this.logError);
      },
      timing(this.getSetting('step_interval')),
    );
  }
}

/**
 * The hold's times with the switch's step interval, in seconds, kept within the setting's range;
 * anything else, such as a value set through the Web API, falls back to the default.
 */
function timing(stepInterval: unknown) {
  const seconds =
    typeof stepInterval === 'number' && Number.isFinite(stepInterval)
      ? Math.min(2, Math.max(0.2, stepInterval))
      : DEFAULT_HOLD_TIMING.stepInterval / 1000;
  return { ...DEFAULT_HOLD_TIMING, stepInterval: seconds * 1000 };
}
