#!/usr/bin/env node
"use strict";
// MD5, SHA-1, SHA-384 and SHA-512 written from the specs, plus HMAC and PBKDF2.
// The round constants are not pasted in: MD5's come from sin(), and SHA-2's from
// the fractional parts of square and cube roots of primes, computed exactly with
// BigInt. Streaming (`createHash().update().digest()`) and one-shot helpers.
// MD5 and SHA-1 are broken for security use; they are here to learn from and to
// check old checksums. No dependencies.

const fs = require("node:fs");

// ---------- constants ----------

const MD5_K = Uint32Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);
const MD5_S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];

function primes(n) {
  const out = [];
  for (let c = 2; out.length < n; c++) if (out.every((p) => c % p)) out.push(c);
  return out;
}

// floor(n ** (1/k)) for BigInt n by Newton's method.
function iroot(n, k) {
  if (n < 2n) return n;
  const K = BigInt(k);
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / k) + 1);
  for (;;) {
    const y = ((K - 1n) * x + n / x ** (K - 1n)) / K;
    if (y >= x) return x;
    x = y;
  }
}

const M64 = (1n << 64n) - 1n;
const P80 = primes(80);
// First 64 bits of the fractional part of the root of p.
const fracRoot = (p, k) => iroot(BigInt(p) << BigInt(64 * k), k) & M64;
const SHA512_K = P80.map((p) => fracRoot(p, 3));
const SHA512_IV = P80.slice(0, 8).map((p) => fracRoot(p, 2));
const SHA384_IV = P80.slice(8, 16).map((p) => fracRoot(p, 2));

// ---------- compression functions ----------

const rol = (x, n) => ((x << n) | (x >>> (32 - n))) >>> 0;

function md5Block(s, b, o) {
  const m = new Uint32Array(16);
  for (let i = 0; i < 16; i++) m[i] = (b[o + 4 * i] | (b[o + 4 * i + 1] << 8) | (b[o + 4 * i + 2] << 16) | (b[o + 4 * i + 3] << 24)) >>> 0;
  let [a, bb, c, d] = s;
  for (let i = 0; i < 64; i++) {
    let f, g;
    if (i < 16) { f = (bb & c) | (~bb & d); g = i; }
    else if (i < 32) { f = (d & bb) | (~d & c); g = (5 * i + 1) % 16; }
    else if (i < 48) { f = bb ^ c ^ d; g = (3 * i + 5) % 16; }
    else { f = c ^ (bb | ~d); g = (7 * i) % 16; }
    f = (f + a + MD5_K[i] + m[g]) >>> 0;
    a = d; d = c; c = bb;
    bb = (bb + rol(f, MD5_S[(i >> 4) * 4 + (i % 4)])) >>> 0;
  }
  s[0] = (s[0] + a) >>> 0; s[1] = (s[1] + bb) >>> 0; s[2] = (s[2] + c) >>> 0; s[3] = (s[3] + d) >>> 0;
}

