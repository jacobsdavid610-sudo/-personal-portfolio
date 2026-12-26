#!/usr/bin/env node
// ChaCha20, Poly1305 and the ChaCha20-Poly1305 AEAD of RFC 8439.
//
//   chacha20poly1305.js seal KEY_HEX NONCE_HEX [--aad HEX] [FILE]   prints ciphertext+tag in hex
//   chacha20poly1305.js open KEY_HEX NONCE_HEX [--aad HEX] [FILE]   FILE holds that hex; prints the plaintext
//
// FILE defaults to standard input. For learning: the Poly1305 arithmetic uses
// BigInt, which is not constant-time.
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

const rotl = (v, n) => ((v << n) | (v >>> (32 - n))) >>> 0;

function quarterRound(s, a, b, c, d) {
  s[a] = (s[a] + s[b]) >>> 0; s[d] = rotl(s[d] ^ s[a], 16);
  s[c] = (s[c] + s[d]) >>> 0; s[b] = rotl(s[b] ^ s[c], 12);
  s[a] = (s[a] + s[b]) >>> 0; s[d] = rotl(s[d] ^ s[a], 8);
  s[c] = (s[c] + s[d]) >>> 0; s[b] = rotl(s[b] ^ s[c], 7);
}

// One 64-byte block of key stream.
function block(key, counter, nonce) {
  const state = new Uint32Array(16);
  state.set([0x61707865, 0x3320646e, 0x79622d32, 0x6b206574]); // "expand 32-byte k"
  const view = new DataView(key.buffer, key.byteOffset, 32);
  for (let i = 0; i < 8; i++) state[4 + i] = view.getUint32(4 * i, true);
  state[12] = counter;
  const nonceView = new DataView(nonce.buffer, nonce.byteOffset, 12);
  for (let i = 0; i < 3; i++) state[13 + i] = nonceView.getUint32(4 * i, true);
  const work = Uint32Array.from(state);
  for (let round = 0; round < 10; round++) {
    quarterRound(work, 0, 4, 8, 12);
    quarterRound(work, 1, 5, 9, 13);
    quarterRound(work, 2, 6, 10, 14);
    quarterRound(work, 3, 7, 11, 15);
    quarterRound(work, 0, 5, 10, 15);
    quarterRound(work, 1, 6, 11, 12);
    quarterRound(work, 2, 7, 8, 13);
    quarterRound(work, 3, 4, 9, 14);
  }
  const out = Buffer.alloc(64);
  for (let i = 0; i < 16; i++) out.writeUInt32LE((work[i] + state[i]) >>> 0, 4 * i);
  return out;
}

// Encrypts or decrypts: XOR with the key stream that starts at block `counter`.
function chacha20(key, nonce, counter, data) {
  bytes(key, "key", 32);
  bytes(nonce, "nonce", 12);
  bytes(data, "data");
  if (!Number.isInteger(counter) || counter < 0 || counter > 0xffffffff) throw new RangeError("bad counter");
  const blocks = Math.ceil(data.length / 64);
  if (counter + blocks > 2 ** 32) throw new RangeError("the 32-bit block counter would wrap");
  const out = Buffer.alloc(data.length);
  for (let i = 0; i < blocks; i++) {
    const stream = block(key, counter + i, nonce);
    const end = Math.min(64, data.length - 64 * i);
    for (let j = 0; j < end; j++) out[64 * i + j] = data[64 * i + j] ^ stream[j];
  }
  return out;
}

const P1305 = 2n ** 130n - 5n;

function littleEndian(buf) {
  let value = 0n;
  for (let i = buf.length - 1; i >= 0; i--) value = (value << 8n) | BigInt(buf[i]);
  return value;
}

