#!/usr/bin/env node
// TOML 1.0 parser, everything except dates and times. Integers are BigInt, floats are Number.
"use strict";

class TomlError extends Error {
  constructor(message, src, pos) {
    let line = 1;
    let col = 1;
    for (let i = 0; i < pos && i < src.length; i++) {
      if (src[i] === "\n") {
        line++;
        col = 1;
      } else col++;
    }
    super(`${message} (line ${line}, column ${col})`);
    this.name = "TomlError";
    this.line = line;
    this.column = col;
  }
}

const FROZEN = 0;
const EXPLICIT = 1;

class FlagNode {
  constructor() {
    this.flags = new Set();
    this.recursive = new Set();
    this.nested = new Map();
  }
}

// Which tables were written by a header, which values are sealed (inline tables and arrays).
class Flags {
  constructor() {
    this.root = new Map();
    this.pending = [];
  }

  set(key, flag, recursive) {
    let cont = this.root;
    for (const k of key.slice(0, -1)) {
      if (!cont.has(k)) cont.set(k, new FlagNode());
      cont = cont.get(k).nested;
    }
    const stem = key[key.length - 1];
    if (!cont.has(stem)) cont.set(stem, new FlagNode());
    (recursive ? cont.get(stem).recursive : cont.get(stem).flags).add(flag);
  }

  unsetAll(key) {
    let cont = this.root;
    for (const k of key.slice(0, -1)) {
      if (!cont.has(k)) return;
      cont = cont.get(k).nested;
    }
    cont.delete(key[key.length - 1]);
  }

  is(key, flag) {
    let cont = this.root;
    for (const k of key.slice(0, -1)) {
      if (!cont.has(k)) return false;
      const node = cont.get(k);
      if (node.recursive.has(flag)) return true;
      cont = node.nested;
    }
    const node = cont.get(key[key.length - 1]);
    return !!node && (node.flags.has(flag) || node.recursive.has(flag));
  }

  addPending(key, flag) {
    this.pending.push([key, flag]);
  }

  finalize() {
    for (const [key, flag] of this.pending) this.set(key, flag, false);
    this.pending = [];
  }
}

const isTable = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const newTable = () => Object.create(null);

// Walk (creating as needed) to the table at `key`. Arrays of tables lead to their last element.
function nest(root, key, followArrays, fail) {
  let cont = root;
  for (const k of key) {
    if (!(k in cont)) cont[k] = newTable();
    cont = cont[k];
    if (followArrays && Array.isArray(cont)) cont = cont[cont.length - 1];
    if (!isTable(cont)) fail("cannot use a value as a table");
  }
  return cont;
}

const BARE = /[A-Za-z0-9_-]/;
const DEC = /^[+-]?(?:0|[1-9](?:_?[0-9])*)/;
const FLOAT = /^[+-]?(?:0|[1-9](?:_?[0-9])*)(?:\.[0-9](?:_?[0-9])*)?(?:[eE][+-]?[0-9](?:_?[0-9])*)?/;
const HEX = /^0x[0-9a-fA-F](?:_?[0-9a-fA-F])*/;
const OCT = /^0o[0-7](?:_?[0-7])*/;
const BIN = /^0b[01](?:_?[01])*/;
const SPECIAL = /^[+-]?(?:inf|nan)/;
const DATEISH = /^(?:\d{4}-\d{2}-\d{2}|\d{2}:\d{2})/;
const ESCAPES = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", '"': '"', "\\": "\\" };

