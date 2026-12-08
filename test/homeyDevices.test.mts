import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { rampChoices } from '../lib/homeyDevices.mts';

const devices = [
  {
    id: 'speaker',
    name: 'Living room speaker',
    capabilitiesObj: {
      volume_set: {
        id: 'volume_set',
        title: 'Volume',
        type: 'number',
        min: 0,
        max: 1,
        setable: true,
      },
      volume_mute: { id: 'volume_mute', title: 'Mute', type: 'boolean', setable: true },
    },
  },
  {
    id: 'thermostat',
    name: 'Bathroom floor',
    capabilitiesObj: {
      target_temperature: {
        id: 'target_temperature',
        title: 'Target temperature',
        type: 'number',
        min: 5,
        max: 35,
        setable: true,
      },
      measure_temperature: {
        id: 'measure_temperature',
        title: 'Temperature',
        type: 'number',
        min: -50,
        max: 100,
        setable: false,
      },
    },
  },
  { id: 'unready', name: 'Being added', capabilitiesObj: null },
];

describe('rampChoices', () => {
  it('lists the numbers a device can be set to within a range', () => {
    assert.deepEqual(
      rampChoices(devices, '').map((choice) => choice.name),
      ['Bathroom floor: Target temperature', 'Living room speaker: Volume'],
    );
  });

  it('keeps the choices whose name contains what was typed', () => {
    assert.deepEqual(rampChoices(devices, ' VOL'), [
      { name: 'Living room speaker: Volume', deviceId: 'speaker', capabilityId: 'volume_set' },
    ]);
  });
});
