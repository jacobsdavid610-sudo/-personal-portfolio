#!/usr/bin/env node
// Base85 in three flavours: Ascii85 (Adobe), RFC 1924 and Z85.
"use strict";

class Base85Error extends Error {
  constructor(message) {
    super(message);
    this.name = "Base85Error";
  }
}

const ALPHABETS = {
  rfc1924: "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%&()*+-;<=>?@^_`{|}~",
  z85: "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?&<>()[]{}@%$#",
};

function toBuffer(x) {
  if (!(x instanceof Uint8Array)) throw new TypeError("input must be a Buffer or Uint8Array");
  return Buffer.from(x.buffer, x.byteOffset, x.byteLength);
}

function alphabetFor(variant) {
  if (variant === "ascii85") return null;
  const a = ALPHABETS[variant];
  if (!a) throw new RangeError(`unknown variant: ${variant}`);
  return a;
}

// Five digits for a 32-bit value, most significant first.
function digits(value, chars) {
  const out = [];
  for (let i = 0; i < 5; i++) {
    out.push(chars(value % 85));
    value = Math.floor(value / 85);
  }
  return out.reverse().join("");
}

function encode(input, { variant = "ascii85", adobe = false, wrap = 0 } = {}) {
  const data = toBuffer(input);
  const alphabet = alphabetFor(variant);
  const chars = alphabet ? (d) => alphabet[d] : (d) => String.fromCharCode(33 + d);
  if (variant === "z85" && data.length % 4) throw new Base85Error("Z85 needs a length that is a multiple of 4");
  let out = "";
  for (let i = 0; i < data.length; i += 4) {
    const n = Math.min(4, data.length - i);
    let value = 0;
    for (let k = 0; k < 4; k++) value = value * 256 + (k < n ? data[i + k] : 0);
    if (!alphabet && n === 4 && value === 0) out += "z";
    else out += digits(value, chars).slice(0, n + 1);
  }
  if (wrap > 0) out = out.replace(new RegExp(`(.{${wrap}})(?=.)`, "g"), "$1\n");
  return adobe ? `<~${out}~>` : out;
}

function decode(text, { variant = "ascii85", adobe = false } = {}) {
  if (typeof text !== "string") throw new TypeError("input must be a string");
  const alphabet = alphabetFor(variant);
  let s = text;
  if (!alphabet) {
    s = s.replace(/[ \t\r\n\f\0]/g, "");
    if (adobe || s.startsWith("<~")) {
      if (!s.startsWith("<~") || !s.endsWith("~>") || s.length < 4) throw new Base85Error("missing <~ ~> markers");
      s = s.slice(2, -2);
    }
  }
  const lookup = new Map();
  if (alphabet) [...alphabet].forEach((c, i) => lookup.set(c, i));
  const out = [];
  let group = [];
  const flush = () => {
    const n = group.length;
    if (n === 1) throw new Base85Error("a single leftover digit cannot be decoded");
    let value = 0;
    for (let k = 0; k < 5; k++) value = value * 85 + (k < n ? group[k] : 84);
    if (value > 0xffffffff) throw new Base85Error("group is larger than 32 bits");
    for (let k = 0; k < (n === 5 ? 4 : n - 1); k++) out.push(Math.floor(value / 256 ** (3 - k)) % 256);
    group = [];
  };
  for (const ch of s) {
    let d;
    if (alphabet) {
      d = lookup.get(ch);
      if (d === undefined) throw new Base85Error(`invalid character ${JSON.stringify(ch)}`);
    } else if (ch === "z") {
      if (group.length) throw new Base85Error("'z' inside a group");
      out.push(0, 0, 0, 0);
      continue;
    } else {
      d = ch.charCodeAt(0) - 33;
      if (ch.length !== 1 || d < 0 || d > 84) throw new Base85Error(`invalid character ${JSON.stringify(ch)}`);
    }
    group.push(d);
    if (group.length === 5) flush();
  }
  if (group.length) {
    if (variant === "z85") throw new Base85Error("Z85 input must be a whole number of groups");
    // The last digits must be what the encoder would have written for those bytes.
    const before = out.length;
    const digitsIn = group.slice();
    flush();
    const tail = out.slice(before);
    let value = 0;
    for (let k = 0; k < 4; k++) value = value * 256 + (k < tail.length ? tail[k] : 0);
    let again = [];
    for (let k = 0; k < 5; k++) {
      again.push(value % 85);
      value = Math.floor(value / 85);
    }
    again = again.reverse().slice(0, tail.length + 1);
    if (again.some((d, k) => d !== digitsIn[k])) throw new Base85Error("non-canonical final group");
  }
  return Buffer.from(out);
}

function main(argv) {
  const fs = require("node:fs");
  let variant = "ascii85";
  let adobe = false;
  let decodeMode = false;
  const files = [];
  for (const a of argv) {
    if (a === "-d") decodeMode = true;
    else if (a === "--adobe") adobe = true;
    else if (a === "--rfc1924" || a === "--z85") variant = a.slice(2);
    else if (a.startsWith("-") && a !== "-") {
      console.error("usage: base85.js [-d] [--adobe|--rfc1924|--z85] [FILE]");
      return 2;
    } else files.push(a);
  }
  if (files.length > 1) {
    console.error("usage: base85.js [-d] [--adobe|--rfc1924|--z85] [FILE]");
    return 2;
  }
  let data;
  try {
    data = fs.readFileSync(files.length && files[0] !== "-" ? files[0] : 0);
  } catch (e) {
    console.error(`base85: ${e.message}`);
    return 2;
  }
  try {
    if (decodeMode) process.stdout.write(decode(data.toString("latin1"), { variant, adobe }));
    else process.stdout.write(encode(data, { variant, adobe, wrap: variant === "ascii85" ? 75 : 0 }) + "\n");
  } catch (e) {
    if (!(e instanceof Base85Error)) throw e;
    console.error(`base85: ${e.message}`);
    return 1;
  }
  return 0;
}

module.exports = { encode, decode, Base85Error };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