function parse(text) {
  if (typeof text !== "string") throw new TypeError("input must be a string");
  const src = text.replace(/\r\n/g, "\n");
  const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.exec(src);
  if (lone) throw new TomlError("lone surrogate in the document", src, lone.index);
  let i = 0;
  const fail = (message, at = i) => {
    throw new TomlError(message, src, at);
  };

  const illegal = (c) => {
    const n = c.charCodeAt(0);
    return (n < 0x20 && n !== 9) || n === 0x7f;
  };
  const ws = () => {
    while (src[i] === " " || src[i] === "\t") i++;
  };
  const comment = () => {
    if (src[i] !== "#") return;
    while (i < src.length && src[i] !== "\n") {
      if (illegal(src[i])) fail("control character in comment");
      i++;
    }
  };
  const wsNewlinesComments = () => {
    for (;;) {
      ws();
      if (src[i] === "\n") i++;
      else if (src[i] === "#") comment();
      else return;
    }
  };

  function codePoint(len) {
    const hex = src.slice(i, i + len);
    if (hex.length !== len || !/^[0-9a-fA-F]+$/.test(hex)) fail("invalid unicode escape");
    const cp = parseInt(hex, 16);
    if ((cp >= 0xd800 && cp <= 0xdfff) || cp > 0x10ffff) fail("invalid unicode scalar value");
    i += len;
    return String.fromCodePoint(cp);
  }

  function basicString(multiline) {
    let out = "";
    for (;;) {
      if (i >= src.length) fail("unterminated string");
      const c = src[i];
      if (c === '"') {
        if (!multiline) {
          i++;
          return out;
        }
        if (src.startsWith('"""', i)) {
          let run = 3;
          while (src[i + run] === '"') run++;
          if (run > 5) fail("too many quotes at the end of a string");
          out += '"'.repeat(run - 3);
          i += run;
          return out;
        }
        out += c;
        i++;
      } else if (c === "\\") {
        i++;
        const e = src[i];
        if (e === "u") {
          i++;
          out += codePoint(4);
        } else if (e === "U") {
          i++;
          out += codePoint(8);
        } else if (e in ESCAPES) {
          out += ESCAPES[e];
          i++;
        } else if (multiline && /[ \t\n]/.test(e || "")) {
          let j = i;
          while (src[j] === " " || src[j] === "\t") j++;
          if (src[j] !== "\n") fail("invalid escape sequence");
          while (/[ \t\n]/.test(src[j] || "")) j++;
          i = j;
        } else fail("invalid escape sequence");
      } else if (c === "\n") {
        if (!multiline) fail("newline in string");
        out += c;
        i++;
      } else {
        if (illegal(c)) fail("control character in string");
        out += c;
        i++;
      }
    }
  }

  function literalString(multiline) {
    const start = i;
    for (;;) {
      if (i >= src.length) fail("unterminated string");
      const c = src[i];
      if (c === "'") {
        if (!multiline) return src.slice(start, i++);
        if (src.startsWith("'''", i)) {
          let run = 3;
          while (src[i + run] === "'") run++;
          if (run > 5) fail("too many quotes at the end of a string");
          const text = src.slice(start, i + run - 3);
          i += run;
          return text;
        }
      } else if (c === "\n") {
        if (!multiline) fail("newline in string");
      } else if (illegal(c)) fail("control character in string");
      i++;
    }
  }

  function string(quote) {
    const triple = src.startsWith(quote.repeat(3), i);
    i += triple ? 3 : 1;
    if (triple && src[i] === "\n") i++;
    return quote === '"' ? basicString(triple) : literalString(triple);
  }

  function key() {
    ws();
    const c = src[i];
    if (c === '"' || c === "'") {
      i++;
      return c === '"' ? basicString(false) : literalString(false);
    }
    const start = i;
    while (i < src.length && BARE.test(src[i])) i++;
    if (i === start) fail("invalid initial character for a key part");
    return src.slice(start, i);
  }

  function dottedKey() {
    const parts = [key()];
    ws();
    while (src[i] === ".") {
      i++;
      parts.push(key());
      ws();
    }
    return parts;
  }

  function checked(v, at) {
    if (v >= 2n ** 63n || v < -(2n ** 63n)) fail("integer out of range", at);
    return v;
  }

  function number() {
    const rest = src.slice(i, i + 80);
    if (DATEISH.test(rest)) fail("dates and times are not supported");
    let m = HEX.exec(rest) || OCT.exec(rest) || BIN.exec(rest);
    if (m) {
      i += m[0].length;
      return checked(BigInt(m[0].replaceAll("_", "")), i - m[0].length);
    }
    m = SPECIAL.exec(rest);
    if (m) {
      i += m[0].length;
      const sign = m[0][0] === "-" ? -1 : 1;
      return m[0].endsWith("nan") ? NaN : sign * Infinity;
    }
    m = FLOAT.exec(rest);
    if (m && /[.eE]/.test(m[0])) {
      i += m[0].length;
      return Number(m[0].replaceAll("_", ""));
    }
    m = DEC.exec(rest);
    if (m) {
      i += m[0].length;
      return checked(BigInt(m[0].replaceAll("_", "").replace(/^\+/, "")), i - m[0].length);
    }
    return fail("invalid value");
  }

  function value() {
    const c = src[i];
    if (c === '"' || c === "'") return string(c);
    if (c === "[") return array();
    if (c === "{") return inlineTable();
    if (src.startsWith("true", i)) {
      i += 4;
      return true;
    }
    if (src.startsWith("false", i)) {
      i += 5;
      return false;
    }
    return number();
  }

  function array() {
    i++;
    const out = [];
    wsNewlinesComments();
    if (src[i] === "]") {
      i++;
      return out;
    }
    for (;;) {
      out.push(value());
      wsNewlinesComments();
      if (src[i] === ",") {
        i++;
        wsNewlinesComments();
        if (src[i] === "]") {
          i++;
          return out;
        }
      } else if (src[i] === "]") {
        i++;
        return out;
      } else fail("unclosed array");
    }
  }

  function inlineTable() {
    i++;
    const table = newTable();
    const flags = new Flags();
    ws();
    if (src[i] === "}") {
      i++;
      return table;
    }
    for (;;) {
      const path = dottedKey();
      if (src[i] !== "=") fail("expected '=' after a key");
      i++;
      ws();
      const v = value();
      const stem = path[path.length - 1];
      if (flags.is(path, FROZEN)) fail("duplicate inline table key");
      const parent = nest(table, path.slice(0, -1), false, fail);
      if (stem in parent) fail("duplicate inline table key");
      if (isTable(v) || Array.isArray(v)) flags.set(path, FROZEN, true);
      parent[stem] = v;
      ws();
      if (src[i] === "}") {
        i++;
        return table;
      }
      if (src[i] !== ",") fail("unclosed inline table");
      i++;
      ws();
    }
  }

  const root = newTable();
  const flags = new Flags();
  let header = [];

  function keyValue() {
    const path = dottedKey();
    if (src[i] !== "=") fail("expected '=' after a key");
    i++;
    ws();
    const v = value();
    const stem = path[path.length - 1];
    for (let n = 1; n < path.length; n++) {
      const prefix = header.concat(path.slice(0, n));
      if (flags.is(prefix, EXPLICIT)) fail("cannot redefine an existing table");
      flags.addPending(prefix, EXPLICIT);
    }
    const parentKey = header.concat(path.slice(0, -1));
    if (flags.is(parentKey, FROZEN)) fail("cannot mutate an immutable table");
    const parent = nest(root, parentKey, true, fail);
    if (stem in parent) fail("cannot overwrite a value");
    if (isTable(v) || Array.isArray(v)) flags.set(header.concat(path), FROZEN, true);
    parent[stem] = v;
  }

  function endOfStatement() {
    ws();
    comment();
    if (i < src.length && src[i] !== "\n") fail("expected a newline or end of document after a statement");
  }

  for (;;) {
    ws();
    if (i >= src.length) break;
    const c = src[i];
    if (c === "\n") {
      i++;
      continue;
    }
    if (c === "#") {
      comment();
      continue;
    }
    if (c === "[") {
      flags.finalize();
      const isArray = src[i + 1] === "[";
      i += isArray ? 2 : 1;
      const path = dottedKey();
      const close = isArray ? "]]" : "]";
      if (!src.startsWith(close, i)) fail("expected the end of a table header");
      i += close.length;
      if (isArray) {
        if (flags.is(path, FROZEN)) fail("cannot append to a static array");
        flags.unsetAll(path);
        flags.set(path, EXPLICIT, false);
        const parent = nest(root, path.slice(0, -1), true, fail);
        const stem = path[path.length - 1];
        if (stem in parent) {
          if (!Array.isArray(parent[stem])) fail("cannot append to a value that is not an array");
          parent[stem].push(newTable());
        } else parent[stem] = [newTable()];
      } else {
        if (flags.is(path, FROZEN) || flags.is(path, EXPLICIT)) fail("cannot declare a table twice");
        flags.set(path, EXPLICIT, false);
        nest(root, path, true, fail);
      }
      header = path;
    } else keyValue();
    endOfStatement();
  }
  return root;
}

