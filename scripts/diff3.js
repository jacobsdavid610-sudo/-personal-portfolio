#!/usr/bin/env node
"use strict";
// Three-way line merge, like `git merge-file`. Given a common ancestor (base)
// and two edited versions (ours, theirs), keep every change that doesn't
// collide and wrap the ones that do in conflict markers. No dependencies.

const fs = require("node:fs");

const USAGE = `usage: diff3.js [--ours-label L] [--theirs-label L] OURS BASE THEIRS

Merges the changes from BASE to THEIRS into OURS and prints the result.
Overlapping changes are written between <<<<<<<, ======= and >>>>>>> markers.
Exit 0 for a clean merge, 1 if there were conflicts, 2 for a usage or read error.`;

// Matching line pairs [i, j] of a longest common subsequence of a and b.
function lcsPairs(a, b) {
  const n = a.length;
  const m = b.length;
  // Trim the common head and tail first; most edits leave both untouched.
  let head = 0;
  while (head < n && head < m && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < n - head && tail < m - head && a[n - 1 - tail] === b[m - 1 - tail]) tail++;
  const pairs = [];
  for (let i = 0; i < head; i++) pairs.push([i, i]);

  const an = n - head - tail;
  const bm = m - head - tail;
  if (an > 0 && bm > 0) {
    // len[i][j] = LCS length of a[head+i..] and b[head+j..]
    const width = bm + 1;
    const len = new Uint32Array((an + 1) * width);
    for (let i = an - 1; i >= 0; i--) {
      for (let j = bm - 1; j >= 0; j--) {
        len[i * width + j] =
          a[head + i] === b[head + j]
            ? len[(i + 1) * width + j + 1] + 1
            : Math.max(len[(i + 1) * width + j], len[i * width + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < an && j < bm) {
      if (a[head + i] === b[head + j]) {
        pairs.push([head + i, head + j]);
        i++;
        j++;
      } else if (len[(i + 1) * width + j] >= len[i * width + j + 1]) i++;
      else j++;
    }
  }
  for (let k = tail; k > 0; k--) pairs.push([n - k, m - k]);
  return pairs;
}

const same = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);

// Merge arrays of lines. Returns an array of chunks, each either
// { ok: [...lines] } or { conflict: { ours, base, theirs } }.
function merge3(base, ours, theirs) {
  const toOurs = new Map(lcsPairs(base, ours));
  const toTheirs = new Map(lcsPairs(base, theirs));
  // Base lines both sides kept are the anchors the merge is built around.
  const anchors = [];
  for (let i = 0; i < base.length; i++) {
    if (toOurs.has(i) && toTheirs.has(i)) anchors.push([i, toOurs.get(i), toTheirs.get(i)]);
  }
  anchors.push([base.length, ours.length, theirs.length]); // sentinel past the end

  const chunks = [];
  const emit = (lines) => {
    if (!lines.length) return;
    const last = chunks[chunks.length - 1];
    if (last && last.ok) last.ok.push(...lines);
    else chunks.push({ ok: [...lines] });
  };
  let b = 0;
  let o = 0;
  let t = 0;
  for (const [bi, oi, ti] of anchors) {
    const B = base.slice(b, bi);
    const O = ours.slice(o, oi);
    const T = theirs.slice(t, ti);
    if (same(O, B)) emit(T);
    else if (same(T, B) || same(O, T)) emit(O);
    else chunks.push({ conflict: { ours: O, base: B, theirs: T } });
    if (bi < base.length) emit([base[bi]]);
    b = bi + 1;
    o = oi + 1;
    t = ti + 1;
  }
  return chunks;
}

// Split into lines that keep their terminators, so nothing is lost on output.
function splitLines(text) {
  return text.match(/[^\n]*\n|[^\n]+/g) || [];
}

function mergeText(base, ours, theirs, opts = {}) {
  const oursLabel = opts.oursLabel ?? "ours";
  const theirsLabel = opts.theirsLabel ?? "theirs";
  const chunks = merge3(splitLines(base), splitLines(ours), splitLines(theirs));
  let text = "";
  let conflicts = 0;
  const block = (lines) => {
    const s = lines.join("");
    return s === "" || s.endsWith("\n") ? s : s + "\n"; // markers must start a line
  };
  for (const c of chunks) {
    if (c.ok) text += c.ok.join("");
    else {
      conflicts++;
      text += `<<<<<<< ${oursLabel}\n${block(c.conflict.ours)}=======\n${block(c.conflict.theirs)}>>>>>>> ${theirsLabel}\n`;
    }
  }
  return { text, conflicts };
}

function main(argv) {
  const files = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--ours-label" || a === "--theirs-label") {
      if (i + 1 >= argv.length) {
        console.error(`diff3: ${a} needs a value\n` + USAGE);
        return 2;
      }
      opts[a === "--ours-label" ? "oursLabel" : "theirsLabel"] = argv[++i];
    } else if (a === "-h" || a === "--help") {
      console.log(USAGE);
      return 0;
    } else if (a.startsWith("-") && a !== "-") {
      console.error(`diff3: unknown option ${a}\n` + USAGE);
      return 2;
    } else files.push(a);
  }
  if (files.length !== 3) {
    console.error(USAGE);
    return 2;
  }
  let texts;
  try {
    texts = files.map((f) => fs.readFileSync(f, "utf8"));
  } catch (err) {
    console.error(`diff3: ${err.message}`);
    return 2;
  }
  const [ours, base, theirs] = texts;
  const { text, conflicts } = mergeText(base, ours, theirs, opts);
  process.stdout.write(text);
  return conflicts ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { merge3, mergeText, lcsPairs, splitLines };
