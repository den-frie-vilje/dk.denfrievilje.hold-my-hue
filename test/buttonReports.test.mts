import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buttonReportsIn } from '../lib/HueBridge.mts';
import type { EventContainer } from '../lib/HueBridge.mts';

// the shape of a message from a Bridge Pro, with the ids replaced
const message = [
  {
    creationtime: '2026-12-08T17:58:07Z',
    id: 'container',
    type: 'update',
    data: [
      {
        id: 'top-left',
        type: 'button',
        owner: { rid: 'switch', rtype: 'device' },
        button: {
          button_report: { event: 'short_release', updated: '2026-12-08T17:58:06.956Z' },
          last_event: 'short_release',
        },
      },
      { id: 'sensor', type: 'motion', motion: { motion: true } },
      { id: 'top-right', type: 'button', button: { last_event: 'initial_press' } },
    ],
  },
  { creationtime: '2026-12-08T17:58:07Z', id: 'other', type: 'delete', data: [] },
] as unknown as EventContainer[];

describe('buttonReportsIn', () => {
  it('reads each button report with the bridge time in milliseconds', () => {
    assert.deepEqual(buttonReportsIn(message), [
      {
        button: 'top-left',
        event: 'short_release',
        updated: Date.UTC(2026, 11, 8, 17, 58, 6, 956),
      },
    ]);
  });

  it('passes over null and malformed entries', () => {
    const odd = [null, { type: 'update', data: [null, 7, { type: 'button', id: 'x' }] }];
    assert.deepEqual(buttonReportsIn(odd as unknown as EventContainer[]), []);
  });

  it('passes over containers without data', () => {
    assert.deepEqual(buttonReportsIn([{ type: 'update' }] as unknown as EventContainer[]), []);
  });
});
