#!/usr/bin/env node
// A bzip2 decompressor: Huffman, move-to-front, the inverse Burrows-Wheeler
// transform and the two run-length stages, with both CRC checks.
//
//   bunzip2.js [FILE]        decompresses FILE (or standard input) to standard output
//
// Several streams in a row are decoded as one. The obsolete "randomised" blocks
// are refused. Anything else that is not valid is a BzipError, including data
// left over after the last stream.
"use strict";

const fs = require("node:fs");

class BzipError extends Error {
  constructor(message) {
    super(message);
    this.name = "BzipError";
  }
}

const BLOCK_MAGIC = [0x31, 0x41, 0x59, 0x26, 0x53, 0x59]; // pi
const END_MAGIC = [0x17, 0x72, 0x45, 0x38, 0x50, 0x90]; // sqrt(pi)
const MAX_CODE_LENGTH = 20;
const GROUP_SIZE = 50;

// The CRC is the MSB-first CRC-32 with the same polynomial as Ethernet.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i << 24;
    for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crcUpdate(crc, bytes, length) {
  for (let i = 0; i < length; i++) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ bytes[i]) & 0xff]) >>> 0;
  return crc;
}

class BitReader {
  constructor(bytes) {
    this.bytes = bytes;
    this.position = 0; // in bits
  }

  bits(n) {
    let value = 0;
    for (let i = 0; i < n; i++) value = value * 2 + this.bit();
    return value;
  }

  bit() {
    const byte = this.position >> 3;
    if (byte >= this.bytes.length) throw new BzipError("unexpected end of data");
    const bit = (this.bytes[byte] >> (7 - (this.position & 7))) & 1;
    this.position++;
    return bit;
  }

  align() {
    this.position = (this.position + 7) & ~7;
  }

  atEnd() {
    return this.position >= this.bytes.length * 8;
  }
}

// Canonical Huffman decoding table for one coding group.
function buildTable(lengths) {
  let min = MAX_CODE_LENGTH;
  let max = 0;
  for (const length of lengths) {
    min = Math.min(min, length);
    max = Math.max(max, length);
  }
  const perm = [];
  for (let length = min; length <= max; length++) {
    for (let symbol = 0; symbol < lengths.length; symbol++) if (lengths[symbol] === length) perm.push(symbol);
  }
  const limit = new Array(MAX_CODE_LENGTH + 2).fill(-1);
  const base = new Array(MAX_CODE_LENGTH + 2).fill(0);
  let code = 0;
  let index = 0;
  for (let length = min; length <= max; length++) {
    const count = lengths.filter((l) => l === length).length;
    base[length] = index - code; // code + base = position in perm
    code += count;
    index += count;
    limit[length] = code - 1;
    code *= 2;
  }
  return { min, max, limit, base, perm };
}

function readSymbol(reader, table) {
  let length = table.min;
  let code = reader.bits(length);
  while (code > table.limit[length]) {
    if (++length > table.max) throw new BzipError("invalid Huffman code");
    code = code * 2 + reader.bit();
  }
  return table.perm[code + table.base[length]];
}

// Returns the block's bytes before the final run-length stage, and where the
// original text starts in the sorted rotations.
function readBlock(reader, maxSize) {
  if (reader.bit() !== 0) throw new BzipError("randomised blocks are not supported");
  const origPtr = reader.bits(24);

  const used = [];
  const rangeMap = reader.bits(16);
  for (let i = 0; i < 16; i++) {
    if (rangeMap & (0x8000 >> i)) {
      const map = reader.bits(16);
      for (let j = 0; j < 16; j++) if (map & (0x8000 >> j)) used.push(i * 16 + j);
    }
  }
  if (used.length === 0) throw new BzipError("block uses no symbols");
  const alphabetSize = used.length + 2;

  const groups = reader.bits(3);
  if (groups < 2 || groups > 6) throw new BzipError("bad number of Huffman tables");
  const selectorCount = reader.bits(15);
  if (selectorCount < 1) throw new BzipError("no selectors");
  const order = Array.from({ length: groups }, (_, i) => i);
  const selectors = [];
  for (let i = 0; i < selectorCount; i++) {
    let j = 0;
    while (reader.bit()) if (++j >= groups) throw new BzipError("bad selector");
    const [value] = order.splice(j, 1);
    order.unshift(value);
    selectors.push(value);
  }

  const tables = [];
  for (let g = 0; g < groups; g++) {
    const lengths = [];
    let length = reader.bits(5);
    for (let s = 0; s < alphabetSize; s++) {
      for (;;) {
        if (length < 1 || length > MAX_CODE_LENGTH) throw new BzipError("bad code length");
        if (!reader.bit()) break;
        length += reader.bit() ? -1 : 1;
      }
      lengths.push(length);
    }
    tables.push(buildTable(lengths));
  }

  // Huffman symbols to bytes: 0 and 1 are the digits of a run of the front
  // symbol, anything else is a move-to-front index plus one.
  const endOfBlock = alphabetSize - 1;
  const front = used.slice();
  const block = new Uint8Array(maxSize);
  let size = 0;
  let run = 0;
  let runWeight = 1;
  let selectorIndex = 0;
  let left = 0;
  let table = null;
  for (;;) {
    if (left === 0) {
      if (selectorIndex >= selectorCount) throw new BzipError("ran out of selectors");
      table = tables[selectors[selectorIndex++]];
      left = GROUP_SIZE;
    }
    left--;
    const symbol = readSymbol(reader, table);
    if (symbol <= 1) {
      run += runWeight << symbol;
      runWeight *= 2;
      if (run > maxSize) throw new BzipError("block is too long");
      continue;
    }
    if (run > 0) {
      if (size + run > maxSize) throw new BzipError("block is too long");
      block.fill(front[0], size, size + run);
      size += run;
      run = 0;
      runWeight = 1;
    }
    if (symbol === endOfBlock) break;
    if (size >= maxSize) throw new BzipError("block is too long");
    const [value] = front.splice(symbol - 1, 1);
    front.unshift(value);
    block[size++] = value;
  }
  if (origPtr >= size) throw new BzipError("bad starting position");
  return { block: block.subarray(0, size), origPtr };
}