// The 16-byte Poly1305 tag of `data` under a one-time 32-byte key.
function poly1305(key, data) {
  bytes(key, "key", 32);
  bytes(data, "data");
  const r = littleEndian(key.subarray(0, 16)) & 0x0ffffffc0ffffffc0ffffffc0fffffffn;
  const s = littleEndian(key.subarray(16, 32));
  let acc = 0n;
  for (let i = 0; i < data.length; i += 16) {
    const chunk = data.subarray(i, i + 16);
    const n = littleEndian(chunk) | (1n << BigInt(8 * chunk.length)); // the extra 1 bit marks the length
    acc = ((acc + n) * r) % P1305;
  }
  const tag = Buffer.alloc(16);
  let value = (acc + s) & ((1n << 128n) - 1n);
  for (let i = 0; i < 16; i++) {
    tag[i] = Number(value & 0xffn);
    value >>= 8n;
  }
  return tag;
}

function macData(aad, ciphertext) {
  const pad = (n) => Buffer.alloc((16 - (n % 16)) % 16);
  const lengths = Buffer.alloc(16);
  lengths.writeBigUInt64LE(BigInt(aad.length), 0);
  lengths.writeBigUInt64LE(BigInt(ciphertext.length), 8);
  return Buffer.concat([aad, pad(aad.length), ciphertext, pad(ciphertext.length), lengths]);
}

const oneTimeKey = (key, nonce) => block(key, 0, nonce).subarray(0, 32);

// Returns ciphertext followed by the 16-byte tag.
function seal(key, nonce, plaintext, aad = Buffer.alloc(0)) {
  bytes(key, "key", 32);
  bytes(nonce, "nonce", 12);
  bytes(aad, "aad");
  const ciphertext = chacha20(key, nonce, 1, bytes(plaintext, "plaintext"));
  return Buffer.concat([ciphertext, poly1305(oneTimeKey(key, nonce), macData(aad, ciphertext))]);
}

// Checks the tag first and only then decrypts; throws AuthenticationError if it does not match.
function open(key, nonce, sealed, aad = Buffer.alloc(0)) {
  bytes(key, "key", 32);
  bytes(nonce, "nonce", 12);
  bytes(aad, "aad");
  bytes(sealed, "sealed");
  if (sealed.length < 16) throw new AuthenticationError();
  const ciphertext = sealed.subarray(0, sealed.length - 16);
  const expected = poly1305(oneTimeKey(key, nonce), macData(aad, ciphertext));
  if (!crypto.timingSafeEqual(expected, sealed.subarray(sealed.length - 16))) throw new AuthenticationError();
  return chacha20(key, nonce, 1, ciphertext);
}

function hex(text, size, what) {
  if (typeof text !== "string" || !/^(?:[0-9a-fA-F]{2})*$/.test(text) || (size !== undefined && text.length !== 2 * size)) {
    throw new RangeError(`${what} must be ${size === undefined ? "hex" : `${2 * size} hex digits`}`);
  }
  return Buffer.from(text, "hex");
}

function main(argv) {
  const args = [];
  let aad = Buffer.alloc(0);
  try {
    for (let i = 0; i < argv.length; i++) {
      if (argv[i] === "--aad") aad = hex(argv[++i], undefined, "--aad");
      else args.push(argv[i]);
    }
    const [command, keyText, nonceText, file, ...extra] = args;
    if (!["seal", "open"].includes(command) || nonceText === undefined || extra.length > 0) {
      process.stderr.write("usage: chacha20poly1305.js {seal|open} KEY_HEX NONCE_HEX [--aad HEX] [FILE]\n");
      return 2;
    }
    const key = hex(keyText, 32, "key");
    const nonce = hex(nonceText, 12, "nonce");
    const input = fs.readFileSync(file === undefined || file === "-" ? 0 : file);
    if (command === "seal") {
      console.log(seal(key, nonce, input, aad).toString("hex"));
    } else {
      process.stdout.write(open(key, nonce, hex(input.toString("latin1").trim(), undefined, "input"), aad));
    }
  } catch (error) {
    if (error instanceof AuthenticationError) {
      process.stderr.write(`chacha20poly1305.js: ${error.message}\n`);
      return 1;
    }
    process.stderr.write(`chacha20poly1305.js: ${error.message}\n`);
    return 2;
  }
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { chacha20, poly1305, seal, open, AuthenticationError };
