const test = require("node:test");
const assert = require("node:assert");
const zlib = require("node:zlib");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { inflate, unzlib, gunzip, adler32, crc32, InflateError } = require("../scripts/inflate.js");

const CLI = path.join(__dirname, "..", "scripts", "inflate.js");

function rng(seed) {
  let s = seed;
  return (n) => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return (s >>> 8) % n;
  };
}

function textish(rand, n) {
  const words = ["the", "quick", "brown", "fox", "jumps", "over", "lazy", "dog", "\n", "  ", "0123456789", "deflate", "huffman"];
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
    ["short", Buffer.from("hello")],
    ["zeros", Buffer.alloc(100000)],
    ["repeating", Buffer.from("abc".repeat(20000))],
    ["text", textish(rand, 200000)],
    ["noise", noise(rand, 70000)],
    ["every byte value", Buffer.from(Array.from({ length: 2048 }, (_, i) => i % 256))],
    ["noise then text", Buffer.concat([noise(rand, 5000), textish(rand, 50000), noise(rand, 5000)])],
  ];
}

function bad(fn, pattern) {
  assert.throws(fn, (e) => {
    assert.ok(e instanceof InflateError, `threw ${e && e.stack}`);
    if (pattern) assert.match(e.message, pattern);
    return true;
  });
}

test("checksums", () => {
  assert.strictEqual(crc32(Buffer.from("123456789")), 0xcbf43926);
  assert.strictEqual(adler32(Buffer.from("123456789")), 0x091e01de);
  assert.strictEqual(adler32(Buffer.alloc(0)), 1);
  assert.strictEqual(crc32(Buffer.alloc(0)), 0);
  const rand = rng(1);
  for (let i = 0; i < 20; i++) {
    const b = noise(rand, rand(5000));
    if (zlib.crc32) assert.strictEqual(crc32(b), zlib.crc32(b));
    // zlib's own trailer holds the Adler-32 of the data
    const z = zlib.deflateSync(b);
    assert.strictEqual(adler32(b), z.readUInt32BE(z.length - 4));
    const g = zlib.gzipSync(b);
    assert.strictEqual(crc32(b), g.readUInt32LE(g.length - 8));
  }
});

test("hand-made blocks", () => {
  // Stored block, final: "hi"
  assert.strictEqual(inflate(Buffer.from([0x01, 0x02, 0x00, 0xfd, 0xff, 0x68, 0x69])).toString(), "hi");
  // Fixed-Huffman block for "a" (what zlib produces)
  assert.strictEqual(inflate(Buffer.from([0x4b, 0x04, 0x00])).toString(), "a");
  // Two stored blocks, the first not final
  const two = Buffer.from([0x00, 0x01, 0x00, 0xfe, 0xff, 0x41, 0x01, 0x01, 0x00, 0xfe, 0xff, 0x42]);
  assert.strictEqual(inflate(two).toString(), "AB");
  // Empty stored block
  assert.strictEqual(inflate(Buffer.from([0x01, 0x00, 0x00, 0xff, 0xff])).length, 0);
});

test("raw deflate matches zlib at every level", () => {
  for (const [name, data] of samples()) {
    for (const level of [0, 1, 4, 6, 9]) {
      assert.ok(inflate(zlib.deflateRawSync(data, { level })).equals(data), `${name} level ${level}`);
    }
  }
});

test("every strategy and window size", () => {
  const C = zlib.constants;
  const data = Buffer.concat([textish(rng(2), 80000), Buffer.alloc(3000, 7)]);
  for (const strategy of [C.Z_DEFAULT_STRATEGY, C.Z_FILTERED, C.Z_HUFFMAN_ONLY, C.Z_RLE, C.Z_FIXED]) {
    for (const windowBits of [9, 12, 15]) {
      for (const memLevel of [1, 9]) {
        const z = zlib.deflateRawSync(data, { strategy, windowBits: Math.max(windowBits, 9), memLevel });
        assert.ok(inflate(z).equals(data), `strategy ${strategy} window ${windowBits} mem ${memLevel}`);
      }
    }
  }
});

