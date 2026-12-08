// The server-sent events format the bridge streams at /eventstream/clip/v2 (WHATWG HTML,
// "Server-sent events", interpreting an event stream): `id:` and `data:` fields, a blank line
// ends a message, a line starting with a colon is a comment.

/** One message of the stream: the id the bridge gave it and its data, a JSON array of event containers. */
export interface StreamMessage {
  readonly id: string | undefined;
  readonly data: string;
}

/** Cuts the stream's text into messages as it arrives, in pieces of any size. */
export class EventStreamParser {
  #buffer = '';
  #id: string | undefined;
  #data: string[] = [];

  /** Takes the next piece of the stream and returns the messages it completes. */
  feed(chunk: string): StreamMessage[] {
    this.#buffer += chunk;
    // a carriage return at the end may be the first half of a CRLF still arriving
    const end = this.#buffer.endsWith('\r') ? -1 : undefined;
    const lines = this.#buffer.slice(0, end).split(/\r\n|\r|\n/);
    // the last piece is a line still arriving
    this.#buffer = (lines.pop() ?? '') + (end === undefined ? '' : '\r');
    const messages: StreamMessage[] = [];
    for (const line of lines) {
      if (line === '') {
        if (this.#data.length > 0) messages.push({ id: this.#id, data: this.#data.join('\n') });
        this.#data = [];
        continue;
      }
      if (line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
      if (field === 'data') this.#data.push(value);
      else if (field === 'id') this.#id = value;
    }
    return messages;
  }
}
