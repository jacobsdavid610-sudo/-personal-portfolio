#!/usr/bin/env node
"use strict";
// A small regular-expression engine that runs a Thompson NFA, so matching
// takes time proportional to text length times pattern size no matter what the
// pattern looks like: there is no backtracking, hence no catastrophic case like
// (a*)*b. Supports literals, ., [classes], \d \w \s (and \D \W \S), | ( ) (no
// captures), * + ? {m} {m,} {m,n}, and ^ $ anchors. No dependencies.

const fs = require("node:fs");

const USAGE = `usage: nfaregex.js [-i] [-x] [-o] PATTERN [FILE]

Prints the lines of FILE (or stdin) that match PATTERN.
  -i  ignore case
  -x  the whole line must match
  -o  print only the matched part (leftmost, longest) of each matching line
Exit 0 if any line matched, 1 if none, 2 for a bad pattern or usage error.`;

class RegexError extends Error {
  constructor(message, pos) {
    super(`${message} at position ${pos}`);
    this.pos = pos;
  }
}

const MAX_STATES = 20000;

// --- parsing -----------------------------------------------------------------

const CLASS_ESCAPES = {
  d: [["0", "9"]],
  w: [["a", "z"], ["A", "Z"], ["0", "9"], ["_", "_"]],
  // The same set JavaScript's \s uses.
  s: [
    ["\t", "\r"],
    [" ", " "],
    [" ", " "],
    [" ", " "],
    [" ", " "],
    [" ", " "],
    [" ", " "],
    [" ", " "],
    ["　", "　"],
    ["﻿", "﻿"],
  ],
};
const SIMPLE_ESCAPES = { n: "\n", t: "\t", r: "\r", f: "\f", v: "\v", 0: "\0" };

function parse(pattern) {
  const chars = Array.from(pattern);
  let i = 0;
  const peek = () => chars[i];
  const eof = () => i >= chars.length;

  function parseAlt() {
    const branches = [parseCat()];
    while (peek() === "|") {
      i++;
      branches.push(parseCat());
    }
    return branches.length === 1 ? branches[0] : { type: "alt", branches };
  }

  function parseCat() {
    const parts = [];
    while (!eof() && peek() !== "|" && peek() !== ")") parts.push(parseQuantified());
    return parts.length === 1 ? parts[0] : { type: "cat", parts };
  }

  function parseQuantified() {
    const start = i;
    let node = parseAtom();
    let quantified = false;
    for (;;) {
      const c = peek();
      let min;
      let max;
      if (c === "*") [min, max] = [0, Infinity];
      else if (c === "+") [min, max] = [1, Infinity];
      else if (c === "?") [min, max] = [0, 1];
      else if (c === "{" && /^\{\d+(,\d*)?\}/.test(chars.slice(i).join(""))) {
        const m = /^\{(\d+)(,(\d*))?\}/.exec(chars.slice(i).join(""));
        min = Number(m[1]);
        max = m[2] === undefined ? min : m[3] === "" ? Infinity : Number(m[3]);
        if (max < min) throw new RegexError("numbers out of order in {} quantifier", i);
        if (min > 1000 || (max !== Infinity && max > 1000)) throw new RegexError("repeat count too large", i);
        i += m[0].length - 1;
      } else break;
      if (quantified) throw new RegexError("nothing to repeat", i);
      if (node.type === "bol" || node.type === "eol") throw new RegexError("nothing to repeat", start);
      i++;
      if (peek() === "?") throw new RegexError("lazy quantifiers are not supported", i);
      node = { type: "repeat", node, min, max };
      quantified = true;
    }
    return node;
  }

  function parseEscape(inClass) {
    // Called with `i` just past the backslash.
    if (eof()) throw new RegexError("pattern ends with a backslash", i);
    const c = chars[i++];
    if (CLASS_ESCAPES[c]) return { set: { ranges: CLASS_ESCAPES[c], negated: false } };
    const lower = c.toLowerCase();
    if (c !== lower && CLASS_ESCAPES[lower]) return { set: { ranges: CLASS_ESCAPES[lower], negated: true } };
    if (/[bBkpPuxc1-9]/.test(c) && !(inClass && c === "b")) {
      throw new RegexError(`unsupported escape \\${c}`, i - 1);
    }
    if (inClass && c === "b") return { ch: "\b" };
    return { ch: Object.prototype.hasOwnProperty.call(SIMPLE_ESCAPES, c) ? SIMPLE_ESCAPES[c] : c };
  }

  function parseClass() {
    const open = i - 1;
    let negated = false;
    if (peek() === "^") {
      negated = true;
      i++;
    }
    const ranges = [];
    const sets = [];
    for (;;) {
      if (eof()) throw new RegexError("unterminated character class", open);
      let c = chars[i++];
      if (c === "]") break; // "[]" is an empty class, as in JS
      let lo;
      if (c === "\\") {
        const e = parseEscape(true);
        if (e.set) {
          sets.push(e.set);
          continue;
        }
        lo = e.ch;
      } else lo = c;
      if (peek() === "-" && chars[i + 1] !== undefined && chars[i + 1] !== "]") {
        i++;
        let hi = chars[i++];
        if (hi === "\\") {
          const e = parseEscape(true);
          if (e.set) throw new RegexError("invalid character class range", i);
          hi = e.ch;
        }
        if (hi.codePointAt(0) < lo.codePointAt(0)) throw new RegexError("range out of order in character class", i);
        ranges.push([lo, hi]);
      } else ranges.push([lo, lo]);
    }
    return { type: "set", ranges, sets, negated };
  }

  function parseAtom() {
    const c = chars[i++];
    switch (c) {
      case "(": {
        if (peek() === "?") {
          if (chars[i + 1] === ":") i += 2;
          else throw new RegexError("unsupported group syntax", i);
        }
        const inner = parseAlt();
        if (peek() !== ")") throw new RegexError("missing )", i);
        i++;
        return { type: "group", node: inner };
      }
      case ")":
        throw new RegexError("unmatched )", i - 1);
      case "*":
      case "+":
      case "?":
        throw new RegexError("nothing to repeat", i - 1);
      case "{":
        if (/^\d+(,\d*)?\}/.test(chars.slice(i).join(""))) throw new RegexError("nothing to repeat", i - 1);
        return { type: "char", ch: "{" };
      case ".":
        return { type: "any" };
      case "^":
        return { type: "bol" };
      case "$":
        return { type: "eol" };
      case "[":
        return parseClass();
      case "\\": {
        const e = parseEscape(false);
        if (e.set) return { type: "set", ranges: [], sets: [e.set], negated: false };
        return { type: "char", ch: e.ch };
      }
      default:
        return { type: "char", ch: c };
    }
  }

  const ast = parseAlt();
  if (!eof()) throw new RegexError(peek() === ")" ? "unmatched )" : "unexpected character", i);
  return ast;
}

