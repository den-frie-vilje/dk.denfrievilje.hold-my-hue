import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { EventStreamParser } from '../lib/eventStream.mts';

describe('EventStreamParser', () => {
  it('cuts messages at blank lines, whatever the pieces they arrive in', () => {
    const parser = new EventStreamParser();
    const text = ': hi\n\nid: 1:0\ndata: [{"a":1}]\n\nid: 2:0\r\ndata: [\r\ndata: 2]\r\n\r\n';
    const messages = [];
    for (let at = 0; at < text.length; at += 1)
      messages.push(...parser.feed(text.slice(at, at + 1)));
    assert.deepEqual(messages, [
      { id: '1:0', data: '[{"a":1}]' },
      { id: '2:0', data: '[\n2]' },
    ]);
  });

  it('keeps a message until its blank line arrives', () => {
    const parser = new EventStreamParser();
    assert.deepEqual(parser.feed('data: [1]\n'), []);
    assert.deepEqual(parser.feed('\n'), [{ id: undefined, data: '[1]' }]);
  });
});
