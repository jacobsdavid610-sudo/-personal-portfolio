#!/usr/bin/env node
// DEFLATE compressor (RFC 1951) with zlib (RFC 1950) and gzip (RFC 1952) wrappers.
"use strict";

const { crc32, adler32 } = require("./inflate.js");

const MIN_MATCH = 3;
const MAX_MATCH = 258;
const WINDOW = 32768;
const BLOCK_TOKENS = 16384;

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

const LEVELS = { 0: 0, 1: 4, 2: 8, 3: 16, 4: 32, 5: 64, 6: 128, 7: 256, 8: 1024, 9: 4096 };

function lastAtMost(table, value) {
  let i = table.length - 1;
  while (table[i] > value) i--;
  return i;
}

const LEN_SYMBOL = new Uint8Array(MAX_MATCH + 1);
for (let len = MIN_MATCH; len <= MAX_MATCH; len++) LEN_SYMBOL[len] = lastAtMost(LEN_BASE, len);

class BitWriter {
  constructor() {
    this.bytes = [];
    this.acc = 0;
    this.count = 0;
  }

  // Least significant bit first; n is at most 16.
  bits(value, n) {
    this.acc |= value << this.count;
    this.count += n;
    while (this.count >= 8) {
      this.bytes.push(this.acc & 0xff);
      this.acc >>>= 8;
      this.count -= 8;
    }
  }

  align() {
    if (this.count > 0) this.bits(0, 8 - this.count);
  }
}

// Optimal code lengths with no code longer than `limit` (package-merge).
function codeLengths(freqs, limit) {
  const lengths = new Array(freqs.length).fill(0);
  const leaves = [];
  freqs.forEach((f, s) => {
    if (f > 0) leaves.push({ weight: f, symbols: [s] });
  });
  if (leaves.length === 0) return lengths;
  if (leaves.length === 1) {
    lengths[leaves[0].symbols[0]] = 1;
    return lengths;
  }
  if (leaves.length > 2 ** limit) throw new RangeError("too many symbols for the length limit");
  leaves.sort((a, b) => a.weight - b.weight);
  let row = leaves;
  for (let depth = 1; depth < limit; depth++) {
    const packages = [];
    for (let i = 0; i + 1 < row.length; i += 2) {
      packages.push({ weight: row[i].weight + row[i + 1].weight, symbols: row[i].symbols.concat(row[i + 1].symbols) });
    }
    row = leaves.concat(packages).sort((a, b) => a.weight - b.weight);
  }
  for (const item of row.slice(0, 2 * leaves.length - 2)) {
    for (const s of item.symbols) lengths[s]++;
  }
  return lengths;
}

// Canonical codes, bit-reversed so they can be written LSB first.
function codesFor(lengths) {
  const count = new Array(16).fill(0);
  for (const len of lengths) if (len) count[len]++;
  const next = new Array(16).fill(0);
  for (let len = 1, code = 0; len < 16; len++) {
    code = (code + count[len - 1]) << 1;
    next[len] = code;
  }
  return lengths.map((len) => {
    if (!len) return 0;
    let code = next[len]++;
    let reversed = 0;
    for (let i = 0; i < len; i++) {
      reversed = (reversed << 1) | (code & 1);
      code >>= 1;
    }
    return reversed;
  });
}

const FIXED_LIT = Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8));
const FIXED_DIST = new Array(30).fill(5);

// Tokens are a literal byte (0-255) or distance * 512 + length.
function tokenize(data, maxChain) {
  const tokens = [];
  const head = new Int32Array(1 << 15).fill(-1);
  const prev = new Int32Array(WINDOW).fill(-1);
  const hash = (i) => ((data[i] << 10) ^ (data[i + 1] << 5) ^ data[i + 2]) & 0x7fff;

  const insert = (i) => {
    if (i + MIN_MATCH > data.length) return;
    const h = hash(i);
    prev[i % WINDOW] = head[h];
    head[h] = i;
  };

  const longest = (i) => {
    let best = 0;
    let distance = 0;
    const max = Math.min(MAX_MATCH, data.length - i);
    if (max < MIN_MATCH) return { best, distance };
    let j = head[hash(i)];
    for (let chain = maxChain; chain > 0 && j >= 0 && i - j <= WINDOW; chain--) {
      let len = 0;
      while (len < max && data[j + len] === data[i + len]) len++;
      if (len > best) {
        best = len;
        distance = i - j;
        if (len === max) break;
      }
      const older = prev[j % WINDOW];
      if (older >= j) break; // slot was reused by a newer position
      j = older;
    }
    return { best, distance };
  };

  let i = 0;
  while (i < data.length) {
    const match = longest(i);
    insert(i);
    // Lazy matching: if the next position matches longer, emit a literal instead.
    if (match.best >= MIN_MATCH && match.best < MAX_MATCH && longest(i + 1).best > match.best) {
      tokens.push(data[i]);
      i++;
      continue;
    }
    if (match.best >= MIN_MATCH) {
      tokens.push(match.distance * 512 + match.best);
      for (let k = i + 1; k < i + match.best; k++) insert(k);
      i += match.best;
    } else {
      tokens.push(data[i]);
      i++;
    }
  }
  return tokens;
}

