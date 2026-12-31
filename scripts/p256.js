#!/usr/bin/env node
// ECDSA on the NIST P-256 curve with SHA-256 and deterministic nonces (RFC 6979).
//
//   p256.js pub PRIVATE_HEX
//   p256.js sign PRIVATE_HEX [FILE]
//   p256.js verify PUBLIC_HEX SIGNATURE_HEX [FILE]
//
// FILE defaults to standard input. For learning only: the arithmetic is not
// constant-time, so do not use it with a key you care about.
"use strict";

const fs = require("node:fs");
const crypto = require("node:crypto"); // SHA-256 and HMAC only

const P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
const G = [
  0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n,
  0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n,
];

const mod = (a, m) => ((a % m) + m) % m;

function invert(a, m) {
  let [low, high] = [mod(a, m), m];
  let [x, y] = [1n, 0n];
  while (low > 1n) {
    const q = high / low;
    [low, high] = [high - q * low, low];
    [x, y] = [y - q * x, x];
  }
  if (low !== 1n) throw new RangeError("value has no inverse");
  return mod(x, m);
}

// Affine points are [x, y]; null is the point at infinity.
function add(p, q) {
  if (p === null) return q;
  if (q === null) return p;
  let slope;
  if (p[0] === q[0]) {
    if (mod(p[1] + q[1], P) === 0n) return null;
    slope = mod((3n * p[0] * p[0] - 3n) * invert(2n * p[1], P), P); // a = -3
  } else {
    slope = mod((q[1] - p[1]) * invert(q[0] - p[0], P), P);
  }
  const x = mod(slope * slope - p[0] - q[0], P);
  return [x, mod(slope * (p[0] - x) - p[1], P)];
}

function multiply(scalar, point) {
  let result = null;
  for (let bit = BigInt(scalar.toString(2).length) - 1n; bit >= 0n; bit--) {
    result = add(result, result);
    if ((scalar >> bit) & 1n) result = add(result, point);
  }
  return result;
}

const onCurve = ([x, y]) => x < P && y < P && mod(y * y - (x * x * x - 3n * x + B), P) === 0n;

const toNumber = (bytes) => BigInt("0x" + (Buffer.from(bytes).toString("hex") || "0"));
const toBytes = (number) => Buffer.from(number.toString(16).padStart(64, "0"), "hex");
const sha256 = (data) => crypto.createHash("sha256").update(data).digest();
const hmac = (key, ...parts) => crypto.createHmac("sha256", key).update(Buffer.concat(parts)).digest();

function privateScalar(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError("private key must be a Buffer or Uint8Array");
  const d = bytes.length === 32 ? toNumber(bytes) : 0n;
  if (d < 1n || d >= N) throw new RangeError("private key must be 32 bytes, from 1 to n - 1");
  return d;
}

// Uncompressed SEC 1 form: 04 || x || y.
function publicKey(privateKey) {
  const [x, y] = multiply(privateScalar(privateKey), G);
  return Buffer.concat([Buffer.from([4]), toBytes(x), toBytes(y)]);
}

// RFC 6979 section 3.2: candidate nonces from an HMAC chain over the key and hash.
function* nonces(privateKey, digest) {
  const seed = Buffer.concat([privateKey, toBytes(toNumber(digest) % N)]);
  let value = Buffer.alloc(32, 1);
  let key = Buffer.alloc(32, 0);
  for (const marker of [0, 1]) {
    key = hmac(key, value, Buffer.from([marker]), seed);
    value = hmac(key, value);
  }
  for (;;) {
    value = hmac(key, value);
    const k = toNumber(value);
    if (k >= 1n && k < N) yield k;
    key = hmac(key, value, Buffer.from([0]));
    value = hmac(key, value);
  }
}

// Returns 64 bytes, r || s (IEEE P1363 form).
function sign(message, privateKey) {
  const d = privateScalar(privateKey);
  const digest = sha256(message);
  const z = toNumber(digest);
  for (const k of nonces(privateKey, digest)) {
    const r = multiply(k, G)[0] % N;
    const s = mod(invert(k, N) * (z + r * d), N);
    if (r !== 0n && s !== 0n) return Buffer.concat([toBytes(r), toBytes(s)]);
  }
}

function decodePublic(bytes) {
  if (bytes.length !== 65 || bytes[0] !== 4) return null;
  const point = [toNumber(bytes.subarray(1, 33)), toNumber(bytes.subarray(33))];
  return onCurve(point) ? point : null;
}

const isPublicKey = (bytes) => decodePublic(bytes) !== null;

function verify(message, signature, publicBytes) {
  if (!(signature instanceof Uint8Array) || !(publicBytes instanceof Uint8Array)) {
    throw new TypeError("signature and public key must be Buffers or Uint8Arrays");
  }
  const point = decodePublic(publicBytes);
  if (point === null || signature.length !== 64) return false;
  const r = toNumber(signature.subarray(0, 32));
  const s = toNumber(signature.subarray(32));
  if (r < 1n || r >= N || s < 1n || s >= N) return false;
  const w = invert(s, N);
  const z = toNumber(sha256(message));
  const result = add(multiply(mod(z * w, N), G), multiply(mod(r * w, N), point));
  return result !== null && result[0] % N === r;
}

function hex(text, length, name) {
  if (text.length !== length * 2 || !/^[0-9a-fA-F]+$/.test(text)) {
    throw new RangeError(`${name} must be ${length * 2} hex digits`);
  }
  return Buffer.from(text, "hex");
}

function main(argv) {
  const [command, first, second, third] = argv;
  const readInput = (file) => fs.readFileSync(file === undefined || file === "-" ? 0 : file);
  try {
    if (command === "pub" && argv.length === 2) {
      console.log(publicKey(hex(first, 32, "private key")).toString("hex"));
    } else if (command === "sign" && (argv.length === 2 || argv.length === 3)) {
      const key = hex(first, 32, "private key");
      console.log(sign(readInput(second), key).toString("hex"));
    } else if (command === "verify" && (argv.length === 3 || argv.length === 4)) {
      const publicBytes = hex(first, 65, "public key");
      const signature = hex(second, 64, "signature");
      const ok = verify(readInput(third), signature, publicBytes);
      console.log(ok ? "valid" : "invalid");
      return ok ? 0 : 1;
    } else {
      process.stderr.write("usage: p256.js pub KEY | sign KEY [FILE] | verify PUBLIC SIGNATURE [FILE]\n");
      return 2;
    }
  } catch (error) {
    process.stderr.write(`p256.js: ${error.message}\n`);
    return 2;
  }
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { publicKey, isPublicKey, sign, verify, add, multiply, G, N, P };
