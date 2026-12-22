#!/usr/bin/env node
// SHA-3 and SHAKE (FIPS 202), written from the description of the Keccak sponge.
//
//   sha3.js ALGORITHM [FILE] [--length BYTES]
//
// Reads standard input when FILE is missing or "-". Not constant-time hardened and
// much slower than node:crypto; it is here to understand the thing.
"use strict";

const fs = require("node:fs");

const ALGORITHMS = {
  "sha3-224": { rate: 144, suffix: 0x06, size: 28 },
  "sha3-256": { rate: 136, suffix: 0x06, size: 32 },
  "sha3-384": { rate: 104, suffix: 0x06, size: 48 },
  "sha3-512": { rate: 72, suffix: 0x06, size: 64 },
  shake128: { rate: 168, suffix: 0x1f, size: null },
  shake256: { rate: 136, suffix: 0x1f, size: null },
};

// The tables are generated from their definitions, so there are no long lists of
// constants to mistype.

// Rotation of each lane in the rho step, indexed by x + 5y.
const ROTATION = (() => {
  const table = new Array(25).fill(0);
  let x = 1;
  let y = 0;
  for (let t = 0; t < 24; t++) {
    table[x + 5 * y] = (((t + 1) * (t + 2)) / 2) % 64;
    [x, y] = [y, (2 * x + 3 * y) % 5];
  }
  return table;
})();

// Round constants for the iota step, as [low, high] pairs, from the 8-bit LFSR.
const ROUND_CONSTANTS = (() => {
  const constants = [];
  let lfsr = 1;
  for (let round = 0; round < 24; round++) {
    let low = 0;
    let high = 0;
    for (let j = 0; j < 7; j++) {
      if (lfsr & 1) {
        const bit = (1 << j) - 1;
        if (bit < 32) low |= 1 << bit;
        else high |= 1 << (bit - 32);
      }
      lfsr = ((lfsr << 1) ^ ((lfsr >> 7) * 0x71)) & 0xff;
    }
    constants.push([low >>> 0, high >>> 0]);
  }
  return constants;
})();

// Keccak-f[1600]. Lane i is state[2i] (low half) and state[2i + 1] (high half).
function permute(state) {
  const column = new Uint32Array(10);
  const moved = new Uint32Array(50);
  for (const [rcLow, rcHigh] of ROUND_CONSTANTS) {
    // theta
    for (let x = 0; x < 10; x++) {
      column[x] = state[x] ^ state[x + 10] ^ state[x + 20] ^ state[x + 30] ^ state[x + 40];
    }
    for (let x = 0; x < 5; x++) {
      const before = 2 * ((x + 4) % 5);
      const after = 2 * ((x + 1) % 5);
      const low = column[before] ^ ((column[after] << 1) | (column[after + 1] >>> 31));
      const high = column[before + 1] ^ ((column[after + 1] << 1) | (column[after] >>> 31));
      for (let i = 2 * x; i < 50; i += 10) {
        state[i] ^= low;
        state[i + 1] ^= high;
      }
    }
    // rho and pi
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        const from = 2 * (x + 5 * y);
        const to = 2 * (y + 5 * ((2 * x + 3 * y) % 5));
        let n = ROTATION[x + 5 * y];
        let low = state[from];
        let high = state[from + 1];
        if (n >= 32) {
          [low, high] = [high, low];
          n -= 32;
        }
        // A shift by 32 does nothing in JavaScript, so zero needs its own branch.
        moved[to] = n === 0 ? low : (low << n) | (high >>> (32 - n));
        moved[to + 1] = n === 0 ? high : (high << n) | (low >>> (32 - n));
      }
    }
    // chi
    for (let row = 0; row < 50; row += 10) {
      for (let i = 0; i < 10; i++) {
        state[row + i] = moved[row + i] ^ (~moved[row + ((i + 2) % 10)] & moved[row + ((i + 4) % 10)]);
      }
    }
    // iota
    state[0] ^= rcLow;
    state[1] ^= rcHigh;
  }
}

