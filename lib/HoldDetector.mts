// Turns a switch's presses and releases, as the bridge reports them, into taps, holds and the steps
// of a hold. Friends of Hue switches report only `initial_press` and `short_release`, and the bridge
// sends at most one message a second (docs/protocol.md), so a hold is a press whose release has not
// arrived after more than that second. aiohue detects holds the same way, on its own clock
// (docs/prior-work.md).

/** One button event as the bridge reports it. */
export interface ButtonReport {
  /** Which button. */
  readonly button: string;
  /** The bridge's name for the event; only `initial_press` and `short_release` are used. */
  readonly event: string;
  /**
   * The bridge's own time of the event, in milliseconds. Only the difference between two of these
   * is used, since the bridge's clock and this one are not the same.
   */
  readonly updated: number;
}

/** Why a hold ended. */
export type HoldEnd =
  /** The bridge reported the release. */
  | 'released'
  /** The hold reached the hold limit before any release arrived. */
  | 'limit'
  /** The release can no longer arrive: the event stream dropped, or the button was pressed again. */
  | 'lost';

/** What the detector tells its listener, in the order it happens. */
export type HoldEvent =
  /** A press released before the hold threshold; it arrives up to a second after the release. */
  | { readonly type: 'pressed'; readonly button: string }
  /** The button has been held past the hold threshold. */
  | { readonly type: 'holdStarted'; readonly button: string }
  /** One step of a hold: the first comes with the hold's start, the next every step interval. */
  | { readonly type: 'held'; readonly button: string; readonly step: number }
  /**
   * The hold ended. `stepsUntilRelease` is how many steps fit between the press and the release
   * by the bridge's own times, so a value ramped per step can be put where it was at the release.
   */
  | {
      readonly type: 'released';
      readonly button: string;
      readonly ended: HoldEnd;
      readonly steps: number;
      readonly stepsUntilRelease: number;
    };

/** The times, in milliseconds, that shape a hold. */
export interface HoldTiming {
  /** How long after a press arrives without its release that the press counts as a hold. */
  readonly holdThreshold: number;
  /** The time between two steps of a hold. */
  readonly stepInterval: number;
  /** How long after a press arrives that its hold ends, whether or not the release has arrived. */
  readonly holdLimit: number;
}

/**
 * The hold threshold clears the one-second gap between the bridge's messages, measured at 1.00 to
 * 1.01 s; the limit ends a hold before 7 s, after which the switch's release was never reported
 * (docs/protocol.md).
 */
export const DEFAULT_HOLD_TIMING: HoldTiming = {
  holdThreshold: 1300,
  stepInterval: 500,
  holdLimit: 6000,
};

type ButtonState =
  | { readonly kind: 'pressed'; readonly pressedAt: number; readonly timer: NodeJS.Timeout }
  | {
      readonly kind: 'holding';
      readonly pressedAt: number;
      steps: number;
      readonly stepTimer: NodeJS.Timeout;
      readonly limitTimer: NodeJS.Timeout;
    }
  // the hold ended here, so the release the bridge may still send is not news
  | { readonly kind: 'ended' };

/** Follows every button of one switch. */
export class HoldDetector {
  readonly #emit: (event: HoldEvent) => void;
  #timing: HoldTiming;
  // steps fall at the threshold and every interval after it, while still short of the limit
  #mostSteps: number;
  readonly #states = new Map<string, ButtonState>();
  readonly #lastUpdated = new Map<string, number>();

  /** Starts following, telling `emit` what the buttons do. */
  constructor(emit: (event: HoldEvent) => void, timing: HoldTiming = DEFAULT_HOLD_TIMING) {
    this.#emit = emit;
    this.#timing = timing;
    this.#mostSteps = mostSteps(timing);
  }

  /** Takes new times from the next press on; a hold under way keeps the times it started with. */
  retime(timing: HoldTiming): void {
    this.#timing = timing;
    this.#mostSteps = mostSteps(timing);
  }

  /** Takes the reports of one message from the bridge, which may hold several, in any order. */
  receive(reports: readonly ButtonReport[]): void {
    for (const report of reports.toSorted((a, b) => a.updated - b.updated)) this.#receive(report);
  }

