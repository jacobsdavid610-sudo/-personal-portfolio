#!/usr/bin/env node
// Ed25519 signatures (RFC 8032) on BigInt arithmetic, with SHA-512 from hashfn.js.
//
//   ed25519.js pub SEED_HEX
//   ed25519.js sign SEED_HEX [FILE]
//   ed25519.js verify PUBLIC_HEX SIGNATURE_HEX [FILE]
//
// FILE defaults to standard input. For learning only: the arithmetic is not
// constant-time, so do not use it with a secret you care about.
"use strict";

const fs = require("node:fs");
const { hash } = require("./hashfn.js");

const P = 2n ** 255n - 19n;
const L = 2n ** 252n + 27742317777372353535851937790883648493n;

const mod = (a) => ((a % P) + P) % P;

function power(base, exponent) {
  let result = 1n;
  base = mod(base);
  while (exponent > 0n) {
    if (exponent & 1n) result = (result * base) % P;
    base = (base * base) % P;
    exponent >>= 1n;
  }
  return result;
}

const invert = (a) => power(a, P - 2n);
const D = mod(-121665n * invert(121666n));
const SQRT_MINUS_ONE = power(2n, (P - 1n) / 4n);

// A point is [X, Y, Z, T] with x = X/Z, y = Y/Z and T = XY/Z.
const IDENTITY = [0n, 1n, 1n, 0n];

function add(p, q) {
  const a = mod((p[1] - p[0]) * (q[1] - q[0]));
  const b = mod((p[1] + p[0]) * (q[1] + q[0]));
  const c = mod(2n * D * p[3] * q[3]);
  const d = mod(2n * p[2] * q[2]);
  const e = b - a;
  const f = d - c;
  const g = d + c;
  const h = b + a;
  return [mod(e * f), mod(g * h), mod(f * g), mod(e * h)];
}

function multiply(scalar, point) {
  let result = IDENTITY;
  for (let bit = BigInt(scalar.toString(2).length) - 1n; bit >= 0n; bit--) {
    result = add(result, result);
    if ((scalar >> bit) & 1n) result = add(result, point);
  }
  return result;
}

function encodePoint(point) {
  const zInverse = invert(point[2]);
  const x = mod(point[0] * zInverse);
  const y = mod(point[1] * zInverse);
  return littleEndian(y | ((x & 1n) << 255n), 32);
}

function decodePoint(bytes) {
  if (bytes.length !== 32) return null;
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(bytes[i]);
  const sign = y >> 255n;
  y &= (1n << 255n) - 1n;
  if (y >= P) return null;
  // x^2 = (y^2 - 1) / (d y^2 + 1), solved with the (p + 3) / 8 trick.
  const u = mod(y * y - 1n);
  const v = mod(D * y * y + 1n);
  let x = mod(u * power(v, 3n) * power(u * power(v, 7n), (P - 5n) / 8n));
  const check = mod(v * x * x);
  if (check !== u) {
    if (check !== mod(-u)) return null;
    x = mod(x * SQRT_MINUS_ONE);
  }
  if (x === 0n && sign === 1n) return null;
  if ((x & 1n) !== sign) x = mod(-x);
  return [x, y, 1n, mod(x * y)];
}

function littleEndian(value, length) {
  const out = Buffer.alloc(length);
  for (let i = 0; i < length; i++) {
    out[i] = Number(value & 0xffn);
    value >>= 8n;
  }
  return out;
}

function fromLittleEndian(bytes) {
  let value = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) value = (value << 8n) | BigInt(bytes[i]);
  return value;
}

const BASE_Y = mod(4n * invert(5n));
const BASE = decodePoint(littleEndian(BASE_Y, 32)); // the sign bit 0 picks the even x

function toBytes(value, name) {
  if (typeof value === "string") return Buffer.from(value, "utf8");
  if (value instanceof Uint8Array) return Buffer.from(value);
  throw new TypeError(`${name} must be a string or a Uint8Array`);
}

function expand(seed) {
  const bytes = toBytes(seed, "seed");
  if (bytes.length !== 32) throw new RangeError("a seed is 32 bytes");
  const h = hash("sha512", bytes);
  const scalarBytes = Buffer.from(h.subarray(0, 32));
  scalarBytes[0] &= 248;
  scalarBytes[31] &= 127;
  scalarBytes[31] |= 64;
  return { scalar: fromLittleEndian(scalarBytes), prefix: h.subarray(32) };
}

function publicKey(seed) {
  return encodePoint(multiply(expand(seed).scalar, BASE));
}

function sign(message, seed) {
  const { scalar, prefix } = expand(seed);
  const pub = encodePoint(multiply(scalar, BASE));
  const data = toBytes(message, "message");
  const r = fromLittleEndian(hash("sha512", Buffer.concat([prefix, data]))) % L;
  const commitment = encodePoint(multiply(r, BASE));
  const k = fromLittleEndian(hash("sha512", Buffer.concat([commitment, pub, data]))) % L;
  return Buffer.concat([commitment, littleEndian((r + k * scalar) % L, 32)]);
}

// True only for a valid signature. Wrong sizes and malformed keys are just "false".
function verify(message, signature, pub) {
  const data = toBytes(message, "message");
  const sig = toBytes(signature, "signature");
  const key = toBytes(pub, "public key");
  if (sig.length !== 64 || key.length !== 32) return false;
  const a = decodePoint(key);
  if (a === null) return false;
  const s = fromLittleEndian(sig.subarray(32));
  if (s >= L) return false;
  const k = fromLittleEndian(hash("sha512", Buffer.concat([sig.subarray(0, 32), key, data]))) % L;
  // [s]B - [k]A must be exactly the committed point, byte for byte.
  const negated = [mod(-a[0]), a[1], a[2], mod(-a[3])];
  const left = add(multiply(s, BASE), multiply(k, negated));
  return encodePoint(left).equals(sig.subarray(0, 32));
}

function hex(text, size, what) {
  if (!/^(?:[0-9a-fA-F]{2})*$/.test(text) || text.length !== size * 2) {
    throw new RangeError(`${what} must be ${size * 2} hex digits`);
  }
  return Buffer.from(text, "hex");
}

function main(argv) {
  const [command, first, second, third] = argv;
  const usage = "usage: ed25519.js pub SEED | sign SEED [FILE] | verify PUBLIC SIGNATURE [FILE]\n";
  const readInput = (file) => fs.readFileSync(file === undefined || file === "-" ? 0 : file);
  try {
    if (command === "pub" && first !== undefined && argv.length === 2) {
      console.log(publicKey(hex(first, 32, "seed")).toString("hex"));
    } else if (command === "sign" && first !== undefined && argv.length <= 3) {
      console.log(sign(readInput(second), hex(first, 32, "seed")).toString("hex"));
    } else if (command === "verify" && second !== undefined && argv.length <= 4) {
      const ok = verify(readInput(third), hex(second, 64, "signature"), hex(first, 32, "public key"));
      console.log(ok ? "valid" : "invalid");
      return ok ? 0 : 1;
    } else {
      process.stderr.write(usage);
      return 2;
    }
  } catch (error) {
    process.stderr.write(`ed25519.js: ${error.message}\n`);
    return 2;
  }
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { publicKey, sign, verify, L, P };
