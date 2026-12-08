import Homey from 'homey';

import type ButtonHoldApp from '../../app.mts';
import { DEFAULT_HOLD_TIMING, HoldDetector } from '../../lib/HoldDetector.mts';
import type { HoldEvent } from '../../lib/HoldDetector.mts';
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

/** One Works with Hue switch: its buttons' presses and holds, as Flow triggers. */
export default class SwitchDevice extends Homey.Device {
  #detector!: HoldDetector;
  #stopListening: (() => void) | undefined;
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