test("zlib wrapper", () => {
  for (const [name, data] of samples()) assert.ok(unzlib(zlib.deflateSync(data)).equals(data), name);
  assert.ok(unzlib(zlib.deflateSync(Buffer.from("x"), { level: 1 })).toString() === "x");
});

test("zlib errors", () => {
  const z = zlib.deflateSync(Buffer.from("some data to compress, some data to compress"));
  bad(() => unzlib(Buffer.alloc(3)), /too short/);
  bad(() => unzlib(Buffer.concat([Buffer.from([0x79, 0x9c]), z.subarray(2)])), /not a deflate|header check/);
  const flip = Buffer.from(z);
  flip[1] ^= 1;
  bad(() => unzlib(flip), /header check/);
  const sum = Buffer.from(z);
  sum[sum.length - 1] ^= 0xff;
  bad(() => unzlib(sum), /Adler-32 mismatch/);
  bad(() => unzlib(z.subarray(0, z.length - 2)), /Adler|unexpected end/);
  bad(() => unzlib(Buffer.concat([z, Buffer.from([0])])), /trailing/);
  const dict = Buffer.from(z);
  const high = (dict[1] & 0xe0) | 0x20; // FDICT set, check bits recomputed
  dict[1] = high + ((31 - (((dict[0] << 8) | high) % 31)) % 31);
  bad(() => unzlib(dict), /dictionar/);
});

test("gzip wrapper, including several members", () => {
  for (const [name, data] of samples()) assert.ok(gunzip(zlib.gzipSync(data)).equals(data), name);
  const parts = [Buffer.from("first "), Buffer.alloc(0), Buffer.from("second "), Buffer.from("third")];
  const cat = Buffer.concat(parts.map((p) => zlib.gzipSync(p)));
  assert.strictEqual(gunzip(cat).toString(), "first second third");
  assert.ok(gunzip(cat).equals(zlib.gunzipSync(cat)));
});

function gzipWithHeader(data, { extra, name, comment, hcrc }) {
  const body = zlib.deflateRawSync(data);
  let flg = 0;
  const pieces = [];
  if (extra) {
    flg |= 4;
    const len = Buffer.alloc(2);
    len.writeUInt16LE(extra.length);
    pieces.push(len, extra);
  }
  if (name) {
    flg |= 8;
    pieces.push(Buffer.from(name + "\0"));
  }
  if (comment) {
    flg |= 16;
    pieces.push(Buffer.from(comment + "\0"));
  }
  let head = Buffer.concat([Buffer.from([0x1f, 0x8b, 8, flg | (hcrc ? 2 : 0), 0, 0, 0, 0, 0, 3]), ...pieces]);
  if (hcrc) {
    const c = Buffer.alloc(2);
    c.writeUInt16LE(crc32(head) & 0xffff);
    head = Buffer.concat([head, c]);
  }
  const tail = Buffer.alloc(8);
  tail.writeUInt32LE(crc32(data), 0);
  tail.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, body, tail]);
}

test("gzip header fields are skipped correctly", () => {
  const data = Buffer.from("payload payload payload");
  for (const opts of [{ extra: Buffer.from("xyz") }, { name: "file.txt" }, { comment: "a comment" }, { hcrc: true },
    { extra: Buffer.alloc(300, 1), name: "n", comment: "c", hcrc: true }]) {
    assert.ok(gunzip(gzipWithHeader(data, opts)).equals(data), JSON.stringify(opts));
  }
  const g = gzipWithHeader(data, { hcrc: true });
  g[10] ^= 1;
  bad(() => gunzip(g), /header CRC/);
});

