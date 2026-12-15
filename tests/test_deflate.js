const test = require("node:test");
const assert = require("node:assert");
const zlib = require("node:zlib");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { deflate, zlibWrap, gzip, codeLengths } = require("../scripts/deflate.js");

const CLI = path.join(__dirname, "..", "scripts", "deflate.js");

function rng(seed) {
  let s = seed;
  return (n) => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return (s >>> 8) % n;
  };
}

function textish(rand, n) {
  const words = ["the", "quick", "brown", "fox", "jumps", "over", "lazy", "dog", "\n", "0123456789", "deflate", "huffman"];
  let s = "";
  while (s.length < n) s += words[rand(words.length)] + " ";
  return Buffer.from(s.slice(0, n));
}

function noise(rand, n) {
  const b = Buffer.alloc(n);
  for (let i = 0; i < n; i++) b[i] = rand(256);
  return b;
}

function samples() {
  const rand = rng(5);
  return [
    ["empty", Buffer.alloc(0)],
    ["one byte", Buffer.from("a")],
    ["two bytes", Buffer.from("ab")],
    ["short", Buffer.from("hello hello hello")],
    ["zeros", Buffer.alloc(100000)],
    ["repeating", Buffer.from("abc".repeat(20000))],
    ["text", textish(rand, 150000)],
    ["noise", noise(rand, 140000)],
    ["every byte value", Buffer.from(Array.from({ length: 2048 }, (_, i) => i % 256))],
    ["noise then text", Buffer.concat([noise(rand, 30000), textish(rand, 60000), noise(rand, 30000)])],
  ];
}

test("zlib decodes raw output at every level", () => {
  for (const [name, data] of samples()) {
    for (let level = 0; level <= 9; level++) {
      const out = zlib.inflateRawSync(deflate(data, { level }));
      assert.ok(out.equals(data), `${name} level ${level}`);
    }
  }
});

test("zlib and gzip wrappers are accepted, checksums included", () => {
  for (const [name, data] of samples()) {
    assert.ok(zlib.inflateSync(zlibWrap(data)).equals(data), name);
    assert.ok(zlib.gunzipSync(gzip(data)).equals(data), name);
  }
});

test("many small random inputs over small alphabets", () => {
  const rand = rng(11);
  for (let i = 0; i < 3000; i++) {
    const k = 1 + rand(6);
    const data = Buffer.from(Array.from({ length: rand(200) }, () => rand(k)));
    assert.ok(zlib.inflateRawSync(deflate(data)).equals(data), `case ${i}: ${data.toString("hex")}`);
  }
});

test("matches at the edge of the window", () => {
  const rand = rng(3);
  const marker = noise(rand, 300);
  for (const gap of [32768 - 301, 32768 - 300, 32768 - 299, 32768, 40000]) {
    const data = Buffer.concat([marker, noise(rand, gap), marker, marker]);
    assert.ok(zlib.inflateRawSync(deflate(data, { level: 9 })).equals(data), `gap ${gap}`);
    // Zeros between the markers, so the block is never stored and the old copy is easy to find.
    const quiet = Buffer.concat([marker, Buffer.alloc(gap), marker]);
    assert.ok(zlib.inflateRawSync(deflate(quiet, { level: 9 })).equals(quiet), `quiet gap ${gap}`);
  }
});

test("compressed size is in the same range as zlib", () => {
  const data = textish(rand5(), 200000);
  const mine = deflate(data).length;
  const theirs = zlib.deflateRawSync(data).length;
  assert.ok(mine < theirs * 1.1, `${mine} vs ${theirs}`);
});

function rand5() {
  return rng(5);
}

test("noise falls back to stored blocks", () => {
  const data = noise(rng(9), 100000);
  assert.ok(deflate(data).length <= data.length + 100);
});

test("zeros compress hard", () => {
  assert.ok(deflate(Buffer.alloc(1000000)).length < 1500);
});

test("code lengths respect the limit and form a complete code", () => {
  const fib = [1, 1];
  while (fib.length < 30) fib.push(fib.at(-1) + fib.at(-2));
  for (const limit of [7, 15]) {
    const lengths = codeLengths(fib.slice(0, limit === 7 ? 19 : 30), limit);
    assert.ok(Math.max(...lengths) <= limit);
    assert.strictEqual(lengths.reduce((s, l) => s + 2 ** -l, 0), 1);
  }
});

// Independent reference: the cheapest length assignment satisfying Kraft, by search.
function bruteCost(freqs, limit) {
  let best = Infinity;
  const go = (i, room, total) => {
    if (total >= best) return;
    if (i === freqs.length) {
      best = total;
      return;
    }
    for (let len = 1; len <= limit; len++) {
      const used = 2 ** (limit - len);
      if (used <= room) go(i + 1, room - used, total + freqs[i] * len);
    }
  };
  go(0, 2 ** limit, 0);
  return best;
}

test("code lengths are optimal for the limit", () => {
  const rand = rng(21);
  for (let i = 0; i < 400; i++) {
    const n = 2 + rand(5);
    const limit = Math.ceil(Math.log2(n)) + rand(3);
    const freqs = Array.from({ length: n }, () => 1 + rand(rand(2) ? 5 : 500));
    const lengths = codeLengths(freqs, limit);
    const total = lengths.reduce((s, l, j) => s + l * freqs[j], 0);
    assert.strictEqual(total, bruteCost(freqs, limit), `${freqs} limit ${limit}`);
  }
});

test("code lengths for no, one and too many symbols", () => {
  assert.deepStrictEqual(codeLengths([0, 0], 15), [0, 0]);
  assert.deepStrictEqual(codeLengths([0, 7], 15), [0, 1]);
  assert.throws(() => codeLengths([1, 1, 1], 1), RangeError);
});

test("bad arguments", () => {
  assert.throws(() => deflate("text"), TypeError);
  for (const level of [-1, 10, 1.5, "6"]) assert.throws(() => deflate(Buffer.from("a"), { level }), RangeError);
});

test("CLI writes gzip by default and handles files and formats", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deflate-"));
  try {
    const data = textish(rng(2), 300000);
    const file = path.join(dir, "in.txt");
    fs.writeFileSync(file, data);
    const run = (args, input) => spawnSync(process.execPath, [CLI, ...args], { input, maxBuffer: 1 << 24 });
    assert.ok(zlib.gunzipSync(run([file]).stdout).equals(data));
    assert.ok(zlib.inflateSync(run(["--zlib", "-9"], data).stdout).equals(data));
    assert.ok(zlib.inflateRawSync(run(["--raw", "-0", "-"], data).stdout).equals(data));
    assert.strictEqual(run(["--nope"]).status, 2);
    assert.strictEqual(run([file, file]).status, 2);
    assert.strictEqual(run([path.join(dir, "missing")]).status, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
