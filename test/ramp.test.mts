import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { rampValue } from '../lib/ramp.mts';

const volume = { start: 0.3, min: 0, max: 1, decimals: 2 };

describe('rampValue', () => {
  it('changes the value by a share of the range per step, from where it started', () => {
    assert.equal(rampValue(volume, 0.05, 3), 0.45);
    assert.equal(rampValue(volume, -0.05, 2), 0.2);
  });

  it('keeps the value within the range', () => {
    assert.equal(rampValue(volume, 0.1, 20), 1);
    assert.equal(rampValue(volume, -0.1, 20), 0);
  });

  it('works on a range that does not start at zero, such as a thermostat', () => {
    const thermostat = { start: 21, min: 5, max: 35, decimals: 1 };
    assert.equal(rampValue(thermostat, 0.01, 2), 21.6);
  });

  it('returns the start for no steps', () => {
    assert.equal(rampValue(volume, 0.05, 0), 0.3);
  });
});