test("gzip errors", () => {
  const g = zlib.gzipSync(Buffer.from("hello gzip, hello gzip, hello gzip"));
  bad(() => gunzip(Buffer.from("not gzip at all, really not")), /magic/);
  bad(() => gunzip(g.subarray(0, 10)), /too short/);
  const crc = Buffer.from(g);
  crc[crc.length - 8] ^= 1;
  bad(() => gunzip(crc), /CRC-32 mismatch/);
  const size = Buffer.from(g);
  size[size.length - 1] ^= 1;
  bad(() => gunzip(size), /size mismatch/);
  const method = Buffer.from(g);
  method[2] = 7;
  bad(() => gunzip(method), /method/);
  const flags = Buffer.from(g);
  flags[3] |= 0x40;
  bad(() => gunzip(flags), /reserved/);
  bad(() => gunzip(Buffer.concat([g, Buffer.from("junk after the member, long enough")])), /magic/);
});

test("malformed deflate streams", () => {
  bad(() => inflate(Buffer.from([0x07])), /block type/); // final, type 3
  bad(() => inflate(Buffer.from([0x01, 0x02, 0x00, 0xfd, 0xfe, 0x68, 0x69])), /length check/);
  bad(() => inflate(Buffer.from([0x01, 0x05, 0x00, 0xfa, 0xff, 0x68])), /unexpected end/);
  bad(() => inflate(Buffer.alloc(0)), /unexpected end/);
  // Fixed block: a match with distance 1 before any output ("<len 3><dist 1>").
  bad(() => inflate(Buffer.from([0x03, 0x02, 0x00])), /distance|invalid|end/);
  // Dynamic header claiming 30 distance codes + 287 literal codes
  bad(() => inflate(Buffer.from([0x05, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])), /too many|invalid|Huffman|code|end/);
  assert.throws(() => inflate("a string"), TypeError);
  assert.throws(() => unzlib(null), TypeError);
});

test("a distance before the start is rejected", () => {
  // Build a fixed-Huffman block by hand: length code 257 (len 3), distance code 0 (dist 1), no literal before.
  const bits = [];
  const put = (value, n, msbFirst) => {
    for (let i = 0; i < n; i++) bits.push(msbFirst ? (value >> (n - 1 - i)) & 1 : (value >> i) & 1);
  };
  put(1, 1); // final
  put(1, 2); // fixed
  put(0b0000001, 7, true); // symbol 257
  put(0, 5, true); // distance symbol 0
  put(0, 7, true); // end of block (256)
  const bytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b |= (bits[i + j] || 0) << j;
    bytes.push(b);
  }
  bad(() => inflate(Buffer.from(bytes)), /before the start/);
});

test("every truncation of a valid stream is an error", () => {
  const data = textish(rng(9), 3000);
  for (const z of [zlib.deflateRawSync(data), zlib.deflateRawSync(data, { level: 0 })]) {
    for (let cut = 0; cut < z.length; cut++) bad(() => inflate(z.subarray(0, cut)));
  }
  const zz = zlib.deflateSync(data);
  for (let cut = 0; cut < zz.length; cut++) bad(() => unzlib(zz.subarray(0, cut)));
  const gz = zlib.gzipSync(data);
  for (let cut = 0; cut < gz.length; cut++) bad(() => gunzip(gz.subarray(0, cut)));
});

test("corrupted input never crashes, and checksums catch what the decoder cannot", () => {
  const rand = rng(21);
  const data = textish(rand, 4000);
  const raw = zlib.deflateRawSync(data);
  const gz = zlib.gzipSync(data);
  let threw = 0;
  let sameAsZlib = 0;
  for (let i = 0; i < 3000; i++) {
    const copy = Buffer.from(raw);
    copy[rand(copy.length)] ^= 1 << rand(8);
    let ours;
    try {
      ours = inflate(copy);
    } catch (e) {
      assert.ok(e instanceof InflateError, String(e && e.stack));
      threw++;
    }
    // Where both decode, they must decode to the same bytes.
    let theirs;
    try {
      theirs = zlib.inflateRawSync(copy);
    } catch {
      theirs = undefined;
    }
    if (ours && theirs) {
      assert.ok(ours.equals(theirs), "decoders disagree on a corrupted stream");
      sameAsZlib++;
    }
  }
  assert.ok(threw > 500, `only ${threw} corrupted streams were rejected`);
  for (let i = 0; i < 1500; i++) {
    const copy = Buffer.from(gz);
    const at = 10 + rand(copy.length - 10); // keep the header intact
    copy[at] ^= 1 << rand(8);
    try {
      assert.ok(gunzip(copy).equals(data), "a corrupted gzip file decoded to different data");
    } catch (e) {
      assert.ok(e instanceof InflateError, String(e && e.stack));
    }
  }
  assert.ok(sameAsZlib > 100, `only ${sameAsZlib} corrupted streams decoded by both`);
});