// Undo the Burrows-Wheeler transform, then the first run-length stage (four equal
// bytes are followed by a count of further repeats).
function unsort(block, origPtr) {
  const size = block.length;
  const start = new Int32Array(256);
  for (let i = 0; i < size; i++) start[block[i]]++;
  let sum = 0;
  for (let b = 0; b < 256; b++) {
    const count = start[b];
    start[b] = sum;
    sum += count;
  }
  const next = new Int32Array(size);
  for (let i = 0; i < size; i++) next[start[block[i]]++] = i;

  const out = [];
  let chunk = new Uint8Array(65536);
  let used = 0;
  const push = (byte) => {
    if (used === chunk.length) {
      out.push(chunk);
      chunk = new Uint8Array(65536);
      used = 0;
    }
    chunk[used++] = byte;
  };
  let position = next[origPtr];
  let previous = -1;
  let same = 0;
  for (let i = 0; i < size; i++) {
    const byte = block[position];
    position = next[position];
    if (same === 4) {
      for (let k = 0; k < byte; k++) push(previous);
      same = 0;
      previous = -1;
      continue;
    }
    same = byte === previous ? same + 1 : 1;
    previous = byte;
    push(byte);
  }
  out.push(chunk.subarray(0, used));
  return Buffer.concat(out);
}

function* streamBlocks(reader) {
  if (reader.bits(8) !== 0x42 || reader.bits(8) !== 0x5a || reader.bits(8) !== 0x68) {
    throw new BzipError("not a bzip2 stream");
  }
  const level = reader.bits(8) - 0x30;
  if (level < 1 || level > 9) throw new BzipError("bad block size");
  let combined = 0;
  for (;;) {
    const magic = [];
    for (let i = 0; i < 6; i++) magic.push(reader.bits(8));
    const isBlock = magic.every((b, i) => b === BLOCK_MAGIC[i]);
    const isEnd = magic.every((b, i) => b === END_MAGIC[i]);
    if (!isBlock && !isEnd) throw new BzipError("bad block header");
    const stored = reader.bits(32);
    if (isEnd) {
      if (stored !== combined) throw new BzipError("stream CRC mismatch");
      reader.align();
      return;
    }
    const { block, origPtr } = readBlock(reader, level * 100000);
    const data = unsort(block, origPtr);
    const crc = (crcUpdate(0xffffffff, data, data.length) ^ 0xffffffff) >>> 0;
    if (crc !== stored) throw new BzipError("block CRC mismatch");
    combined = (((combined << 1) | (combined >>> 31)) ^ crc) >>> 0;
    yield data;
  }
}

function decompress(input) {
  const bytes = input instanceof Uint8Array ? input : null;
  if (bytes === null) throw new TypeError("input must be a Uint8Array");
  const reader = new BitReader(bytes);
  const parts = [];
  do {
    for (const data of streamBlocks(reader)) parts.push(data);
  } while (!reader.atEnd());
  return Buffer.concat(parts);
}

function main(argv) {
  if (argv.length > 1 || argv[0] === "--help") {
    process.stderr.write("usage: bunzip2.js [FILE]\n");
    return 2;
  }
  let data;
  try {
    data = fs.readFileSync(argv[0] === undefined || argv[0] === "-" ? 0 : argv[0]);
  } catch (error) {
    process.stderr.write(`bunzip2.js: ${error.message}\n`);
    return 2;
  }
  try {
    process.stdout.write(decompress(data));
  } catch (error) {
    if (!(error instanceof BzipError)) throw error;
    process.stderr.write(`bunzip2.js: ${error.message}\n`);
    return 1;
  }
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { decompress, BzipError };