function frequencies(tokens) {
  const lit = new Array(286).fill(0);
  const dist = new Array(30).fill(0);
  let extra = 0;
  for (const t of tokens) {
    if (t < 256) {
      lit[t]++;
      continue;
    }
    const l = LEN_SYMBOL[t % 512];
    const d = lastAtMost(DIST_BASE, Math.floor(t / 512));
    lit[257 + l]++;
    dist[d]++;
    extra += LEN_EXTRA[l] + DIST_EXTRA[d];
  }
  lit[256] = 1;
  return { lit, dist, extra };
}

// Run-length code the two length tables with symbols 16, 17 and 18.
function runLengths(lengths) {
  const out = [];
  let i = 0;
  while (i < lengths.length) {
    const value = lengths[i];
    let run = 1;
    while (i + run < lengths.length && lengths[i + run] === value) run++;
    i += run;
    if (value === 0) {
      while (run >= 11) {
        const n = Math.min(run, 138);
        out.push([18, n - 11, 7]);
        run -= n;
      }
      if (run >= 3) {
        out.push([17, run - 3, 3]);
        run = 0;
      }
    } else {
      out.push([value, 0, 0]);
      run--;
      while (run >= 3) {
        const n = Math.min(run, 6);
        out.push([16, n - 3, 2]);
        run -= n;
      }
    }
    while (run-- > 0) out.push([value, 0, 0]);
  }
  return out;
}

function dynamicPlan(freq) {
  const lit = codeLengths(freq.lit, 15);
  const dist = codeLengths(freq.dist, 15);
  let nlit = 286;
  while (nlit > 257 && !lit[nlit - 1]) nlit--;
  let ndist = 30;
  while (ndist > 1 && !dist[ndist - 1]) ndist--;
  const packed = runLengths(lit.slice(0, nlit).concat(dist.slice(0, ndist)));
  const clFreq = new Array(19).fill(0);
  for (const [symbol] of packed) clFreq[symbol]++;
  // The code-length code must be complete, so it needs at least two symbols.
  if (clFreq.filter((f) => f > 0).length < 2) clFreq[clFreq[0] ? 18 : 0] = 1;
  const cl = codeLengths(clFreq, 7);
  let ncl = 19;
  while (ncl > 4 && !cl[CODE_ORDER[ncl - 1]]) ncl--;
  let header = 14 + 3 * ncl;
  for (const [symbol, , bits] of packed) header += cl[symbol] + bits;
  return { lit, dist, nlit, ndist, ncl, cl, packed, header };
}

function cost(freq, lit, dist) {
  let bits = freq.extra;
  freq.lit.forEach((f, s) => (bits += f * lit[s]));
  freq.dist.forEach((f, s) => (bits += f * dist[s]));
  return bits;
}

function writeTokens(w, tokens, litLengths, distLengths) {
  const lit = codesFor(litLengths);
  const dist = codesFor(distLengths);
  for (const t of tokens) {
    if (t < 256) {
      w.bits(lit[t], litLengths[t]);
      continue;
    }
    const len = t % 512;
    const distance = Math.floor(t / 512);
    const l = LEN_SYMBOL[len];
    const d = lastAtMost(DIST_BASE, distance);
    w.bits(lit[257 + l], litLengths[257 + l]);
    w.bits(len - LEN_BASE[l], LEN_EXTRA[l]);
    w.bits(dist[d], distLengths[d]);
    w.bits(distance - DIST_BASE[d], DIST_EXTRA[d]);
  }
  w.bits(lit[256], litLengths[256]);
}

