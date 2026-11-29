// A vault "location" that lives in memory. Used by tests, and as the reference for the provider contract:
//
//   read()                    -> { text, version } or null when no file exists yet
//   write(text, expected)     -> { version }; `expected` is the version this device last saw (null = the file must not exist)
//                                throws ConflictError when the stored version is different
//
// A version is any string that changes whenever the stored content changes.

import { ConflictError } from './errors.js';

export class MemoryStorage {
  constructor() {
    this.text = null;
    this.counter = 0;
  }

  async read() {
    return this.text === null ? null : { text: this.text, version: String(this.counter) };
  }

  async write(text, expected) {
    const current = this.text === null ? null : String(this.counter);
    if (current !== expected) throw new ConflictError();
    this.text = text;
    this.counter += 1;
    return { version: String(this.counter) };
  }

  /** Simulates another device writing the file. */
  external(text) {
    this.text = text;
    this.counter += 1;
  }
}
