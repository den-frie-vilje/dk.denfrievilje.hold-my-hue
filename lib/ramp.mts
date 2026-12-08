// Where a value bound to a hold stands after a number of steps. Each value is worked out from where
// the ramp started rather than from the last one set, so a step that was lost or arrived late never
// adds up, and the value at the release can be put where it stood when the button was let go.

/** A numeric capability of another device, as a ramp reads it before it starts. */
export interface RampTarget {
  /** Its value when the ramp started. */
  readonly start: number;
  /** Its lowest value. */
  readonly min: number;
  /** Its highest value. */
  readonly max: number;
  /** How many decimals the capability keeps, if it says. */
  readonly decimals?: number | undefined;
}

/**
 * The value after a number of steps, each changing the value by a share of the capability's range
 * (0.05 is 5 percent of it, negative turns it down), kept within the range.
 */
export function rampValue(target: RampTarget, change: number, steps: number): number {
  const { start, min, max, decimals } = target;
  const value = Math.min(max, Math.max(min, start + change * (max - min) * steps));
  const scale = 10 ** (decimals ?? 2);
  return Math.round(value * scale) / scale;
}