function writeStored(w, bytes, final) {
  let at = 0;
  do {
    const n = Math.min(65535, bytes.length - at);
    w.bits(final && at + n === bytes.length ? 1 : 0, 1);
    w.bits(0, 2);
    w.align();
    w.bits(n, 16);
    w.bits(n ^ 0xffff, 16);
    for (let i = at; i < at + n; i++) w.bytes.push(bytes[i]);
    at += n;
  } while (at < bytes.length);
}

// Write one block in whichever of the three encodings is smallest.
function writeBlock(w, tokens, raw, final) {
  const freq = frequencies(tokens);
  const plan = dynamicPlan(freq);
  const fixed = cost(freq, FIXED_LIT, FIXED_DIST);
  const dynamic = plan.header + cost(freq, plan.lit, plan.dist);
  const stored = 8 * raw.length + 40 * Math.max(1, Math.ceil(raw.length / 65535));

  if (stored < Math.min(fixed, dynamic)) {
    writeStored(w, raw, final);
    return;
  }
  w.bits(final ? 1 : 0, 1);
  if (fixed <= dynamic) {
    w.bits(1, 2);
    writeTokens(w, tokens, FIXED_LIT, FIXED_DIST);
    return;
  }
  w.bits(2, 2);
  w.bits(plan.nlit - 257, 5);
  w.bits(plan.ndist - 1, 5);
  w.bits(plan.ncl - 4, 4);
  for (let i = 0; i < plan.ncl; i++) w.bits(plan.cl[CODE_ORDER[i]], 3);
  const clCodes = codesFor(plan.cl);
  for (const [symbol, extra, bits] of plan.packed) {
    w.bits(clCodes[symbol], plan.cl[symbol]);
    w.bits(extra, bits);
  }
  writeTokens(w, tokens, plan.lit, plan.dist);
}

function toBuffer(x) {
  if (!(x instanceof Uint8Array)) throw new TypeError("input must be a Buffer or Uint8Array");
  return Buffer.from(x.buffer, x.byteOffset, x.byteLength);
}

function deflate(input, { level = 6 } = {}) {
  const data = toBuffer(input);
  if (!Number.isInteger(level) || level < 0 || level > 9) throw new RangeError("level must be an integer from 0 to 9");
  const w = new BitWriter();
  if (level === 0) {
    writeStored(w, data, true);
  } else {
    const tokens = tokenize(data, LEVELS[level]);
    let at = 0;
    let from = 0;
    do {
      const block = tokens.slice(from, from + BLOCK_TOKENS);
      from += block.length;
      let size = 0;
      for (const t of block) size += t < 256 ? 1 : t % 512;
      writeBlock(w, block, data.subarray(at, at + size), from >= tokens.length);
      at += size;
    } while (from < tokens.length);
    w.align();
  }
  return Buffer.from(w.bytes);
}

function zlibWrap(input, options) {
  const data = toBuffer(input);
  const trailer = Buffer.alloc(4);
  trailer.writeUInt32BE(adler32(data) >>> 0);
  return Buffer.concat([Buffer.from([0x78, 0x9c]), deflate(data, options), trailer]);
}

function gzip(input, options) {
  const data = toBuffer(input);
  const header = Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 255]);
  const trailer = Buffer.alloc(8);
  trailer.writeUInt32LE(crc32(data) >>> 0, 0);
  trailer.writeUInt32LE(data.length % 2 ** 32, 4);
  return Buffer.concat([header, deflate(data, options), trailer]);
}

const USAGE = "usage: deflate.js [--raw|--zlib|--gzip] [-0..-9] [FILE]";

function main(argv) {
  const fs = require("node:fs");
  let wrap = gzip;
  let level = 6;
  const files = [];
  for (const arg of argv) {
    if (arg === "--raw") wrap = deflate;
    else if (arg === "--zlib") wrap = zlibWrap;
    else if (arg === "--gzip") wrap = gzip;
    else if (/^-[0-9]$/.test(arg)) level = Number(arg[1]);
    else if (arg.startsWith("-") && arg !== "-") {
      console.error(USAGE);
      return 2;
    } else files.push(arg);
  }
  if (files.length > 1) {
    console.error(USAGE);
    return 2;
  }
  let data;
  try {
    data = fs.readFileSync(files.length && files[0] !== "-" ? files[0] : 0);
  } catch (e) {
    console.error(`deflate: ${e.message}`);
    return 2;
  }
  process.stdout.write(wrap(data, { level }));
  return 0;
}

module.exports = { deflate, zlibWrap, gzip, codeLengths };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