// A canonical text form, used to compare results with other parsers.
function canonical(v) {
  if (typeof v === "string") return `s:${Buffer.from(v, "utf8").toString("hex")}`;
  if (typeof v === "bigint") return `i:${v}`;
  if (typeof v === "boolean") return `b:${v}`;
  if (typeof v === "number") {
    if (Number.isNaN(v)) return "f:nan";
    const buf = Buffer.alloc(8);
    buf.writeDoubleBE(v);
    return `f:${buf.toString("hex")}`;
  }
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  const keys = Object.keys(v).sort();
  return `{${keys.map((k) => `${Buffer.from(k, "utf8").toString("hex")}=${canonical(v[k])}`).join(",")}}`;
}

function toJSON(v) {
  if (typeof v === "bigint") return { type: "integer", value: String(v) };
  if (typeof v === "number") return { type: "float", value: Object.is(v, -0) ? "-0" : String(v) };
  if (typeof v === "string") return { type: "string", value: v };
  if (typeof v === "boolean") return { type: "bool", value: String(v) };
  if (Array.isArray(v)) return v.map(toJSON);
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toJSON(x)]));
}

function main(argv) {
  const fs = require("node:fs");
  const [file, ...extra] = argv;
  if (extra.length) {
    console.error("usage: tomlparse.js [FILE]");
    return 2;
  }
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(fs.readFileSync(file && file !== "-" ? file : 0));
  } catch (e) {
    console.error(`tomlparse: ${e.message}`);
    return 2;
  }
  try {
    console.log(JSON.stringify(toJSON(parse(text)), null, 2));
  } catch (e) {
    if (!(e instanceof TomlError)) throw e;
    console.error(`tomlparse: ${e.message}`);
    return 1;
  }
  return 0;
}

module.exports = { parse, canonical, toJSON, TomlError };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
