#!/usr/bin/env node
"use strict";
/**
 * A strict JSON parser that tells you where it went wrong.
 *
 * `parse(text, options)` accepts exactly the JSON grammar (RFC 8259) and throws
 * a `JsonParseError` carrying `line`, `column` and `offset` for anything else.
 * Options:
 *   comments:       allow // and /* *\/ comments (JSONC)
 *   trailingCommas: allow a comma before ] or }
 *   maxDepth:       nesting limit (default 512), so deep input can't overflow the stack
 *   reviver:        same meaning as JSON.parse's second argument
 *
 * Objects are plain objects; "__proto__" is stored as an ordinary own key.
 * Duplicate keys keep the last value, as JSON.parse does. No dependencies.
 */

class JsonParseError extends Error {
  constructor(message, offset, line, column) {
    super(`${message} at line ${line}, column ${column}`);
    this.name = "JsonParseError";
    this.offset = offset;
    this.line = line;
    this.column = column;
  }
}

const ESCAPES = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };

function locate(text, offset) {
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < offset && i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 10 || (c === 13 && text.charCodeAt(i + 1) !== 10)) {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, column: offset - lineStart + 1 };
}

function setOwn(obj, key, value) {
  Object.defineProperty(obj, key, { value, writable: true, enumerable: true, configurable: true });
}

function parse(text, options = {}) {
  if (typeof text !== "string") throw new TypeError("parse expects a string");
  const comments = !!options.comments;
  const trailingCommas = !!options.trailingCommas;
  const maxDepth = options.maxDepth === undefined ? 512 : options.maxDepth;
  const reviver = options.reviver;
  if (reviver !== undefined && typeof reviver !== "function") throw new TypeError("reviver must be a function");
  let pos = 0;

  function fail(message, at = pos) {
    const { line, column } = locate(text, at);
    throw new JsonParseError(message, at, line, column);
  }

  function describe() {
    if (pos >= text.length) return "end of input";
    const ch = String.fromCodePoint(text.codePointAt(pos));
    return JSON.stringify(ch);
  }

  function skip() {
    for (;;) {
      const c = text[pos];
      if (c === " " || c === "\t" || c === "\n" || c === "\r") {
        pos++;
      } else if (comments && c === "/" && text[pos + 1] === "/") {
        pos += 2;
        while (pos < text.length && text[pos] !== "\n" && text[pos] !== "\r") pos++;
      } else if (comments && c === "/" && text[pos + 1] === "*") {
        const start = pos;
        const end = text.indexOf("*/", pos + 2);
        if (end < 0) fail("unterminated comment", start);
        pos = end + 2;
      } else {
        return;
      }
    }
  }

  function parseString() {
    const start = pos;
    pos++; // opening quote
    let out = "";
    let chunk = pos;
    for (;;) {
      if (pos >= text.length) fail("unterminated string", start);
      const c = text.charCodeAt(pos);
      if (c === 34) {
        out += text.slice(chunk, pos);
        pos++;
        return out;
      }
      if (c < 0x20) fail(`control character ${JSON.stringify(text[pos])} in string (use an escape)`);
      if (c === 92) {
        out += text.slice(chunk, pos);
        const e = text[pos + 1];
        if (e === undefined) fail("unterminated string", start);
        if (e === "u") {
          const hex = text.slice(pos + 2, pos + 6);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail("invalid \\u escape", pos);
          out += String.fromCharCode(parseInt(hex, 16));
          pos += 6;
        } else if (Object.prototype.hasOwnProperty.call(ESCAPES, e)) {
          out += ESCAPES[e];
          pos += 2;
        } else {
          fail(`invalid escape \\${e}`, pos);
        }
        chunk = pos;
      } else {
        pos++;
      }
    }
  }

  function parseNumber() {
    const m = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
    m.lastIndex = pos;
    const hit = m.exec(text);
    if (!hit) {
      // Work out what was wrong for a better message.
      let p = pos;
      if (text[p] === "-") p++;
      if (!/[0-9]/.test(text[p] || "")) fail("expected a digit", p);
      fail("invalid number");
    }
    const end = pos + hit[0].length;
    const next = text[end];
    if (next !== undefined && /[0-9.eE+\-]/.test(next)) {
      if (hit[0] === "0" || hit[0] === "-0") {
        if (/[0-9]/.test(next)) fail("leading zeros are not allowed", end);
      }
      if (next === "." ) fail("expected a digit after the decimal point", end + 1);
      if (next === "e" || next === "E") fail("expected a digit in the exponent", end + 1 + (/[+-]/.test(text[end + 1] || "") ? 1 : 0));
      fail("invalid number", end);
    }
    pos = end;
    return Number(hit[0]);
  }

  function parseValue(depth) {
    skip();
    if (pos >= text.length) fail("unexpected end of input");
    const c = text[pos];
    if (c === "{") return parseObject(depth + 1);
    if (c === "[") return parseArray(depth + 1);
    if (c === '"') return parseString();
    if (c === "-" || (c >= "0" && c <= "9")) return parseNumber();
    for (const [word, value] of [["true", true], ["false", false], ["null", null]]) {
      if (text.startsWith(word, pos)) {
        const after = text[pos + word.length];
        if (after !== undefined && /[A-Za-z0-9_$]/.test(after)) break;
        pos += word.length;
        return value;
      }
    }
    return fail(`unexpected ${describe()}`);
  }

  function parseArray(depth) {
    if (depth > maxDepth) fail(`nesting deeper than ${maxDepth}`);
    const out = [];
    pos++; // [
    skip();
    if (text[pos] === "]") {
      pos++;
      return out;
    }
    for (;;) {
      out.push(parseValue(depth));
      skip();
      if (text[pos] === ",") {
        pos++;
        skip();
        if (text[pos] === "]") {
          if (!trailingCommas) fail("trailing comma");
          pos++;
          return out;
        }
      } else if (text[pos] === "]") {
        pos++;
        return out;
      } else {
        fail(`expected , or ] but found ${describe()}`);
      }
    }
  }

  function parseObject(depth) {
    if (depth > maxDepth) fail(`nesting deeper than ${maxDepth}`);
    const out = {};
    pos++; // {
    skip();
    if (text[pos] === "}") {
      pos++;
      return out;
    }
    for (;;) {
      skip();
      if (text[pos] !== '"') fail(`expected a string key but found ${describe()}`);
      const key = parseString();
      skip();
      if (text[pos] !== ":") fail(`expected : but found ${describe()}`);
      pos++;
      setOwn(out, key, parseValue(depth));
      skip();
      if (text[pos] === ",") {
        pos++;
        skip();
        if (text[pos] === "}") {
          if (!trailingCommas) fail("trailing comma");
          pos++;
          return out;
        }
      } else if (text[pos] === "}") {
        pos++;
        return out;
      } else {
        fail(`expected , or } but found ${describe()}`);
      }
    }
  }

  if (text.charCodeAt(0) === 0xfeff) pos = 1; // tolerate a byte-order mark
  const value = parseValue(0);
  skip();
  if (pos < text.length) fail(`unexpected ${describe()} after the value`);
  if (!reviver) return value;
  return revive({ "": value }, "", reviver);
}