function sha1Block(s, b, o) {
  const w = new Uint32Array(80);
  for (let i = 0; i < 16; i++) w[i] = ((b[o + 4 * i] << 24) | (b[o + 4 * i + 1] << 16) | (b[o + 4 * i + 2] << 8) | b[o + 4 * i + 3]) >>> 0;
  for (let i = 16; i < 80; i++) w[i] = rol(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
  let [a, bb, c, d, e] = s;
  for (let i = 0; i < 80; i++) {
    let f, k;
    if (i < 20) { f = (bb & c) | (~bb & d); k = 0x5a827999; }
    else if (i < 40) { f = bb ^ c ^ d; k = 0x6ed9eba1; }
    else if (i < 60) { f = (bb & c) | (bb & d) | (c & d); k = 0x8f1bbcdc; }
    else { f = bb ^ c ^ d; k = 0xca62c1d6; }
    const t = (rol(a, 5) + (f >>> 0) + e + k + w[i]) >>> 0;
    e = d; d = c; c = rol(bb, 30); bb = a; a = t;
  }
  s[0] = (s[0] + a) >>> 0; s[1] = (s[1] + bb) >>> 0; s[2] = (s[2] + c) >>> 0; s[3] = (s[3] + d) >>> 0; s[4] = (s[4] + e) >>> 0;
}

const u64 = (x) => BigInt.asUintN(64, x);
const ror64 = (x, n) => u64((x >> BigInt(n)) | (x << BigInt(64 - n)));

function sha512Block(s, b, o) {
  const w = new Array(80);
  for (let i = 0; i < 16; i++) {
    let v = 0n;
    for (let j = 0; j < 8; j++) v = (v << 8n) | BigInt(b[o + 8 * i + j]);
    w[i] = v;
  }
  for (let i = 16; i < 80; i++) {
    const s0 = ror64(w[i - 15], 1) ^ ror64(w[i - 15], 8) ^ (w[i - 15] >> 7n);
    const s1 = ror64(w[i - 2], 19) ^ ror64(w[i - 2], 61) ^ (w[i - 2] >> 6n);
    w[i] = u64(w[i - 16] + s0 + w[i - 7] + s1);
  }
  let [a, bb, c, d, e, f, g, h] = s;
  for (let i = 0; i < 80; i++) {
    const S1 = ror64(e, 14) ^ ror64(e, 18) ^ ror64(e, 41);
    const ch = (e & f) ^ (~e & M64 & g);
    const t1 = u64(h + S1 + ch + SHA512_K[i] + w[i]);
    const S0 = ror64(a, 28) ^ ror64(a, 34) ^ ror64(a, 39);
    const maj = (a & bb) ^ (a & c) ^ (bb & c);
    const t2 = u64(S0 + maj);
    h = g; g = f; f = e; e = u64(d + t1); d = c; c = bb; bb = a; a = u64(t1 + t2);
  }
  const add = [a, bb, c, d, e, f, g, h];
  for (let i = 0; i < 8; i++) s[i] = u64(s[i] + add[i]);
}

// ---------- algorithms ----------

const ALGORITHMS = {
  md5: { block: 64, size: 16, little: true, lenBytes: 8, init: () => Uint32Array.of(0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476), compress: md5Block },
  sha1: { block: 64, size: 20, little: false, lenBytes: 8, init: () => Uint32Array.of(0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0), compress: sha1Block },
  sha512: { block: 128, size: 64, little: false, lenBytes: 16, init: () => SHA512_IV.slice(), compress: sha512Block },
  sha384: { block: 128, size: 48, little: false, lenBytes: 16, init: () => SHA384_IV.slice(), compress: sha512Block },
};

function toBytes(data) {
  if (typeof data === "string") return Buffer.from(data, "utf8");
  if (data instanceof Uint8Array) return data;
  throw new TypeError("data must be a string or Uint8Array");
}

function resolve(name) {
  const key = String(name).toLowerCase().replace("-", "");
  const alg = ALGORITHMS[key];
  if (!alg) throw new RangeError(`unknown algorithm: ${name} (have ${Object.keys(ALGORITHMS).join(", ")})`);
  return alg;
}

class Hash {
  constructor(name) {
    this.alg = resolve(name);
    this.state = this.alg.init();
    this.buf = new Uint8Array(this.alg.block);
    this.fill = 0;
    this.length = 0n; // bytes seen
    this.done = false;
  }

  update(data) {
    if (this.done) throw new Error("digest() was already called");
    const b = toBytes(data);
    const { block, compress } = this.alg;
    this.length += BigInt(b.length);
    let i = 0;
    if (this.fill) {
      const take = Math.min(block - this.fill, b.length);
      this.buf.set(b.subarray(0, take), this.fill);
      this.fill += take;
      i = take;
      if (this.fill === block) { compress(this.state, this.buf, 0); this.fill = 0; }
    }
    for (; i + block <= b.length; i += block) compress(this.state, b, i);
    if (i < b.length) { this.buf.set(b.subarray(i), 0); this.fill = b.length - i; }
    return this;
  }

  digest(encoding) {
    if (this.done) throw new Error("digest() was already called");
    this.done = true;
    const { block, lenBytes, little, size } = this.alg;
    const bits = this.length * 8n;
    const padLen = ((block - ((this.fill + 1 + lenBytes) % block)) % block) + 1 + lenBytes;
    const pad = new Uint8Array(padLen);
    pad[0] = 0x80;
    for (let i = 0; i < lenBytes; i++) {
      const byte = Number((bits >> BigInt(8 * i)) & 0xffn);
      pad[little ? padLen - lenBytes + i : padLen - 1 - i] = byte;
    }
    this.done = false;
    const saved = this.length;
    this.update(pad);
    this.length = saved;
    this.done = true;
    const out = Buffer.alloc(size);
    const words = this.state;
    const wordBytes = words instanceof Uint32Array ? 4 : 8;
    for (let i = 0; i * wordBytes < size; i++) {
      let v = BigInt(words[i]);
      for (let j = 0; j < wordBytes && i * wordBytes + j < size; j++) {
        const shift = little ? 8 * j : 8 * (wordBytes - 1 - j);
        out[i * wordBytes + j] = Number((v >> BigInt(shift)) & 0xffn);
      }
    }
    return encoding ? out.toString(encoding) : out;
  }
}

const createHash = (name) => new Hash(name);
const hash = (name, data) => createHash(name).update(data).digest();

function hmac(name, key, data) {
  const { block } = resolve(name);
  let k = Buffer.from(toBytes(key));
  if (k.length > block) k = hash(name, k);
  const ipad = Buffer.alloc(block, 0x36);
  const opad = Buffer.alloc(block, 0x5c);
  for (let i = 0; i < k.length; i++) { ipad[i] ^= k[i]; opad[i] ^= k[i]; }
  const inner = createHash(name).update(ipad).update(data).digest();
  return createHash(name).update(opad).update(inner).digest();
}

function pbkdf2(name, password, salt, iterations, keyLength) {
  if (!Number.isInteger(iterations) || iterations < 1) throw new RangeError("iterations must be a positive integer");
  if (!Number.isInteger(keyLength) || keyLength < 1) throw new RangeError("keyLength must be a positive integer");
  const { size } = resolve(name);
  const saltBytes = Buffer.from(toBytes(salt));
  const out = Buffer.alloc(keyLength);
  for (let block = 1, pos = 0; pos < keyLength; block++, pos += size) {
    const idx = Buffer.alloc(4);
    idx.writeUInt32BE(block);
    let u = hmac(name, password, Buffer.concat([saltBytes, idx]));
    const t = Buffer.from(u);
    for (let i = 1; i < iterations; i++) {
      u = hmac(name, password, u);
      for (let j = 0; j < t.length; j++) t[j] ^= u[j];
    }
    t.copy(out, pos, 0, Math.min(size, keyLength - pos));
  }
  return out;
}

// ---------- CLI ----------

function main(argv) {
  let alg = "sha512";
  let key = null;
  const files = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-a" || a === "--algorithm") alg = argv[++i];
    else if (a === "--hmac") key = argv[++i];
    else if (a === "-h" || a === "--help") {
      console.log("usage: hashfn.js [-a md5|sha1|sha384|sha512] [--hmac KEY] FILE...   ('-' reads stdin)");
      return 0;
    } else files.push(a);
  }
  if (alg === undefined || key === undefined || !files.length) {
    console.error("hashfn: need at least one FILE (and a value after -a / --hmac)");
    return 2;
  }
  try { resolve(alg); } catch (err) { console.error(`hashfn: ${err.message}`); return 2; }
  let status = 0;
  for (const f of files) {
    let data;
    try { data = fs.readFileSync(f === "-" ? 0 : f); } catch (err) {
      console.error(`hashfn: ${f}: ${err.code || err.message}`);
      status = 1;
      continue;
    }
    const digest = key === null ? hash(alg, data) : hmac(alg, key, data);
    console.log(`${digest.toString("hex")}  ${f}`);
  }
  return status;
}

module.exports = { createHash, hash, hmac, pbkdf2, Hash, ALGORITHMS };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
