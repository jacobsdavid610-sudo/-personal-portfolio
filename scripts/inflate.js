#!/usr/bin/env node
"use strict";
/**
 * A DEFLATE decoder (RFC 1951) with zlib (RFC 1950) and gzip (RFC 1952) wrappers.
 *
 *   inflate(buf)        raw DEFLATE stream  -> Buffer
 *   unzlib(buf)         zlib stream         -> Buffer (checks the Adler-32)
 *   gunzip(buf)         gzip file           -> Buffer (checks CRC-32 and size; handles
 *                                              several members back to back)
 *
 * Stored, fixed-Huffman and dynamic-Huffman blocks are all supported. Corrupt or
 * truncated input throws `InflateError`; `maxOutput` (default 256 MiB) stops a
 * small "zip bomb" from allocating the world. No dependencies.
 */

class InflateError extends Error {
  constructor(message) {
    super(message);
    this.name = "InflateError";
  }
}

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** Canonical Huffman decoding table from code lengths. */
function buildTable(lengths) {
  const MAX = 15;
  const count = new Array(MAX + 1).fill(0);
  for (const l of lengths) count[l]++;
  count[0] = 0;
  let left = 1;
  for (let len = 1; len <= MAX; len++) {
    left = left * 2 - count[len];
    if (left < 0) throw new InflateError("over-subscribed Huffman code");
  }
  const offs = new Array(MAX + 2).fill(0);
  for (let len = 1; len <= MAX; len++) offs[len + 1] = offs[len] + count[len];
  const symbols = new Array(offs[MAX + 1]);
  for (let sym = 0; sym < lengths.length; sym++) if (lengths[sym]) symbols[offs[lengths[sym]]++] = sym;
  // `left > 0` means incomplete; allowed only for a single code (checked by the caller).
  return { count, symbols, incomplete: left > 0, used: symbols.length };
}

let fixedTables = null;
function getFixed() {
  if (!fixedTables) {
    const lit = new Array(288);
    for (let i = 0; i < 288; i++) lit[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8;
    fixedTables = [buildTable(lit), buildTable(new Array(30).fill(5))];
  }
  return fixedTables;
}

class Output {
  constructor(max) {
    this.buf = Buffer.allocUnsafe(1024);
    this.len = 0;
    this.max = max;
  }
  reserve(extra) {
    const need = this.len + extra;
    if (need > this.max) throw new InflateError(`output larger than ${this.max} bytes`);
    if (need > this.buf.length) {
      const bigger = Buffer.allocUnsafe(Math.min(Math.max(need, this.buf.length * 2), this.max));
      this.buf.copy(bigger, 0, 0, this.len);
      this.buf = bigger;
    }
  }
  byte(b) {
    this.reserve(1);
    this.buf[this.len++] = b;
  }
  copyFrom(src, start, n) {
    this.reserve(n);
    src.copy(this.buf, this.len, start, start + n);
    this.len += n;
  }
  backref(dist, n) {
    if (dist > this.len) throw new InflateError("distance reaches before the start of the output");
    this.reserve(n);
    const b = this.buf;
    let from = this.len - dist;
    for (let i = 0; i < n; i++) b[this.len++] = b[from++];
  }
  result() {
    return Buffer.from(this.buf.subarray(0, this.len));
  }
}

class Reader {
  constructor(buf, pos = 0) {
    this.buf = buf;
    this.pos = pos;
    this.bitBuf = 0;
    this.bitCnt = 0;
  }
  bits(n) {
    let v = this.bitBuf;
    let have = this.bitCnt;
    while (have < n) {
      if (this.pos >= this.buf.length) throw new InflateError("unexpected end of data");
      v |= this.buf[this.pos++] << have;
      have += 8;
    }
    this.bitBuf = n === 32 ? 0 : v >>> n;
    this.bitCnt = have - n;
    return n === 0 ? 0 : v & ((1 << n) - 1);
  }
  alignToByte() {
    this.bitBuf = 0;
    this.bitCnt = 0;
  }
  decode(table) {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len <= 15; len++) {
      code |= this.bits(1);
      const c = table.count[len];
      if (code - c < first) return table.symbols[index + (code - first)];
      index += c;
      first += c;
      first <<= 1;
      code <<= 1;
    }
    throw new InflateError("invalid Huffman code");
  }
}