function revive(holder, key, reviver) {
  const val = holder[key];
  if (val !== null && typeof val === "object") {
    for (const k of Object.keys(val)) {
      const next = revive(val, k, reviver);
      if (next === undefined) delete val[k];
      else setOwn(val, k, next);
    }
  }
  return reviver.call(holder, key, val);
}

function main(argv) {
  const fs = require("node:fs");
  const flags = { comments: false, trailingCommas: false };
  const files = [];
  for (const a of argv) {
    if (a === "--comments") flags.comments = true;
    else if (a === "--trailing-commas") flags.trailingCommas = true;
    else if (a === "--relaxed") flags.comments = flags.trailingCommas = true;
    else if (a === "-h" || a === "--help") {
      console.log("usage: jsonparse.js [--comments] [--trailing-commas] [--relaxed] [FILE]\nChecks that FILE (or stdin) is valid JSON and prints it compactly.\nExit 0 valid, 1 invalid, 2 usage or unreadable file.");
      return 0;
    } else if (a.startsWith("-") && a !== "-") {
      console.error(`jsonparse: unknown option ${a}`);
      return 2;
    } else files.push(a);
  }
  if (files.length > 1) {
    console.error("jsonparse: at most one file");
    return 2;
  }
  let text;
  try {
    const buf = files.length === 0 || files[0] === "-" ? fs.readFileSync(0) : fs.readFileSync(files[0]);
    text = buf.toString("utf8");
  } catch (err) {
    console.error(`jsonparse: ${err.code === "ENOENT" ? "no such file" : err.message}`);
    return 2;
  }
  try {
    console.log(JSON.stringify(parse(text, flags)));
    return 0;
  } catch (err) {
    if (!(err instanceof JsonParseError)) throw err;
    console.error(`jsonparse: ${err.message}`);
    return 1;
  }
}

module.exports = { parse, JsonParseError };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
