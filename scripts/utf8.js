#!/usr/bin/env node
// UTF-8 encoder, decoder and validator written from the byte ranges in RFC 3629,
// with the same error replacement rules as the WHATWG Encoding standard.
"use strict";

class Utf8Error extends Error {
  constructor(offset) {
    super(`invalid UTF-8 at byte ${offset}`);
    this.name = "Utf8Error";
    this.offset = offset;
  }
}

const REPLACEMENT = 0xfffd;

class Decoder {
  constructor({ fatal = false, keepBom = false } = {}) {
    this.fatal = fatal;
    this.keepBom = keepBom;
    this.reset();
  }

  reset() {
    this.need = 0; // continuation bytes still expected
    this.seen = 0;
    this.code = 0;
    this.lower = 0x80; // allowed range for the next continuation byte
    this.upper = 0xbf;
    this.position = 0; // bytes consumed by earlier calls
    this.start = 0; // offset of the sequence in progress
    this.atStart = true;
  }

  write(bytes, { stream = true } = {}) {
    if (!(bytes instanceof Uint8Array)) throw new TypeError("input must be a Buffer or Uint8Array");
    const units = [];
    let out = "";
    const emit = (cp) => {
      if (this.atStart) {
        this.atStart = false;
        if (cp === 0xfeff && !this.keepBom) return;
      }
      if (cp > 0xffff) {
        cp -= 0x10000;
        units.push(0xd800 | (cp >> 10), 0xdc00 | (cp & 0x3ff));
      } else {
        units.push(cp);
      }
      if (units.length >= 8192) {
        out += String.fromCharCode.apply(null, units);
        units.length = 0;
      }
    };
    const fail = (offset) => {
      if (this.fatal) {
        this.reset();
        throw new Utf8Error(offset);
      }
      emit(REPLACEMENT);
    };

    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      if (this.need === 0) {
        this.start = this.position + i;
        if (b <= 0x7f) emit(b);
        else if (b >= 0xc2 && b <= 0xdf) {
          this.need = 1;
          this.code = b & 0x1f;
        } else if (b >= 0xe0 && b <= 0xef) {
          if (b === 0xe0) this.lower = 0xa0; // no overlong forms
          if (b === 0xed) this.upper = 0x9f; // no surrogates
          this.need = 2;
          this.code = b & 0x0f;
        } else if (b >= 0xf0 && b <= 0xf4) {
          if (b === 0xf0) this.lower = 0x90;
          if (b === 0xf4) this.upper = 0x8f; // nothing above U+10FFFF
          this.need = 3;
          this.code = b & 0x07;
        } else fail(this.start);
        continue;
      }
      if (b < this.lower || b > this.upper) {
        this.need = this.seen = 0;
        this.lower = 0x80;
        this.upper = 0xbf;
        fail(this.start);
        i--; // the offending byte may start the next character
        continue;
      }
      this.lower = 0x80;
      this.upper = 0xbf;
      this.code = (this.code << 6) | (b & 0x3f);
      if (++this.seen === this.need) {
        emit(this.code);
        this.need = this.seen = 0;
      }
    }
    this.position += bytes.length;

    if (!stream) {
      if (this.need !== 0) fail(this.start);
      out += String.fromCharCode.apply(null, units);
      this.reset();
      return out;
    }
    return out + String.fromCharCode.apply(null, units);
  }

  end() {
    return this.write(new Uint8Array(0), { stream: false });
  }
}

function decode(bytes, options) {
  return new Decoder(options).write(bytes, { stream: false });
}

function encode(text) {
  if (typeof text !== "string") throw new TypeError("input must be a string");
  const out = Buffer.alloc(text.length * 3);
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    let cp = text.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdfff) {
      const low = text.charCodeAt(i + 1);
      if (cp <= 0xdbff && low >= 0xdc00 && low <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (low - 0xdc00);
        i++;
      } else cp = REPLACEMENT; // lone surrogate
    }
    if (cp < 0x80) out[n++] = cp;
    else if (cp < 0x800) {
      out[n++] = 0xc0 | (cp >> 6);
      out[n++] = 0x80 | (cp & 0x3f);
    } else if (cp < 0x10000) {
      out[n++] = 0xe0 | (cp >> 12);
      out[n++] = 0x80 | ((cp >> 6) & 0x3f);
      out[n++] = 0x80 | (cp & 0x3f);
    } else {
      out[n++] = 0xf0 | (cp >> 18);
      out[n++] = 0x80 | ((cp >> 12) & 0x3f);
      out[n++] = 0x80 | ((cp >> 6) & 0x3f);
      out[n++] = 0x80 | (cp & 0x3f);
    }
  }
  return out.subarray(0, n);
}

// Offset of the first invalid sequence, or -1 if the whole input is valid.
function firstInvalid(bytes) {
  try {
    decode(bytes, { fatal: true });
    return -1;
  } catch (e) {
    if (e instanceof Utf8Error) return e.offset;
    throw e;
  }
}

const USAGE = "usage: utf8.js check|fix [FILE]";

function main(argv) {
  const fs = require("node:fs");
  const [command, file, ...extra] = argv;
  if ((command !== "check" && command !== "fix") || extra.length) {
    console.error(USAGE);
    return 2;
  }
  let data;
  try {
    data = fs.readFileSync(file && file !== "-" ? file : 0);
  } catch (e) {
    console.error(`utf8: ${e.message}`);
    return 2;
  }
  if (command === "fix") {
    process.stdout.write(encode(decode(data, { keepBom: true })));
    return 0;
  }
  const at = firstInvalid(data);
  if (at < 0) {
    console.log("valid UTF-8");
    return 0;
  }
  let line = 1;
  for (let i = 0; i < at; i++) if (data[i] === 0x0a) line++;
  console.log(`invalid UTF-8 at byte ${at} (line ${line}): 0x${data[at].toString(16).padStart(2, "0")}`);
  return 1;
}

module.exports = { Decoder, decode, encode, firstInvalid, Utf8Error };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
