import Homey from 'homey';

import type ButtonHoldApp from '../../app.mts';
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
    this.#detector = this.#newDetector(this.getSetting('step_interval') as number);
    const { bridgeId, buttons } = this.getStore() as SwitchStore;
    await this.setUnavailable(this.homey.__('device.connecting'));
    const app = this.homey.app as Homey.App & Pick<ButtonHoldApp, 'listen'>;
    this.#stopListening = app.listen(bridgeId, {
      connected: () => {
        this.setAvailable().catch(this.logError);
      },
      disconnected: () => {
        this.#detector.disconnected();
        this.setUnavailable(this.homey.__('device.unreachable')).catch(this.logError);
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
    const app = this.homey.app as Homey.App & Pick<ButtonHoldApp, 'devicesApi'>;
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

  /** Takes a new time between steps, from the next press on. */
  override async onSettings({
    newSettings,
  }: {
    newSettings: Record<string, unknown>;
  }): Promise<void> {
    this.#detector.close();
    this.#detector = this.#newDetector(newSettings['step_interval'] as number);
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

  #newDetector(stepInterval: number) {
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
      { ...DEFAULT_HOLD_TIMING, stepInterval: stepInterval * 1000 },
    );
  }
}