function readDynamicTables(r) {
  const hlit = r.bits(5) + 257;
  const hdist = r.bits(5) + 1;
  const hclen = r.bits(4) + 4;
  if (hlit > 286 || hdist > 30) throw new InflateError("too many length or distance codes");
  const cl = new Array(19).fill(0);
  for (let i = 0; i < hclen; i++) cl[CL_ORDER[i]] = r.bits(3);
  const clTable = buildTable(cl);
  if (clTable.incomplete && clTable.used > 1) throw new InflateError("incomplete code-length code");
  const lengths = [];
  while (lengths.length < hlit + hdist) {
    const sym = r.decode(clTable);
    if (sym < 16) {
      lengths.push(sym);
    } else {
      let repeat, value = 0;
      if (sym === 16) {
        if (lengths.length === 0) throw new InflateError("repeat with no previous length");
        value = lengths[lengths.length - 1];
        repeat = 3 + r.bits(2);
      } else if (sym === 17) repeat = 3 + r.bits(3);
      else repeat = 11 + r.bits(7);
      if (lengths.length + repeat > hlit + hdist) throw new InflateError("code lengths overflow");
      for (let i = 0; i < repeat; i++) lengths.push(value);
    }
  }
  if (lengths[256] === 0) throw new InflateError("no end-of-block code");
  const lit = buildTable(lengths.slice(0, hlit));
  const dist = buildTable(lengths.slice(hlit));
  if (lit.incomplete && lit.used !== 1) throw new InflateError("incomplete literal/length code");
  if (dist.incomplete && dist.used > 1) throw new InflateError("incomplete distance code");
  return [lit, dist];
}

function inflateBlock(r, out, lit, dist) {
  for (;;) {
    const sym = r.decode(lit);
    if (sym < 256) {
      out.byte(sym);
    } else if (sym === 256) {
      return;
    } else {
      const li = sym - 257;
      if (li >= 29) throw new InflateError("invalid length symbol");
      const len = LEN_BASE[li] + r.bits(LEN_EXTRA[li]);
      if (dist.used === 0) throw new InflateError("distance code used but none defined");
      const di = r.decode(dist);
      if (di >= 30) throw new InflateError("invalid distance symbol");
      out.backref(DIST_BASE[di] + r.bits(DIST_EXTRA[di]), len);
    }
  }
}

/** Decode one DEFLATE stream starting at `start`; returns { data, end } with `end` the next byte offset. */
function inflateAt(buf, start, maxOutput) {
  const r = new Reader(buf, start);
  const out = new Output(maxOutput);
  for (;;) {
    const final = r.bits(1);
    const type = r.bits(2);
    if (type === 0) {
      r.alignToByte();
      if (r.pos + 4 > buf.length) throw new InflateError("unexpected end of data");
      const len = buf.readUInt16LE(r.pos);
      const nlen = buf.readUInt16LE(r.pos + 2);
      if ((len ^ 0xffff) !== nlen) throw new InflateError("stored block length check failed");
      r.pos += 4;
      if (r.pos + len > buf.length) throw new InflateError("unexpected end of data");
      out.copyFrom(buf, r.pos, len);
      r.pos += len;
    } else if (type === 1) {
      const [lit, dist] = getFixed();
      inflateBlock(r, out, lit, dist);
    } else if (type === 2) {
      const [lit, dist] = readDynamicTables(r);
      inflateBlock(r, out, lit, dist);
    } else {
      throw new InflateError("invalid block type");
    }
    if (final) break;
  }
  // Whole bytes still buffered in the bit reader were never consumed.
  return { data: out.result(), end: r.pos - (r.bitCnt >> 3) };
}

const OPTIONS_MAX = 256 * 1024 * 1024;

function toBuffer(x) {
  if (Buffer.isBuffer(x)) return x;
  if (x instanceof Uint8Array) return Buffer.from(x.buffer, x.byteOffset, x.byteLength);
  throw new TypeError("expected a Buffer or Uint8Array");
}

function inflate(input, { maxOutput = OPTIONS_MAX } = {}) {
  return inflateAt(toBuffer(input), 0, maxOutput).data;
}