function toBytes(data) {
  if (typeof data === "string") return Buffer.from(data, "utf8");
  if (data instanceof Uint8Array) return data;
  throw new TypeError("data must be a string or a Uint8Array");
}

function checkLength(length) {
  if (!Number.isSafeInteger(length) || length < 0) {
    throw new RangeError("length must be a whole number of bytes, zero or more");
  }
}

class Sha3 {
  constructor(algorithm) {
    if (!Object.hasOwn(ALGORITHMS, algorithm)) throw new Error(`unknown algorithm: ${algorithm}`);
    this.algorithm = algorithm;
    Object.assign(this, ALGORITHMS[algorithm]);
    this.state = new Uint32Array(50);
    this.position = 0;
    this.squeezing = false;
  }

  xorByte(index, value) {
    this.state[index >> 2] ^= value << (8 * (index & 3));
  }

  update(data) {
    if (this.squeezing) throw new Error("cannot update after squeeze");
    for (const byte of toBytes(data)) {
      this.xorByte(this.position++, byte);
      if (this.position === this.rate) {
        permute(this.state);
        this.position = 0;
      }
    }
    return this;
  }

  clone() {
    const copy = new Sha3(this.algorithm);
    copy.state.set(this.state);
    copy.position = this.position;
    copy.squeezing = this.squeezing;
    return copy;
  }

  read(length) {
    if (!this.squeezing) {
      // pad10*1. When only one byte is free, both marks land in the same byte.
      this.xorByte(this.position, this.suffix);
      this.xorByte(this.rate - 1, 0x80);
      permute(this.state);
      this.position = 0;
      this.squeezing = true;
    }
    const out = Buffer.alloc(length);
    for (let i = 0; i < length; i++) {
      if (this.position === this.rate) {
        permute(this.state);
        this.position = 0;
      }
      out[i] = this.state[this.position >> 2] >>> (8 * (this.position & 3));
      this.position++;
    }
    return out;
  }

  // The next `length` bytes of a SHAKE stream.
  squeeze(length) {
    if (this.size !== null) throw new Error(`${this.algorithm} has a fixed length; use digest()`);
    checkLength(length);
    return this.read(length);
  }

  // The digest of everything so far. The object is not changed.
  digest(length) {
    if (this.squeezing) throw new Error("cannot digest after squeeze");
    if (this.size === null) {
      if (length === undefined) throw new RangeError(`${this.algorithm} needs an output length`);
      checkLength(length);
    } else if (length !== undefined && length !== this.size) {
      throw new RangeError(`${this.algorithm} always produces ${this.size} bytes`);
    }
    return this.clone().read(this.size ?? length);
  }
}

function hash(algorithm, data, length) {
  return new Sha3(algorithm).update(data).digest(length);
}

function main(argv) {
  const usage = `usage: sha3.js {${Object.keys(ALGORITHMS).join("|")}} [FILE] [--length BYTES]\n`;
  const words = [];
  let length;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--length") {
      const text = argv[++i];
      if (text === undefined || !/^[0-9]{1,7}$/.test(text)) {
        process.stderr.write("sha3.js: --length needs a number of bytes below 10000000\n");
        return 2;
      }
      length = Number(text);
    } else {
      words.push(argv[i]);
    }
  }
  const [algorithm, file = "-", ...extra] = words;
  if (algorithm === undefined || extra.length > 0) {
    process.stderr.write(usage);
    return 2;
  }
  try {
    const hasher = new Sha3(algorithm);
    if (hasher.size === null) length ??= algorithm === "shake128" ? 32 : 64;
    hasher.update(fs.readFileSync(file === "-" ? 0 : file));
    process.stdout.write(`${hasher.digest(length).toString("hex")}  ${file}\n`);
    return 0;
  } catch (error) {
    process.stderr.write(`sha3.js: ${error.message}\n`);
    return 2;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { Sha3, hash, ALGORITHMS };
