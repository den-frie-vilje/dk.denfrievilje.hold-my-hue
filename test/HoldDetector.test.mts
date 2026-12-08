// The detector against press sequences recorded from a Friends of Hue switch on a Bridge Pro
// (docs/protocol.md): each message is when it arrived and the bridge's own times of its reports,
// both counted from the first press.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import { HoldDetector } from '../lib/HoldDetector.mts';
import type { HoldEvent } from '../lib/HoldDetector.mts';

type Report = readonly [button: string, event: 'initial_press' | 'short_release', updated: number];
type Message =
  readonly [arrivedAt: number, ...reports: Report[]] | readonly [number, 'disconnected'];

const press = (button: string, updated: number): Report => [button, 'initial_press', updated];
const release = (button: string, updated: number): Report => [button, 'short_release', updated];

const describeEvent = (event: HoldEvent) =>
  event.type === 'held'
    ? `held ${event.button} ${event.step}`
    : event.type === 'released'
      ? `released ${event.button} ${event.ended} ${event.steps}/${event.stepsUntilRelease}`
      : `${event.type} ${event.button}`;

// node's mock clock leaves a timer that another timer sets within one step for the next step
const advanceTo = (time: number) => {
  while (Date.now() < time) mock.timers.tick(Math.min(10, time - Date.now()));
};

/** Plays the messages to a detector and returns what it said, each line starting with when. */
function replay(messages: readonly Message[], until: number) {
  const heard: string[] = [];
  const detector = new HoldDetector((event) => {
    heard.push(`${Date.now()} ${describeEvent(event)}`);
  });
  for (const [arrivedAt, ...reports] of messages) {
    advanceTo(arrivedAt);
    if (reports[0] === 'disconnected') detector.disconnected();
    else
      detector.receive(
        (reports as Report[]).map(([button, event, updated]) => ({ button, event, updated })),
      );
  }
  advanceTo(until);
  detector.close();
  return heard;
}

