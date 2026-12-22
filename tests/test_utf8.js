const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { Decoder, decode, encode, firstInvalid, Utf8Error } = require("../scripts/utf8.js");

const CLI = path.join(__dirname, "..", "scripts", "utf8.js");

function rng(seed) {
  let s = seed;
  return (n) => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return (s >>> 8) % n;
  };
}

// Bytes drawn from the values where the rules change, so most inputs are nearly valid.
const EDGES = [0x00, 0x41, 0x0a, 0x7f, 0x80, 0x8f, 0x90, 0x9f, 0xa0, 0xbb, 0xbf, 0xc0, 0xc1, 0xc2, 0xdf, 0xe0, 0xe1, 0xed, 0xee, 0xef, 0xf0, 0xf1, 0xf4, 0xf5, 0xff];
function edgy(rand) {
  return Uint8Array.from({ length: rand(14) }, () => EDGES[rand(EDGES.length)]);
}

// TextDecoder is the reference. It strips a BOM unless ignoreBOM is set.
const reference = (bytes, keepBom = false) => new TextDecoder("utf-8", { ignoreBOM: keepBom }).decode(bytes);
function referenceValid(bytes) {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

test("replacement output matches TextDecoder on all 1 and 2 byte inputs", () => {
  for (let a = 0; a < 256; a++) {
    assert.strictEqual(decode(Uint8Array.of(a)), reference(Uint8Array.of(a)), `${a}`);
    for (let b = 0; b < 256; b++) {
      const bytes = Uint8Array.of(a, b);
      assert.strictEqual(decode(bytes), reference(bytes), `${a} ${b}`);
    }
  }
});

test("matches TextDecoder on 100,000 edge-value inputs", () => {
  const rand = rng(1);
  for (let i = 0; i < 100000; i++) {
    const bytes = edgy(rand);
    assert.strictEqual(decode(bytes), reference(bytes), `${bytes}`);
    assert.strictEqual(decode(bytes, { keepBom: true }), reference(bytes, true), `${bytes}`);
    assert.strictEqual(firstInvalid(bytes) < 0, referenceValid(bytes), `${bytes}`);
  }
});

test("the reported offset is where the valid prefix ends", () => {
  const rand = rng(2);
  for (let i = 0; i < 20000; i++) {
    const bytes = edgy(rand);
    const at = firstInvalid(bytes);
    if (at < 0) continue;
    assert.ok(referenceValid(bytes.subarray(0, at)), `${bytes} @ ${at}`);
    for (let end = at + 1; end <= bytes.length; end++) assert.ok(!referenceValid(bytes.subarray(0, end)), `${bytes} @ ${at}`);
  }
});

test("splitting the input anywhere gives the same result", () => {
  const rand = rng(3);
  for (let i = 0; i < 20000; i++) {
    const bytes = edgy(rand);
    const d = new Decoder();
    let out = "";
    let at = 0;
    while (at < bytes.length) {
      const n = rand(4);
      out += d.write(bytes.subarray(at, at + n));
      at += n;
    }
    out += d.end();
    assert.strictEqual(out, reference(bytes), `${bytes}`);
  }
});

test("fatal offsets count across chunks, and the decoder is reusable", () => {
  const d = new Decoder({ fatal: true });
  d.write(Buffer.from("abc"));
  d.write(Uint8Array.of(0xe2));
  assert.throws(() => d.write(Uint8Array.of(0x41)), (e) => e instanceof Utf8Error && e.offset === 3);
  assert.strictEqual(d.write(Buffer.from("ok"), { stream: false }), "ok");
  assert.strictEqual(firstInvalid(Uint8Array.of(0x41, 0xe2, 0x82)), 1);
});

test("every code point encodes like TextEncoder and decodes back", () => {
  const reference = new TextEncoder();
  for (let cp = 0; cp <= 0x10ffff; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    const s = String.fromCodePoint(cp);
    const bytes = encode(s);
    if (!bytes.equals(reference.encode(s)) || decode(bytes, { keepBom: true }) !== s) assert.fail(`U+${cp.toString(16)}`);
  }
});

test("lone surrogates encode as U+FFFD, like TextEncoder", () => {
  const rand = rng(4);
  const units = [0x41, 0xd800, 0xdbff, 0xdc00, 0xdfff, 0x20ac];
  for (let i = 0; i < 20000; i++) {
    const s = String.fromCharCode(...Array.from({ length: rand(8) }, () => units[rand(units.length)]));
    assert.ok(encode(s).equals(new TextEncoder().encode(s)), JSON.stringify(s));
  }
});

test("long output is assembled correctly across internal chunks", () => {
  const s = "a€😀\n".repeat(20000);
  assert.strictEqual(decode(encode(s)), s);
});

test("bad argument types", () => {
  assert.throws(() => decode("abc"), TypeError);
  assert.throws(() => encode(Buffer.from("abc")), TypeError);
});

test("CLI check and fix", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "utf8-"));
  try {
    const file = path.join(dir, "in");
    fs.writeFileSync(file, Buffer.from([0x6f, 0x6b, 0x0a, 0x78, 0xc0, 0xaf, 0x0a]));
    const run = (args, input) => spawnSync(process.execPath, [CLI, ...args], { input });
    const bad = run(["check", file]);
    assert.strictEqual(bad.status, 1);
    assert.strictEqual(bad.stdout.toString().trim(), "invalid UTF-8 at byte 4 (line 2): 0xc0");
    assert.strictEqual(run(["check"], Buffer.from("héllo")).status, 0);
    assert.ok(run(["fix", file]).stdout.equals(Buffer.from("ok\nx��\n")));
    assert.ok(run(["fix", "-"], Buffer.from("﻿keep")).stdout.equals(Buffer.from("﻿keep")));
    assert.strictEqual(run(["nope"]).status, 2);
    assert.strictEqual(run(["check", path.join(dir, "missing")]).status, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
