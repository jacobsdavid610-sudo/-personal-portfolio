#!/usr/bin/env node
// X25519 key agreement (RFC 7748): the Montgomery ladder on BigInt arithmetic.
//
//   x25519.js pub PRIVATE_HEX
//   x25519.js shared PRIVATE_HEX PEER_PUBLIC_HEX
//
// For learning only: the arithmetic is not constant-time, so do not use it with
// a secret you care about.
"use strict";

const P = 2n ** 255n - 19n;
const A24 = 121665n;
const BASE = Buffer.from("0900000000000000000000000000000000000000000000000000000000000000", "hex");

const mod = (a) => ((a % P) + P) % P;

function invert(a) {
  // Fermat: a^(p-2). Zero maps to zero, which the ladder relies on.
  let result = 1n;
  let base = mod(a);
  for (let exponent = P - 2n; exponent > 0n; exponent >>= 1n) {
    if (exponent & 1n) result = (result * base) % P;
    base = (base * base) % P;
  }
  return result;
}

function checkBytes(value, name) {
  if (!(value instanceof Uint8Array)) throw new TypeError(`${name} must be a Buffer or Uint8Array`);
  if (value.length !== 32) throw new RangeError(`${name} must be 32 bytes, got ${value.length}`);
}

function toNumber(bytes) {
  return BigInt("0x" + Buffer.from(bytes).reverse().toString("hex"));
}

function toBytes(number) {
  return Buffer.from(number.toString(16).padStart(64, "0"), "hex").reverse();
}

function decodeScalar(bytes) {
  const k = Buffer.from(bytes);
  k[0] &= 248; // a multiple of the cofactor 8
  k[31] &= 127;
  k[31] |= 64; // fixed top bit, so every ladder has the same length
  return toNumber(k);
}

function decodeU(bytes) {
  const u = Buffer.from(bytes);
  u[31] &= 127; // the top bit is ignored
  return toNumber(u) % P;
}

// The raw function from the RFC. It can return all zeros for a point of small
// order; sharedSecret() below refuses that.
function x25519(scalar, point) {
  checkBytes(scalar, "scalar");
  checkBytes(point, "point");
  const k = decodeScalar(scalar);
  const x1 = decodeU(point);
  let [x2, z2, x3, z3] = [1n, 0n, x1, 1n];
  let swapped = 0n;
  for (let t = 254n; t >= 0n; t--) {
    const bit = (k >> t) & 1n;
    if (swapped ^ bit) [x2, z2, x3, z3] = [x3, z3, x2, z2];
    swapped = bit;
    const a = x2 + z2;
    const aa = (a * a) % P;
    const b = x2 - z2;
    const bb = (b * b) % P;
    const e = aa - bb;
    const c = x3 + z3;
    const d = x3 - z3;
    const da = (d * a) % P;
    const cb = (c * b) % P;
    x3 = mod((da + cb) * (da + cb));
    z3 = mod(x1 * mod((da - cb) * (da - cb)));
    x2 = mod(aa * bb);
    z2 = mod(e * (aa + A24 * e));
  }
  if (swapped) [x2, z2] = [x3, z3];
  return toBytes(mod(x2 * invert(z2)));
}

const publicKey = (privateKey) => x25519(privateKey, BASE);

function sharedSecret(privateKey, peerPublic) {
  const secret = x25519(privateKey, peerPublic);
  if (secret.every((byte) => byte === 0)) throw new RangeError("peer public key has small order");
  return secret;
}

function hex(text, name) {
  if (!/^[0-9a-fA-F]{64}$/.test(text)) throw new RangeError(`${name} must be 64 hex digits`);
  return Buffer.from(text, "hex");
}

function main(argv) {
  const [command, first, second] = argv;
  try {
    if (command === "pub" && argv.length === 2) {
      console.log(publicKey(hex(first, "private key")).toString("hex"));
    } else if (command === "shared" && argv.length === 3) {
      console.log(sharedSecret(hex(first, "private key"), hex(second, "peer public key")).toString("hex"));
    } else {
      process.stderr.write("usage: x25519.js pub PRIVATE | shared PRIVATE PEER_PUBLIC\n");
      return 2;
    }
  } catch (error) {
    process.stderr.write(`x25519.js: ${error.message}\n`);
    return 1;
  }
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { x25519, publicKey, sharedSecret, BASE, P };