// --- compiling to an NFA -----------------------------------------------------

function inRanges(ranges, cp) {
  return ranges.some(([lo, hi]) => cp >= lo.codePointAt(0) && cp <= hi.codePointAt(0));
}

// Single-code-point case variants of a code point. Never maps a non-ASCII
// character to an ASCII one (so the Kelvin sign doesn't match /k/i), which is
// what JavaScript's canonicalisation rules say.
function caseVariants(cp) {
  const ch = String.fromCodePoint(cp);
  const out = [];
  for (const alt of [ch.toLowerCase(), ch.toUpperCase()]) {
    if (alt === ch || Array.from(alt).length !== 1) continue;
    const acp = alt.codePointAt(0);
    if (cp >= 128 && acp < 128) continue;
    out.push(acp);
  }
  return out;
}

function makeMatcher(node, ignoreCase) {
  // Does the (un-negated) pattern node accept this code point?
  const positive = (cp) => {
    switch (node.type) {
      case "char":
        return cp === node.ch.codePointAt(0);
      case "any":
        return cp !== 10 && cp !== 13 && cp !== 0x2028 && cp !== 0x2029;
      default:
        return inRanges(node.ranges, cp) || node.sets.some((s) => inRanges(s.ranges, cp) !== s.negated);
    }
  };
  const fold = ignoreCase && node.type !== "any";
  return (cp) => {
    // Fold case before negating: [^a] under /i must reject "A" too.
    let hit = positive(cp);
    if (!hit && fold) hit = caseVariants(cp).some(positive);
    return node.type === "set" && node.negated ? !hit : hit;
  };
}

function compile(ast, ignoreCase) {
  const states = []; // {t:"char", match, out} | {t:"split", out, out1} | {t:"bol"|"eol", out} | {t:"match"}
  const add = (s) => {
    if (states.length >= MAX_STATES) throw new RegexError("pattern too large", 0);
    states.push(s);
    return states.length - 1;
  };
  const matchState = add({ t: "match" });

  // build(node, next) returns the entry state of a machine for `node` that continues to `next`.
  function build(node, next) {
    switch (node.type) {
      case "char":
      case "any":
      case "set":
        return add({ t: "char", match: makeMatcher(node, ignoreCase), out: next });
      case "bol":
      case "eol":
        return add({ t: node.type, out: next });
      case "group":
        return build(node.node, next);
      case "cat": {
        let n = next;
        for (let k = node.parts.length - 1; k >= 0; k--) n = build(node.parts[k], n);
        return n;
      }
      case "alt": {
        const entries = node.branches.map((b) => build(b, next));
        let n = entries[entries.length - 1];
        for (let k = entries.length - 2; k >= 0; k--) n = add({ t: "split", out: entries[k], out1: n });
        return n;
      }
      case "repeat": {
        const { min, max } = node;
        let n = next;
        if (max === Infinity) {
          const loop = add({ t: "split", out: -1, out1: next });
          states[loop].out = build(node.node, loop);
          n = loop;
        } else {
          // (max - min) optional copies, nested so each one needs the one before it.
          for (let k = 0; k < max - min; k++) n = add({ t: "split", out: build(node.node, n), out1: next });
        }
        for (let k = 0; k < min; k++) n = build(node.node, n);
        return n;
      }
      default:
        throw new Error(`unknown node ${node.type}`);
    }
  }
  return { states, start: build(ast, matchState), matchState };
}

