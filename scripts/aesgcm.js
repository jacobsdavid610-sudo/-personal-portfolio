#!/usr/bin/env node
// AES (128, 192, 256), CTR mode and AES-GCM (NIST SP 800-38D).
//
//   aesgcm.js seal KEY_HEX NONCE_HEX [--aad HEX] [FILE]   prints ciphertext+tag in hex
//   aesgcm.js open KEY_HEX NONCE_HEX [--aad HEX] [FILE]   FILE holds that hex; prints the plaintext
//
// FILE defaults to standard input. The S-box is computed from the field inverse
// instead of being typed in. For learning: table lookups and BigInt are not
// constant-time, so do not use this to protect anything real.
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");

class AuthenticationError extends Error {
  constructor() {
    super("message authentication failed");
    this.name = "AuthenticationError";
  }
}

function bytes(value, name, length) {
  if (!(value instanceof Uint8Array)) throw new TypeError(`${name} must be a Uint8Array`);
  if (length !== undefined && value.length !== length) throw new RangeError(`${name} must be ${length} bytes`);
  return value;
}

// ---- GF(2^8) with the AES polynomial x^8 + x^4 + x^3 + x + 1 ----
function xtime(a) {
  return ((a << 1) ^ (a & 0x80 ? 0x11b : 0)) & 0xff;
}

function gmul(a, b) {
  let r = 0;
  while (b) {
    if (b & 1) r ^= a;
    a = xtime(a);
    b >>= 1;
  }
  return r;
}

const SBOX = new Uint8Array(256);
const INV_SBOX = new Uint8Array(256);
(function buildSbox() {
  const inverse = new Uint8Array(256); // inverse[0] stays 0
  for (let a = 1; a < 256; a++) {
    for (let b = 1; b < 256; b++) {
      if (gmul(a, b) === 1) { inverse[a] = b; break; }
    }
  }
  const rot = (v, n) => ((v << n) | (v >> (8 - n))) & 0xff;
  for (let a = 0; a < 256; a++) {
    const x = inverse[a];
    const s = x ^ rot(x, 1) ^ rot(x, 2) ^ rot(x, 3) ^ rot(x, 4) ^ 0x63;
    SBOX[a] = s;
    INV_SBOX[s] = a;
  }
})();

// Round keys as an array of 16-byte arrays.
function expandKey(key) {
  bytes(key, "key");
  if (![16, 24, 32].includes(key.length)) throw new RangeError("key must be 16, 24 or 32 bytes");
  const nk = key.length / 4;
  const rounds = nk + 6;
  const w = [];
  for (let i = 0; i < nk; i++) w.push([key[4 * i], key[4 * i + 1], key[4 * i + 2], key[4 * i + 3]]);
  let rcon = 1;
  for (let i = nk; i < 4 * (rounds + 1); i++) {
    let t = w[i - 1].slice();
    if (i % nk === 0) {
      t = [SBOX[t[1]] ^ rcon, SBOX[t[2]], SBOX[t[3]], SBOX[t[0]]];
      rcon = xtime(rcon);
    } else if (nk > 6 && i % nk === 4) {
      t = t.map((v) => SBOX[v]);
    }
    w.push(w[i - nk].map((v, j) => v ^ t[j]));
  }
  const keys = [];
  for (let r = 0; r <= rounds; r++) keys.push(w.slice(4 * r, 4 * r + 4).flat());
  return keys;
}

// State is 16 bytes in column-major order, the same as the input block.
function addRoundKey(s, k) {
  for (let i = 0; i < 16; i++) s[i] ^= k[i];
}

function shiftRows(s, inverse) {
  const t = s.slice();
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      const from = inverse ? (c - r + 4) % 4 : (c + r) % 4;
      s[4 * c + r] = t[4 * from + r];
    }
  }
}

