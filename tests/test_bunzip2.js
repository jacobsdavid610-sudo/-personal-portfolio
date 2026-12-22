const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { decompress, BzipError } = require("../scripts/bunzip2.js");

const CLI = path.join(__dirname, "..", "scripts", "bunzip2.js");
const CASES = path.join(__dirname, "bzcases.py");

// bz2.compress(b"hello hello hello\n", 9) from Python.
const HELLO = Buffer.from(
  "425a6839314159265359e5b5f3090000045100001040000244a00021b5180c029069c2a30bb9229c284872daf98480",
  "hex",
);
// bz2.compress(b"") from Python: a header and an end marker, no blocks.
const EMPTY = Buffer.from("425a683917724538509000000000", "hex");

const python = spawnSync("python", ["-I", "-c", "import bz2"]);
const havePython = python.status === 0;

test("known streams", () => {
  assert.strictEqual(decompress(HELLO).toString(), "hello hello hello\n");
  assert.strictEqual(decompress(EMPTY).length, 0);
});

test("streams in a row are joined", () => {
  assert.strictEqual(decompress(Buffer.concat([HELLO, EMPTY, HELLO])).toString(), "hello hello hello\n".repeat(2));
});

test("bad input is a BzipError, never a crash", () => {
  const bad = [
    Buffer.alloc(0),
    Buffer.from("BZ"),
    Buffer.from("BZh0"),
    Buffer.from("BZhA"),
    Buffer.from("PK\x03\x04"),
    HELLO.subarray(0, HELLO.length - 1),
    Buffer.concat([HELLO, Buffer.from([0])]),
    Buffer.concat([HELLO, Buffer.from("BZh9")]),
  ];
  for (const input of bad) assert.throws(() => decompress(input), BzipError, input.toString("hex"));
  assert.throws(() => decompress("text"), TypeError);
});

// Bit-level access to the first block of HELLO, to damage one field at a time.
function bitAt(buf, at) {
  return (buf[at >> 3] >> (7 - (at & 7))) & 1;
}
function readBits(buf, at, n) {
  let value = 0;
  for (let i = 0; i < n; i++) value = value * 2 + bitAt(buf, at + i);
  return value;
}
function writeBits(buf, at, n, value) {
  const out = Buffer.from(buf);
  for (let i = 0; i < n; i++) {
    const bit = Math.floor(value / 2 ** (n - 1 - i)) & 1;
    const mask = 0x80 >> ((at + i) & 7);
    out[(at + i) >> 3] = bit ? out[(at + i) >> 3] | mask : out[(at + i) >> 3] & ~mask;
  }
  return out;
}
function fields(buf) {
  const origPtr = 14 * 8 + 1;
  const rangeMap = origPtr + 24;
  let at = rangeMap + 16;
  for (let i = 0; i < 16; i++) if (readBits(buf, rangeMap + i, 1)) at += 16;
  const groups = at;
  const selectorCount = readBits(buf, at + 3, 15);
  at += 18;
  for (let i = 0; i < selectorCount; i++) while (readBits(buf, at++, 1));
  return { origPtr, rangeMap, groups, tables: at };
}

test("each header field is checked on its own", () => {
  const f = fields(HELLO);
  assert.strictEqual(readBits(HELLO, f.groups, 3), 2, "the field finder is right");
  const cases = [
    ["block size ':'", Buffer.concat([HELLO.subarray(0, 3), Buffer.from(":"), HELLO.subarray(4)]), /block size/],
    ["start beyond the block", writeBits(HELLO, f.origPtr, 24, 0xffffff), /starting position/],
    ["no symbols in use", writeBits(HELLO, f.rangeMap, 16, 0), /no symbols/],
    ["one Huffman table", writeBits(HELLO, f.groups, 3, 1), /number of Huffman tables/],
    ["seven Huffman tables", writeBits(HELLO, f.groups, 3, 7), /number of Huffman tables/],
    ["no selectors", writeBits(HELLO, f.groups + 3, 15, 0), /no selectors/],
    ["code length zero", writeBits(HELLO, f.tables, 5, 0), /code length/],
    ["code length 21", writeBits(HELLO, f.tables, 5, 21), /code length/],
    ["randomised flag", writeBits(HELLO, f.origPtr - 1, 1, 1), /randomised/],
  ];
  for (const [name, input, message] of cases) assert.throws(() => decompress(input), message, name);
});

test("a changed checksum is noticed", () => {
  const flipped = Buffer.from(HELLO);
  flipped[10] ^= 1; // the block CRC
  assert.throws(() => decompress(flipped), /CRC/);
  const stream = Buffer.from(HELLO);
  stream[stream.length - 5] ^= 1; // the stream CRC, which sits in the last bytes
  assert.throws(() => decompress(stream), BzipError);
});

test("every truncation of a stream is rejected", () => {
  for (let n = 0; n < HELLO.length; n++) assert.throws(() => decompress(HELLO.subarray(0, n)), BzipError, `${n}`);
});

test("matches Python bz2 on 3000 streams, half of them damaged", { skip: !havePython && "python not found" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bz-"));
  try {
    const file = path.join(dir, "cases.json");
    const made = spawnSync("python", ["-I", CASES, file, "7", "3000"], { encoding: "utf8" });
    assert.strictEqual(made.status, 0, made.stderr);
    const cases = JSON.parse(fs.readFileSync(file, "utf8"));
    let good = 0;
    let refused = 0;
    let randomised = 0;
    let multiBlock = 0;
    for (const [i, c] of cases.entries()) {
      let got = null;
      try {
        got = decompress(Buffer.from(c.stream, "hex")).toString("hex");
      } catch (error) {
        assert.ok(error instanceof BzipError, `case ${i}: ${error.stack}`);
        // The obsolete randomised blocks are the one thing libbz2 accepts and this does not.
        if (/randomised/.test(error.message)) {
          randomised++;
          continue;
        }
      }
      assert.strictEqual(got, c.expected, `case ${i}`);
      if (got === null) refused++;
      else good++;
      if (got !== null && got.length > 400000) multiBlock++;
    }
    assert.ok(good > 1300, `${good} decoded`);
    assert.ok(refused > 1300, `${refused} refused`);
    assert.ok(randomised < 30, `${randomised} randomised`);
    assert.ok(multiBlock >= 1, "the several-block stream was in the set");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("command line", () => {
  const run = (args, input) => spawnSync(process.execPath, [CLI, ...args], { input });
  const piped = run([], HELLO);
  assert.strictEqual(piped.status, 0);
  assert.strictEqual(piped.stdout.toString(), "hello hello hello\n");

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bz-"));
  try {
    const file = path.join(dir, "a.bz2");
    fs.writeFileSync(file, HELLO);
    assert.strictEqual(run([file]).stdout.toString(), "hello hello hello\n");
    const broken = run([], HELLO.subarray(0, 20));
    assert.strictEqual(broken.status, 1);
    assert.strictEqual(broken.stdout.length, 0);
    assert.match(broken.stderr.toString(), /unexpected end/);
    assert.strictEqual(run([path.join(dir, "missing")]).status, 2);
    assert.strictEqual(run(["a", "b"]).status, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