describe('HoldDetector', () => {
  beforeEach(() => {
    mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 0 });
  });
  afterEach(() => {
    mock.timers.reset();
  });

  it('calls a tap pressed when its release arrives a second later', () => {
    const heard = replay(
      [
        [0, press('topLeft', 0)],
        [1012, release('topLeft', 198)],
      ],
      5000,
    );
    assert.deepEqual(heard, ['1012 pressed topLeft']);
  });

  it('calls a tap pressed when the press and release arrive together', () => {
    const heard = replay([[0, press('topLeft', 0), release('topLeft', 150)]], 5000);
    assert.deepEqual(heard, ['0 pressed topLeft']);
  });

  it('steps through a 3.66 s hold and ends it at the release', () => {
    const heard = replay(
      [
        [0, press('topLeft', 0)],
        [3653, release('topLeft', 3663)],
      ],
      8000,
    );
    assert.deepEqual(heard, [
      '1300 holdStarted topLeft',
      '1300 held topLeft 1',
      '1800 held topLeft 2',
      '2300 held topLeft 3',
      '2800 held topLeft 4',
      '3300 held topLeft 5',
      '3653 released topLeft released 5/5',
    ]);
  });

  it('counts the steps up to the release by the bridge, when the release arrives late', () => {
    // released at 2.4 s by the bridge, but the message came a second later
    const heard = replay(
      [
        [0, press('topLeft', 0)],
        [3400, release('topLeft', 2400)],
      ],
      8000,
    );
    assert.equal(heard.at(-1), '3400 released topLeft released 5/3');
  });

  it('ends a 6.66 s hold at the limit and keeps quiet about its release', () => {
    const heard = replay(
      [
        [0, press('topLeft', 0)],
        [6667, release('topLeft', 6655)],
      ],
      9000,
    );
    assert.equal(heard.filter((line) => line.includes('held ')).length, 10);
    assert.equal(heard.at(-1), '6000 released topLeft limit 10/10');
  });

  it('ends a hold whose release never comes, and hears the next button', () => {
    // a 12 s hold, then a tap on another button 27 s later
    const heard = replay(
      [
        [0, press('topLeft', 0)],
        [27412, press('topRight', 27416)],
        [28422, release('topRight', 27555)],
      ],
      30000,
    );
    assert.deepEqual(heard.slice(-2), [
      '6000 released topLeft limit 10/10',
      '28422 pressed topRight',
    ]);
  });

  it('hears both taps of a double tap that arrive in one message', () => {
    const heard = replay(
      [
        [0, press('topLeft', 0)],
        [1010, release('topLeft', 473), press('topLeft', 276), release('topLeft', 198)],
      ],
      5000,
    );
    assert.deepEqual(heard, ['1010 pressed topLeft', '1010 pressed topLeft']);
  });

  it('hears a tap and then another button', () => {
    const heard = replay(
      [
        [0, press('topLeft', 0)],
        [1007, release('topLeft', 195), press('bottomLeft', 948)],
        [2014, release('bottomLeft', 1082)],
      ],
      5000,
    );
    assert.deepEqual(heard, ['1007 pressed topLeft', '2014 pressed bottomLeft']);
  });

  it('ends a hold when the same button is pressed again without a release between', () => {
    const heard = replay(
      [
        [0, press('topLeft', 0)],
        [3000, press('topLeft', 3000)],
        [3200, release('topLeft', 3200)],
      ],
      5000,
    );
    assert.deepEqual(heard.slice(-2), ['3000 released topLeft lost 4/4', '3200 pressed topLeft']);
  });

  it('calls a release without its press a press', () => {
    assert.deepEqual(replay([[500, release('topLeft', 0)]], 5000), ['500 pressed topLeft']);
  });

  it('ignores a report it has already had', () => {
    const heard = replay(
      [
        [0, press('topLeft', 0)],
        [400, release('topLeft', 150)],
        [900, release('topLeft', 150)],
      ],
      5000,
    );
    assert.deepEqual(heard, ['400 pressed topLeft']);
  });

  it("calls a press that arrived late a hold, by the bridge's own times", () => {
    // a tap, then a 1.8 s hold whose press waited behind the tap's release on the bridge
    const heard = replay(
      [
        [40, press('topLeft', 0)],
        [1000, release('topLeft', 150)],
        [2000, press('topLeft', 1300)],
        [3140, release('topLeft', 3100)],
      ],
      6000,
    );
    assert.deepEqual(heard, [
      '1000 pressed topLeft',
      '3140 holdStarted topLeft',
      '3140 held topLeft 1',
      '3140 released topLeft released 1/2',
    ]);
  });

  it('calls a hold a tap after all when its release, late, shows a short press', () => {
    const heard = replay(
      [
        [0, press('topLeft', 0)],
        [1400, release('topLeft', 150)],
      ],
      5000,
    );
    assert.deepEqual(heard, [
      '1300 holdStarted topLeft',
      '1300 held topLeft 1',
      '1400 released topLeft released 1/0',
      '1400 pressed topLeft',
    ]);
  });

  it("still hears a button after the bridge's clock steps back", () => {
    const heard = replay(
      [
        [0, press('topLeft', 5000)],
        [300, release('topLeft', 5150)],
        [2000, press('topLeft', 100)],
        [2300, release('topLeft', 250)],
      ],
      5000,
    );
    assert.deepEqual(heard, ['300 pressed topLeft', '2300 pressed topLeft']);
  });

  it('takes new times from the next press on', () => {
    const heard: string[] = [];
    const detector = new HoldDetector((event) => {
      heard.push(`${Date.now()} ${describeEvent(event)}`);
    });
    detector.retime({ holdThreshold: 1300, stepInterval: 1000, holdLimit: 6000 });
    detector.receive([{ button: 'topLeft', event: 'initial_press', updated: 0 }]);
    advanceTo(3400);
    detector.close();
    assert.deepEqual(
      heard.filter((line) => line.includes('held ')),
      ['1300 held topLeft 1', '2300 held topLeft 2', '3300 held topLeft 3'],
    );
  });

  it('tells how many steps a hold has taken, and nothing once it ends', () => {
    const detector = new HoldDetector(() => undefined);
    detector.receive([{ button: 'topLeft', event: 'initial_press', updated: 0 }]);
    assert.equal(detector.stepsOf('topLeft'), undefined);
    advanceTo(2400);
    assert.equal(detector.stepsOf('topLeft'), 3);
    detector.receive([{ button: 'topLeft', event: 'short_release', updated: 2400 }]);
    assert.equal(detector.stepsOf('topLeft'), undefined);
    detector.close();
  });

  it('ends a hold when the stream drops, and keeps quiet about a release after it', () => {
    const heard = replay(
      [
        [0, press('topLeft', 0)],
        [2000, 'disconnected'],
        [4000, release('topLeft', 3900)],
      ],
      8000,
    );
    assert.equal(heard.at(-1), '2000 released topLeft lost 2/2');
  });
});