function mixColumns(s, inverse) {
  const m = inverse ? [14, 11, 13, 9] : [2, 3, 1, 1];
  for (let c = 0; c < 4; c++) {
    const col = s.slice(4 * c, 4 * c + 4);
    for (let r = 0; r < 4; r++) {
      s[4 * c + r] =
        gmul(col[0], m[(4 - r) % 4]) ^ gmul(col[1], m[(5 - r) % 4]) ^
        gmul(col[2], m[(6 - r) % 4]) ^ gmul(col[3], m[(7 - r) % 4]);
    }
  }
}

function encryptBlock(keys, block) {
  const s = Array.from(block);
  addRoundKey(s, keys[0]);
  for (let r = 1; r < keys.length; r++) {
    for (let i = 0; i < 16; i++) s[i] = SBOX[s[i]];
    shiftRows(s, false);
    if (r < keys.length - 1) mixColumns(s, false);
    addRoundKey(s, keys[r]);
  }
  return Uint8Array.from(s);
}

function decryptBlock(keys, block) {
  const s = Array.from(block);
  const last = keys.length - 1;
  addRoundKey(s, keys[last]);
  for (let r = last - 1; r >= 0; r--) {
    shiftRows(s, true);
    for (let i = 0; i < 16; i++) s[i] = INV_SBOX[s[i]];
    addRoundKey(s, keys[r]);
    if (r > 0) mixColumns(s, true);
  }
  return Uint8Array.from(s);
}

// ---- CTR: the last `width` bytes of the counter block count up, wrapping ----
function ctrXor(keys, counterBlock, data, width = 4) {
  const ctr = Uint8Array.from(counterBlock);
  const out = new Uint8Array(data.length);
  for (let off = 0; off < data.length; off += 16) {
    const stream = encryptBlock(keys, ctr);
    const n = Math.min(16, data.length - off);
    for (let i = 0; i < n; i++) out[off + i] = data[off + i] ^ stream[i];
    for (let i = 15; i >= 16 - width; i--) {
      ctr[i] = (ctr[i] + 1) & 0xff;
      if (ctr[i] !== 0) break;
    }
  }
  return out;
}

function ctr(key, counterBlock, data) {
  bytes(counterBlock, "counterBlock", 16);
  bytes(data, "data");
  return ctrXor(expandKey(key), counterBlock, data, 16);
}

// ---- GHASH ----
const R = 0xe1n << 120n;
const toBig = (b) => BigInt("0x" + (Buffer.from(b).toString("hex") || "0"));

// Multiplication in GF(2^128) in GCM's bit order (bit 0 is the top bit).
function gfMul(x, y) {
  let z = 0n;
  let v = y;
  for (let i = 127n; i >= 0n; i--) {
    if ((x >> i) & 1n) z ^= v;
    v = v & 1n ? (v >> 1n) ^ R : v >> 1n;
  }
  return z;
}

function ghash(h, aad, ct) {
  let y = 0n;
  const feed = (data) => {
    for (let off = 0; off < data.length; off += 16) {
      const block = Buffer.alloc(16);
      Buffer.from(data.subarray(off, off + 16)).copy(block);
      y = gfMul(y ^ toBig(block), h);
    }
  };
  feed(aad);
  feed(ct);
  const lens = Buffer.alloc(16);
  lens.writeBigUInt64BE(BigInt(aad.length) * 8n, 0);
  lens.writeBigUInt64BE(BigInt(ct.length) * 8n, 8);
  return gfMul(y ^ toBig(lens), h);
}

function gcmSetup(key, nonce) {
  bytes(nonce, "nonce");
  if (nonce.length < 1) throw new RangeError("nonce must not be empty");
  const keys = expandKey(key);
  const h = toBig(encryptBlock(keys, new Uint8Array(16)));
  let j0;
  if (nonce.length === 12) {
    j0 = new Uint8Array(16);
    j0.set(nonce);
    j0[15] = 1;
  } else {
    const lens = Buffer.alloc(16);
    lens.writeBigUInt64BE(BigInt(nonce.length) * 8n, 8);
    const padded = Buffer.concat([nonce, Buffer.alloc((16 - (nonce.length % 16)) % 16), lens]);
    let y = 0n;
    for (let off = 0; off < padded.length; off += 16) y = gfMul(y ^ toBig(padded.subarray(off, off + 16)), h);
    j0 = Uint8Array.from(Buffer.from(y.toString(16).padStart(32, "0"), "hex"));
  }
  return { keys, h, j0 };
}