test("random garbage never throws anything but InflateError", () => {
  const rand = rng(33);
  for (let i = 0; i < 5000; i++) {
    const g = noise(rand, 1 + rand(60));
    for (const fn of [inflate, unzlib, gunzip]) {
      try {
        fn(g);
      } catch (e) {
        assert.ok(e instanceof InflateError, `${fn.name}: ${e && e.stack}`);
      }
    }
  }
});

test("maxOutput stops a decompression bomb", () => {
  const bomb = zlib.deflateRawSync(Buffer.alloc(50 * 1024 * 1024), { level: 9 });
  assert.ok(bomb.length < 100000);
  bad(() => inflate(bomb, { maxOutput: 1000000 }), /larger than/);
  assert.strictEqual(inflate(zlib.deflateRawSync(Buffer.alloc(1000)), { maxOutput: 1000 }).length, 1000);
  bad(() => inflate(zlib.deflateRawSync(Buffer.alloc(1001)), { maxOutput: 1000 }), /larger than/);
  // The limit is shared across gzip members.
  const two = Buffer.concat([zlib.gzipSync(Buffer.alloc(600)), zlib.gzipSync(Buffer.alloc(600))]);
  bad(() => gunzip(two, { maxOutput: 1000 }), /larger than/);
  assert.strictEqual(gunzip(two, { maxOutput: 1200 }).length, 1200);
});

test("a multi-megabyte stream", () => {
  const rand = rng(77);
  const data = Buffer.concat([textish(rand, 3 * 1024 * 1024), noise(rand, 500000)]);
  const t = Date.now();
  assert.ok(inflate(zlib.deflateRawSync(data)).equals(data));
  assert.ok(Date.now() - t < 20000, "too slow");
});

test("accepts Uint8Array input", () => {
  const z = zlib.deflateRawSync(Buffer.from("typed array"));
  assert.strictEqual(inflate(new Uint8Array(z)).toString(), "typed array");
});

function run(args, input) {
  const r = spawnSync(process.execPath, [CLI, ...args], { input, maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status, out: r.stdout, err: r.stderr.toString() };
}

test("CLI detects the format and decompresses", () => {
  const data = Buffer.from("cli data ".repeat(2000));
  for (const z of [zlib.gzipSync(data), zlib.deflateSync(data), zlib.deflateRawSync(data)]) {
    const r = run([], z);
    assert.strictEqual(r.code, 0);
    assert.ok(r.out.equals(data));
  }
  assert.ok(run(["--raw"], zlib.deflateRawSync(data)).out.equals(data));
  const big = textish(rng(4), 2 * 1024 * 1024);
  assert.ok(run([], zlib.gzipSync(big)).out.equals(big)); // output larger than a pipe buffer
});

test("CLI errors", () => {
  const z = zlib.gzipSync(Buffer.from("abc"));
  const cut = run([], z.subarray(0, z.length - 3));
  assert.strictEqual(cut.code, 1);
  assert.match(cut.err, /inflate:/);
  assert.strictEqual(run(["--gzip"], Buffer.from("plain text, not gzip")).code, 1);
  assert.strictEqual(run(["--bogus"]).code, 2);
  assert.strictEqual(run(["a", "b"]).code, 2);
  assert.strictEqual(run([path.join(os.tmpdir(), "no-such-inflate-file")]).code, 2);
  assert.strictEqual(run(["--help"]).code, 0);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inf-"));
  const f = path.join(dir, "x.gz");
  fs.writeFileSync(f, z);
  assert.strictEqual(run([f]).out.toString(), "abc");
});
