const test = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { merge3, mergeText, lcsPairs, splitLines } = require("../scripts/diff3.js");

const CLI = path.join(__dirname, "..", "scripts", "diff3.js");

function run(args) {
  const r = spawnSync(process.execPath, [CLI, ...args]);
  return { code: r.status, out: r.stdout.toString().replace(/\r\n/g, "\n"), err: r.stderr.toString() };
}

function rng(seed) {
  let s = seed;
  return (n) => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return (s >>> 8) % n;
  };
}

const lines = (...xs) => xs.map((x) => x + "\n").join("");
const merged = (b, o, t) => mergeText(b, o, t);

// --- helpers ---

test("splitLines keeps terminators, including a missing final one", () => {
  assert.deepStrictEqual(splitLines("a\nb\n"), ["a\n", "b\n"]);
  assert.deepStrictEqual(splitLines("a\nb"), ["a\n", "b"]);
  assert.deepStrictEqual(splitLines(""), []);
  assert.deepStrictEqual(splitLines("\n\n"), ["\n", "\n"]);
  assert.strictEqual(splitLines("x\r\ny\r\n").join(""), "x\r\ny\r\n");
});

test("lcsPairs finds a longest common subsequence", () => {
  assert.deepStrictEqual(lcsPairs(["a", "b", "c"], ["a", "c"]), [[0, 0], [2, 1]]);
  assert.deepStrictEqual(lcsPairs([], ["a"]), []);
  assert.deepStrictEqual(lcsPairs(["a"], ["b"]), []);
  assert.deepStrictEqual(lcsPairs(["x", "y"], ["x", "y"]), [[0, 0], [1, 1]]);
});

test("lcsPairs matches a brute-force LCS length on random inputs", () => {
  const r = rng(1);
  const lcsLen = (a, b) => {
    const t = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
    for (let i = 1; i <= a.length; i++)
      for (let j = 1; j <= b.length; j++)
        t[i][j] = a[i - 1] === b[j - 1] ? t[i - 1][j - 1] + 1 : Math.max(t[i - 1][j], t[i][j - 1]);
    return t[a.length][b.length];
  };
  for (let k = 0; k < 300; k++) {
    const a = Array.from({ length: r(12) }, () => "abc"[r(3)]);
    const b = Array.from({ length: r(12) }, () => "abc"[r(3)]);
    const pairs = lcsPairs(a, b);
    assert.strictEqual(pairs.length, lcsLen(a, b), `${a} / ${b}`);
    for (let p = 0; p < pairs.length; p++) {
      assert.strictEqual(a[pairs[p][0]], b[pairs[p][1]]);
      if (p) assert.ok(pairs[p][0] > pairs[p - 1][0] && pairs[p][1] > pairs[p - 1][1]);
    }
  }
});

// --- merging ---

test("non-overlapping edits from both sides combine", () => {
  const base = lines("a", "b", "c", "d", "e");
  const ours = lines("a", "B", "c", "d", "e");
  const theirs = lines("a", "b", "c", "d", "E");
  assert.deepStrictEqual(merged(base, ours, theirs), { text: lines("a", "B", "c", "d", "E"), conflicts: 0 });
});

test("an unchanged side takes the other side's change, in either order", () => {
  const base = lines("a", "b", "c");
  const edited = lines("a", "b", "x", "c");
  assert.strictEqual(merged(base, base, edited).text, edited);
  assert.strictEqual(merged(base, edited, base).text, edited);
  assert.strictEqual(merged(base, base, base).text, base);
});

test("both sides making the same change is not a conflict", () => {
  const base = lines("a", "b", "c");
  const both = lines("a", "same", "c");
  assert.deepStrictEqual(merged(base, both, both), { text: both, conflicts: 0 });
  // Both deleting the same line.
  assert.deepStrictEqual(merged(base, lines("a", "c"), lines("a", "c")), { text: lines("a", "c"), conflicts: 0 });
});

test("different edits to the same line conflict, with markers", () => {
  const out = merged(lines("a", "b", "c"), lines("a", "X", "c"), lines("a", "Y", "c"));
  assert.deepStrictEqual(out, {
    text: "a\n<<<<<<< ours\nX\n=======\nY\n>>>>>>> theirs\nc\n",
    conflicts: 1,
  });
});

test("edit versus delete conflicts", () => {
  const out = merged(lines("a", "b", "c"), lines("a", "B", "c"), lines("a", "c"));
  assert.strictEqual(out.conflicts, 1);
  assert.strictEqual(out.text, "a\n<<<<<<< ours\nB\n=======\n>>>>>>> theirs\nc\n");
});

test("adjacent edits (touching lines) conflict, like git", () => {
  const out = merged(lines("a", "b", "c", "d"), lines("a", "B", "c", "d"), lines("a", "b", "C", "d"));
  assert.strictEqual(out.conflicts, 1);
});

test("edits separated by an untouched line merge cleanly", () => {
  const out = merged(lines("a", "b", "c", "d"), lines("a", "B", "c", "d"), lines("a", "b", "c", "D"));
  assert.deepStrictEqual(out, { text: lines("a", "B", "c", "D"), conflicts: 0 });
});