// --- running the NFA ---------------------------------------------------------

class Regex {
  constructor(pattern, { ignoreCase = false } = {}) {
    this.source = pattern;
    this.ignoreCase = ignoreCase;
    const nfa = compile(parse(pattern), ignoreCase);
    this._states = nfa.states;
    this._start = nfa.start;
    this._mark = new Int32Array(nfa.states.length).fill(-1);
    this._gen = 0;
  }

  // Add `s` and everything reachable without consuming a character.
  _close(list, s, atStart, atEnd) {
    const states = this._states;
    const stack = [s];
    while (stack.length) {
      const k = stack.pop();
      if (this._mark[k] === this._gen) continue;
      this._mark[k] = this._gen;
      const st = states[k];
      if (st.t === "split") stack.push(st.out1, st.out);
      else if (st.t === "bol") {
        if (atStart) stack.push(st.out);
      } else if (st.t === "eol") {
        if (atEnd) stack.push(st.out);
      } else list.push(k);
    }
  }

  // Run from `from` (a code point index). `anchored`: only start there. Returns the
  // end index of the longest match, or -1. With `anywhere`, a new thread starts at
  // every position and the first match found ends the search (used by test()).
  _run(cps, from, { anywhere = false, mustEnd = false } = {}) {
    const states = this._states;
    const n = cps.length;
    let cur = [];
    let best = -1;
    for (let pos = from; ; pos++) {
      this._gen++;
      const next = [];
      // Existing threads were added to `next` of the previous step; re-close them here
      // so the end-of-input assertion sees the right position.
      const atStart = pos === 0;
      const atEnd = pos === n;
      const seeds = cur;
      cur = [];
      for (const k of seeds) this._close(cur, k, atStart, atEnd);
      if (anywhere || pos === from) this._close(cur, this._start, atStart, atEnd);
      for (const k of cur) {
        if (states[k].t === "match") {
          if (!mustEnd || atEnd) best = pos;
          if (anywhere) return best;
        }
      }
      if (pos >= n || cur.length === 0 && !anywhere) break;
      const cp = cps[pos];
      for (const k of cur) {
        const st = states[k];
        if (st.t === "char" && st.match(cp)) next.push(st.out);
      }
      cur = next;
    }
    return best;
  }

  _codePoints(text) {
    return Array.from(String(text), (c) => c.codePointAt(0));
  }

  // Does the pattern match anywhere in `text`?
  test(text) {
    return this._run(this._codePoints(text), 0, { anywhere: true }) >= 0;
  }

  // Does it match the whole of `text`?
  fullMatch(text) {
    const cps = this._codePoints(text);
    return this._run(cps, 0, { mustEnd: true }) === cps.length;
  }

  // Leftmost, longest match as { index, length } in UTF-16 code units, or null.
  find(text) {
    const cps = this._codePoints(text);
    const offsets = [0];
    for (const cp of cps) offsets.push(offsets[offsets.length - 1] + (cp > 0xffff ? 2 : 1));
    for (let from = 0; from <= cps.length; from++) {
      const end = this._run(cps, from);
      if (end >= 0) return { index: offsets[from], length: offsets[end] - offsets[from] };
    }
    return null;
  }
}

function main(argv) {
  const opts = { i: false, x: false, o: false };
  const rest = [];
  for (const a of argv) {
    if (/^-[ixo]+$/.test(a)) for (const f of a.slice(1)) opts[f] = true;
    else if (a === "-h" || a === "--help") {
      console.log(USAGE);
      return 0;
    } else rest.push(a);
  }
  if (rest.length < 1 || rest.length > 2) {
    console.error(USAGE);
    return 2;
  }
  let re;
  try {
    re = new Regex(rest[0], { ignoreCase: opts.i });
  } catch (err) {
    if (!(err instanceof RegexError)) throw err;
    console.error(`nfaregex: ${err.message}`);
    return 2;
  }
  let text;
  try {
    text = fs.readFileSync(rest[1] === undefined || rest[1] === "-" ? 0 : rest[1], "utf8");
  } catch (err) {
    console.error(`nfaregex: ${err.message}`);
    return 2;
  }
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === "") lines.pop();
  let any = false;
  for (const line of lines) {
    if (opts.x ? !re.fullMatch(line) : !re.test(line)) continue;
    any = true;
    if (opts.o) {
      const m = re.find(line);
      console.log(line.slice(m.index, m.index + m.length));
    } else console.log(line);
  }
  return any ? 0 : 1;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { Regex, RegexError, parse };