  /** How many steps the button's hold has taken, or nothing when the button isn't held. */
  stepsOf(button: string): number | undefined {
    const state = this.#states.get(button);
    return state?.kind === 'holding' ? state.steps : undefined;
  }

  /** Ends every hold, since the event stream dropped and no release can arrive meanwhile. */
  disconnected(): void {
    for (const [button, state] of this.#states) this.#end(button, state, 'lost');
  }

  /** Stops every timer, without telling the listener. */
  close(): void {
    for (const state of this.#states.values()) clear(state);
    this.#states.clear();
  }

  #receive({ button, event, updated }: ButtonReport) {
    // the same report twice is news once; an earlier time is still news, as the bridge's clock
    // can step back when it restarts
    if (this.#lastUpdated.get(button) === updated) return;
    this.#lastUpdated.set(button, updated);
    const state = this.#states.get(button);
    if (event === 'initial_press') {
      // a press while the last one is unreleased means its release went missing
      if (state) this.#end(button, state, 'lost');
      this.#press(button, updated);
    } else if (event === 'short_release') {
      this.#states.delete(button);
      if (state) clear(state);
      // a release whose press was missed still means the button was pressed
      if (!state) this.#emit({ type: 'pressed', button });
      else if (state.kind === 'pressed') this.#released(button, updated - state.pressedAt);
      else if (state.kind === 'holding') {
        const stepsUntilRelease = this.#stepsWithin(updated - state.pressedAt);
        this.#emit({
          type: 'released',
          button,
          ended: 'released',
          steps: state.steps,
          stepsUntilRelease,
        });
        // by the bridge's own times this was a tap, whose release arrived late
        if (stepsUntilRelease === 0) this.#emit({ type: 'pressed', button });
      }
    }
  }

  // a release before the hold began here: by the bridge's own times a tap, or a hold whose press
  // arrived late, having waited behind other messages on the bridge
  #released(button: string, heldFor: number) {
    const stepsUntilRelease = this.#stepsWithin(heldFor);
    if (stepsUntilRelease === 0) {
      this.#emit({ type: 'pressed', button });
      return;
    }
    this.#emit({ type: 'holdStarted', button });
    this.#emit({ type: 'held', button, step: 1 });
    this.#emit({ type: 'released', button, ended: 'released', steps: 1, stepsUntilRelease });
  }

  #press(button: string, pressedAt: number) {
    const { holdThreshold, stepInterval, holdLimit } = this.#timing;
    const timer = setTimeout(() => {
      const holding = {
        kind: 'holding' as const,
        pressedAt,
        steps: 1,
        stepTimer: setInterval(() => {
          // a step due at the same moment as the limit is the limit's
          if (holding.steps === this.#mostSteps) return;
          holding.steps += 1;
          this.#emit({ type: 'held', button, step: holding.steps });
        }, stepInterval),
        limitTimer: setTimeout(() => {
          this.#end(button, holding, 'limit');
        }, holdLimit - holdThreshold),
      };
      this.#states.set(button, holding);
      this.#emit({ type: 'holdStarted', button });
      this.#emit({ type: 'held', button, step: 1 });
    }, holdThreshold);
    this.#states.set(button, { kind: 'pressed', pressedAt, timer });
  }

  #end(button: string, state: ButtonState, ended: HoldEnd) {
    clear(state);
    this.#states.set(button, { kind: 'ended' });
    if (state.kind === 'holding')
      this.#emit({
        type: 'released',
        button,
        ended,
        steps: state.steps,
        stepsUntilRelease: state.steps,
      });
  }

  #stepsWithin(heldFor: number) {
    const { holdThreshold, stepInterval } = this.#timing;
    if (heldFor < holdThreshold) return 0;
    return Math.min(Math.floor((heldFor - holdThreshold) / stepInterval) + 1, this.#mostSteps);
  }
}

function mostSteps({ holdLimit, holdThreshold, stepInterval }: HoldTiming) {
  return Math.ceil((holdLimit - holdThreshold) / stepInterval);
}

function clear(state: ButtonState) {
  if (state.kind === 'pressed') clearTimeout(state.timer);
  if (state.kind === 'holding') {
    clearInterval(state.stepTimer);
    clearTimeout(state.limitTimer);
  }
}