test("both sides inserting at the same place conflicts unless identical", () => {
  const base = lines("a", "c");
  assert.strictEqual(merged(base, lines("a", "x", "c"), lines("a", "y", "c")).conflicts, 1);
  assert.deepStrictEqual(merged(base, lines("a", "x", "c"), lines("a", "x", "c")), {
    text: lines("a", "x", "c"),
    conflicts: 0,
  });
});

test("inserts at the start and end of the file", () => {
  const base = lines("m");
  const out = merged(base, lines("top", "m"), lines("m", "bottom"));
  assert.deepStrictEqual(out, { text: lines("top", "m", "bottom"), conflicts: 0 });
});

test("empty files", () => {
  assert.deepStrictEqual(merged("", "", ""), { text: "", conflicts: 0 });
  assert.deepStrictEqual(merged("", lines("a"), ""), { text: lines("a"), conflicts: 0 });
  assert.deepStrictEqual(merged("", "", lines("b")), { text: lines("b"), conflicts: 0 });
  assert.strictEqual(merged("", lines("a"), lines("b")).conflicts, 1);
  assert.deepStrictEqual(merged(lines("a"), "", lines("a")), { text: "", conflicts: 0 });
});

test("a conflict on a final line with no newline still gets markers on their own lines", () => {
  const out = merged("a\nb", "a\nX", "a\nY");
  assert.strictEqual(out.text, "a\n<<<<<<< ours\nX\n=======\nY\n>>>>>>> theirs\n");
  assert.strictEqual(out.conflicts, 1);
});

test("a clean merge keeps a missing final newline", () => {
  assert.strictEqual(merged("a\nb", "A\nb", "a\nb").text, "A\nb");
  assert.strictEqual(merged("a\nb", "a\nb", "a\nB").text, "a\nB");
});

test("CRLF lines are preserved and compared with their terminators", () => {
  const base = "a\r\nb\r\nc\r\nd\r\n";
  const out = merged(base, "A\r\nb\r\nc\r\nd\r\n", "a\r\nb\r\nc\r\nD\r\n");
  assert.deepStrictEqual(out, { text: "A\r\nb\r\nc\r\nD\r\n", conflicts: 0 });
});

test("custom labels", () => {
  const out = mergeText(lines("a"), lines("x"), lines("y"), { oursLabel: "HEAD", theirsLabel: "feature" });
  assert.strictEqual(out.text, "<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> feature\n");
});

test("merge3 returns structured chunks", () => {
  const chunks = merge3(["a", "b", "c"], ["a", "X", "c"], ["a", "Y", "c"]);
  assert.deepStrictEqual(chunks, [
    { ok: ["a"] },
    { conflict: { ours: ["X"], base: ["b"], theirs: ["Y"] } },
    { ok: ["c"] },
  ]);
});

// --- properties on random edits ---

function makeBase(r, n) {
  return Array.from({ length: n }, (_, i) => `line ${i}`);
}

function randomEdit(r, arr) {
  const out = [...arr];
  for (let k = r(4); k >= 0; k--) {
    const at = r(out.length + 1);
    const kind = r(3);
    if (kind === 0) out.splice(at, 0, `new ${r(1000)}`);
    else if (kind === 1 && at < out.length) out.splice(at, 1);
    else if (at < out.length) out[at] = `edit ${r(1000)}`;
  }
  return out;
}

test("identity laws hold on 500 random documents", () => {
  const r = rng(2);
  for (let k = 0; k < 500; k++) {
    const base = makeBase(r, r(15)).map((l) => l + "\n").join("");
    const edited = randomEdit(r, splitLines(base)).join("");
    assert.deepStrictEqual(merged(base, edited, base), { text: edited, conflicts: 0 });
    assert.deepStrictEqual(merged(base, base, edited), { text: edited, conflicts: 0 });
    assert.deepStrictEqual(merged(base, edited, edited), { text: edited, conflicts: 0 });
  }
});

test("the merge never invents a line, on 500 random pairs of edits", () => {
  const r = rng(3);
  for (let k = 0; k < 500; k++) {
    const baseArr = makeBase(r, r(15) + 1).map((l) => l + "\n");
    const ours = randomEdit(r, baseArr);
    const theirs = randomEdit(r, baseArr);
    const chunks = merge3(baseArr, ours, theirs);
    // The merge never invents lines: every output line comes from one of the inputs.
    const known = new Set([...baseArr, ...ours, ...theirs]);
    for (const c of chunks) {
      const all = c.ok ? c.ok : [...c.conflict.ours, ...c.conflict.theirs];
      for (const l of all) assert.ok(known.has(l), l);
    }
  }
});