function adler32(buf) {
  let a = 1;
  let b = 0;
  for (let i = 0; i < buf.length; i++) {
    a = (a + buf[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

let crcTable = null;
function crc32(buf) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function unzlib(input, { maxOutput = OPTIONS_MAX } = {}) {
  const buf = toBuffer(input);
  if (buf.length < 6) throw new InflateError("zlib stream too short");
  const cmf = buf[0];
  const flg = buf[1];
  if ((cmf & 15) !== 8) throw new InflateError("not a deflate zlib stream");
  if ((cmf >> 4) > 7) throw new InflateError("window size too large");
  if (((cmf << 8) | flg) % 31 !== 0) throw new InflateError("zlib header check failed");
  if (flg & 0x20) throw new InflateError("preset dictionaries are not supported");
  const { data, end } = inflateAt(buf, 2, maxOutput);
  if (end + 4 > buf.length) throw new InflateError("missing Adler-32 checksum");
  if (buf.readUInt32BE(end) !== adler32(data)) throw new InflateError("Adler-32 mismatch");
  if (end + 4 !== buf.length) throw new InflateError("trailing data after the zlib stream");
  return data;
}

function gunzip(input, { maxOutput = OPTIONS_MAX } = {}) {
  const buf = toBuffer(input);
  const parts = [];
  let total = 0;
  let pos = 0;
  do {
    if (buf.length - pos < 18) throw new InflateError("gzip member too short");
    if (buf[pos] !== 0x1f || buf[pos + 1] !== 0x8b) throw new InflateError("not a gzip file (bad magic)");
    if (buf[pos + 2] !== 8) throw new InflateError("unknown gzip compression method");
    const flg = buf[pos + 3];
    if (flg & 0xe0) throw new InflateError("reserved gzip flags set");
    let p = pos + 10;
    const need = (n) => {
      if (p + n > buf.length) throw new InflateError("truncated gzip header");
    };
    if (flg & 4) {
      need(2);
      const xlen = buf.readUInt16LE(p);
      p += 2;
      need(xlen);
      p += xlen;
    }
    for (const bit of [8, 16]) {
      if (flg & bit) {
        const z = buf.indexOf(0, p);
        if (z < 0) throw new InflateError("truncated gzip header");
        p = z + 1;
      }
    }
    if (flg & 2) {
      need(2);
      const want = buf.readUInt16LE(p);
      if (want !== (crc32(buf.subarray(pos, p)) & 0xffff)) throw new InflateError("gzip header CRC mismatch");
      p += 2;
    }
    const { data, end } = inflateAt(buf, p, maxOutput - total);
    if (end + 8 > buf.length) throw new InflateError("missing gzip trailer");
    if (buf.readUInt32LE(end) !== crc32(data)) throw new InflateError("CRC-32 mismatch");
    if (buf.readUInt32LE(end + 4) !== (data.length >>> 0)) throw new InflateError("size mismatch");
    total += data.length;
    parts.push(data);
    pos = end + 8;
  } while (pos < buf.length);
  return Buffer.concat(parts);
}

function main(argv) {
  const fs = require("node:fs");
  let mode = "auto";
  const files = [];
  for (const a of argv) {
    if (a === "--raw" || a === "--zlib" || a === "--gzip") mode = a.slice(2);
    else if (a === "-h" || a === "--help") {
      console.log("usage: inflate.js [--raw|--zlib|--gzip] [FILE]\nDecompresses FILE (or stdin) to stdout. The format is detected unless given.\nExit 0 ok, 1 corrupt data, 2 usage or unreadable file.");
      return 0;
    } else if (a.startsWith("-") && a !== "-") {
      console.error(`inflate: unknown option ${a}`);
      return 2;
    } else files.push(a);
  }
  if (files.length > 1) {
    console.error("inflate: at most one file");
    return 2;
  }
  let data;
  try {
    data = files.length === 0 || files[0] === "-" ? fs.readFileSync(0) : fs.readFileSync(files[0]);
  } catch (err) {
    console.error(`inflate: ${err.code === "ENOENT" ? "no such file" : err.message}`);
    return 2;
  }
  if (mode === "auto") {
    if (data[0] === 0x1f && data[1] === 0x8b) mode = "gzip";
    else if (data.length >= 2 && (data[0] & 15) === 8 && ((data[0] << 8) | data[1]) % 31 === 0) mode = "zlib";
    else mode = "raw";
  }
  try {
    const out = mode === "gzip" ? gunzip(data) : mode === "zlib" ? unzlib(data) : inflate(data);
    for (let off = 0; off < out.length; ) {
      try {
        off += fs.writeSync(1, out, off);
      } catch (err) {
        if (err.code !== "EAGAIN") throw err; // a full pipe: try again
      }
    }
    return 0;
  } catch (err) {
    if (!(err instanceof InflateError)) throw err;
    console.error(`inflate: ${err.message}`);
    return 1;
  }
}

module.exports = { inflate, unzlib, gunzip, adler32, crc32, InflateError };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