function inc32(block) {
  const out = Uint8Array.from(block);
  for (let i = 15; i >= 12; i--) {
    out[i] = (out[i] + 1) & 0xff;
    if (out[i] !== 0) break;
  }
  return out;
}

function tagFor({ keys, h, j0 }, aad, ct) {
  const s = ghash(h, aad, ct);
  const mask = encryptBlock(keys, j0);
  const tag = Buffer.from(s.toString(16).padStart(32, "0"), "hex");
  for (let i = 0; i < 16; i++) tag[i] ^= mask[i];
  return tag;
}

function seal(key, nonce, plaintext, aad = new Uint8Array(0)) {
  bytes(plaintext, "plaintext");
  bytes(aad, "aad");
  const g = gcmSetup(key, nonce);
  const ct = ctrXor(g.keys, inc32(g.j0), plaintext);
  return Buffer.concat([ct, tagFor(g, aad, ct)]);
}

function open(key, nonce, sealed, aad = new Uint8Array(0)) {
  bytes(sealed, "sealed");
  bytes(aad, "aad");
  const g = gcmSetup(key, nonce);
  if (sealed.length < 16) throw new AuthenticationError();
  const ct = sealed.subarray(0, sealed.length - 16);
  const expected = tagFor(g, aad, ct);
  if (!crypto.timingSafeEqual(expected, Buffer.from(sealed.subarray(sealed.length - 16)))) {
    throw new AuthenticationError();
  }
  return Buffer.from(ctrXor(g.keys, inc32(g.j0), ct));
}

function encrypt(key, block) {
  bytes(block, "block", 16);
  return encryptBlock(expandKey(key), block);
}

function decrypt(key, block) {
  bytes(block, "block", 16);
  return decryptBlock(expandKey(key), block);
}

// ---- command line ----
function hexArg(text, name) {
  if (!/^([0-9a-fA-F]{2})*$/.test(text)) throw new Error(`${name} is not hex`);
  return Buffer.from(text, "hex");
}

function main(argv) {
  const [cmd, keyHex, nonceHex, ...rest] = argv;
  if (!["seal", "open"].includes(cmd) || keyHex === undefined || nonceHex === undefined) {
    process.stderr.write("usage: aesgcm.js seal|open KEY_HEX NONCE_HEX [--aad HEX] [FILE]\n");
    return 2;
  }
  let aad = Buffer.alloc(0);
  let file = null;
  try {
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === "--aad") {
        if (i + 1 >= rest.length) throw new Error("--aad needs a value");
        aad = hexArg(rest[++i], "aad");
      } else if (file === null) file = rest[i];
      else throw new Error("too many arguments");
    }
    const key = hexArg(keyHex, "key");
    const nonce = hexArg(nonceHex, "nonce");
    const input = file === null ? fs.readFileSync(0) : fs.readFileSync(file);
    if (cmd === "seal") {
      process.stdout.write(seal(key, nonce, input, aad).toString("hex") + "\n");
    } else {
      const text = input.toString("utf8").trim();
      process.stdout.write(open(key, nonce, hexArg(text, "input"), aad));
    }
    return 0;
  } catch (e) {
    if (e instanceof AuthenticationError) {
      process.stderr.write("aesgcm: authentication failed\n");
      return 1;
    }
    process.stderr.write(`aesgcm: ${e.message}\n`);
    return 2;
  }
}

module.exports = { encrypt, decrypt, ctr, seal, open, AuthenticationError, SBOX };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