test("a chunk-by-chunk construction merges to exactly the expected text", () => {
  // Regions are separated by an untouched line, so each is independent.
  const r = rng(4);
  for (let k = 0; k < 300; k++) {
    const regions = r(6) + 1;
    const base = [];
    const ours = [];
    const theirs = [];
    const want = [];
    let wantConflicts = 0;
    for (let g = 0; g < regions; g++) {
      const keep = `keep ${g}`;
      base.push(keep);
      ours.push(keep);
      theirs.push(keep);
      want.push(keep);
      const b = `base ${g}`;
      base.push(b);
      switch (r(5)) {
        case 0: // unchanged
          ours.push(b);
          theirs.push(b);
          want.push(b);
          break;
        case 1: // only ours changes it
          ours.push(`ours ${g}`);
          theirs.push(b);
          want.push(`ours ${g}`);
          break;
        case 2: // only theirs deletes it
          ours.push(b);
          want.push();
          break;
        case 3: // both change it the same way
          ours.push(`same ${g}`);
          theirs.push(`same ${g}`);
          want.push(`same ${g}`);
          break;
        default: // conflict
          ours.push(`ours ${g}`);
          theirs.push(`theirs ${g}`);
          want.push("<<<<<<< ours", `ours ${g}`, "=======", `theirs ${g}`, ">>>>>>> theirs");
          wantConflicts++;
      }
    }
    base.push("end");
    ours.push("end");
    theirs.push("end");
    want.push("end");
    const nl = (a) => a.map((l) => l + "\n").join("");
    const got = merged(nl(base), nl(ours), nl(theirs));
    assert.strictEqual(got.text, nl(want));
    assert.strictEqual(got.conflicts, wantConflicts);
  }
});

// --- interop with git merge-file ---

const hasGit = spawnSync("git", ["--version"]).status === 0;

function gitMerge(base, ours, theirs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "diff3-"));
  try {
    const files = { ours, base, theirs };
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
    const r = spawnSync("git", ["merge-file", "-p", "-L", "ours", "-L", "base", "-L", "theirs", "ours", "base", "theirs"], {
      cwd: dir,
    });
    return { text: r.stdout.toString(), conflicts: r.status };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("matches `git merge-file` on 200 region-built merges", { skip: !hasGit && "git not available" }, () => {
  const r = rng(5);
  for (let k = 0; k < 200; k++) {
    const regions = r(5) + 1;
    const base = [];
    const ours = [];
    const theirs = [];
    for (let g = 0; g < regions; g++) {
      // git coalesces conflicts that are only a few lines apart, so keep regions well apart.
      for (const arr of [base, ours, theirs]) for (let q = 0; q < 6; q++) arr.push(`keep ${g}.${q}`);
      base.push(`base ${g}`);
      switch (r(4)) {
        case 0:
          ours.push(`base ${g}`);
          theirs.push(`base ${g}`);
          break;
        case 1:
          ours.push(`ours ${g}`);
          theirs.push(`base ${g}`);
          break;
        case 2:
          ours.push(`base ${g}`);
          theirs.push(`theirs ${g}`, `extra ${g}`);
          break;
        default:
          ours.push(`ours ${g}`);
          theirs.push(`theirs ${g}`);
      }
    }
    const nl = (a) => a.map((l) => l + "\n").join("");
    const mine = merged(nl(base), nl(ours), nl(theirs));
    const git = gitMerge(nl(base), nl(ours), nl(theirs));
    assert.strictEqual(mine.text.replace(/\r\n/g, "\n"), git.text.replace(/\r\n/g, "\n"), `case ${k}`);
    assert.strictEqual(mine.conflicts, git.conflicts, `case ${k}`);
  }
});

// --- CLI ---

function tmpFiles(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "diff3cli-"));
  const out = {};
  for (const [name, content] of Object.entries(files)) {
    out[name] = path.join(dir, name);
    fs.writeFileSync(out[name], content);
  }
  return [dir, out];
}

test("CLI: clean merge exits 0, conflict exits 1", () => {
  const [dir, f] = tmpFiles({
    base: lines("a", "b", "c", "d"),
    ours: lines("A", "b", "c", "d"),
    theirs: lines("a", "b", "c", "D"),
    other: lines("a", "Z", "c", "d"),
    mine: lines("a", "Y", "c", "d"),
  });
  try {
    assert.deepStrictEqual(run([f.ours, f.base, f.theirs]), { code: 0, out: lines("A", "b", "c", "D"), err: "" });
    const r = run(["--ours-label", "HEAD", "--theirs-label", "topic", f.mine, f.base, f.other]);
    assert.strictEqual(r.code, 1);
    assert.strictEqual(r.out, "a\n<<<<<<< HEAD\nY\n=======\nZ\n>>>>>>> topic\nc\nd\n");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI: usage and read errors exit 2", () => {
  assert.strictEqual(run([]).code, 2);
  assert.strictEqual(run(["a", "b"]).code, 2);
  assert.strictEqual(run(["--nope", "a", "b", "c"]).code, 2);
  assert.strictEqual(run(["--ours-label"]).code, 2);
  const r = run(["no-such-1", "no-such-2", "no-such-3"]);
  assert.strictEqual(r.code, 2);
  assert.match(r.err, /^diff3: /);
  assert.strictEqual(r.out, "");
});
