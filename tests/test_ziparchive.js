const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { createZip, readZip, extractTo, safeName, ZipError } = require("../scripts/ziparchive.js");

const CLI = path.join(__dirname, "..", "scripts", "ziparchive.js");

function rng(seed) {
  let s = seed;
  return (n) => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return (s >>> 8) % n;
  };
}

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "zip-"));
}

// Python's zipfile is the independent reference.
function py(code, ...args) {
  const r = spawnSync("python", ["-I", "-c", code, ...args], { encoding: "utf8", maxBuffer: 1 << 26 });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout;
}

const LIST = `
import sys, zipfile, hashlib, json
z = zipfile.ZipFile(sys.argv[1])
assert z.testzip() is None
print(json.dumps({i.filename: hashlib.sha256(z.read(i)).hexdigest() for i in z.infolist()}))
`;

const MAKE = `
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w") as z:
    z.writestr("a.txt", "hello hello hello " * 100, compress_type=zipfile.ZIP_DEFLATED)
    z.writestr("dir/b.bin", bytes(range(256)) * 4, compress_type=zipfile.ZIP_STORED)
    z.writestr("dir/", "")
    z.writestr("empty", "")
    z.writestr("naïve ✓.txt", "unicode name", compress_type=zipfile.ZIP_DEFLATED)
`;

function sample() {
  const rand = rng(8);
  const noise = Buffer.from(Array.from({ length: 5000 }, () => rand(256)));
  return [
    { name: "text.txt", data: Buffer.from("the quick brown fox ".repeat(2000)) },
    { name: "dir/", data: Buffer.alloc(0) },
    { name: "dir/noise.bin", data: noise },
    { name: "empty", data: Buffer.alloc(0) },
    { name: "one", data: Buffer.from("x") },
    { name: "naïve ✓.txt", data: Buffer.from("unicode name") },
  ];
}

test("python reads what we write, at every level", () => {
  const dir = tmp();
  try {
    for (const level of [0, 1, 6, 9]) {
      const file = path.join(dir, `l${level}.zip`);
      fs.writeFileSync(file, createZip(sample(), { level }));
      const got = JSON.parse(py(LIST, file));
      for (const e of sample()) {
        assert.strictEqual(got[e.name], require("node:crypto").createHash("sha256").update(e.data).digest("hex"), `${e.name} level ${level}`);
      }
      assert.strictEqual(Object.keys(got).length, sample().length);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("we read what python writes", () => {
  const dir = tmp();
  try {
    const file = path.join(dir, "p.zip");
    py(MAKE, file);
    const zip = readZip(fs.readFileSync(file));
    assert.deepStrictEqual(zip.entries.map((e) => e.name), ["a.txt", "dir/b.bin", "dir/", "empty", "naïve ✓.txt"]);
    assert.strictEqual(zip.get("a.txt").toString(), "hello hello hello ".repeat(100));
    assert.ok(zip.get("dir/b.bin").equals(Buffer.from(Array.from({ length: 1024 }, (_, i) => i % 256))));
    assert.strictEqual(zip.get("empty").length, 0);
    assert.strictEqual(zip.get("naïve ✓.txt").toString(), "unicode name");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("round trip, and incompressible data falls back to stored", () => {
  const zip = readZip(createZip(sample()));
  for (const e of sample()) assert.ok(zip.get(e.name).equals(e.data), e.name);
  assert.strictEqual(zip.get("dir/noise.bin") && zip.entries.find((e) => e.name === "dir/noise.bin").method, 0);
  assert.strictEqual(zip.entries.find((e) => e.name === "text.txt").method, 8);
});

test("modification time survives to two seconds", () => {
  const when = new Date(2026, 11, 15, 10, 31, 45);
  const zip = readZip(createZip([{ name: "a", data: Buffer.from("a"), mtime: when }]));
  assert.ok(Math.abs(zip.entries[0].mtime - when) <= 2000);
});

test("unsafe and duplicate names are refused when writing", () => {
  for (const name of ["../x", "a/../../x", "/etc/passwd", "C:/x", "a\\b", "a\0b"]) {
    assert.throws(() => createZip([{ name, data: Buffer.alloc(0) }]), ZipError, name);
    assert.strictEqual(safeName(name), false, name);
  }
  assert.strictEqual(safeName("a/b..c/d"), true);
  assert.throws(() => createZip([{ name: "a", data: Buffer.alloc(0) }, { name: "a", data: Buffer.alloc(0) }]), /duplicate/);
  assert.throws(() => createZip([{ name: "", data: Buffer.alloc(0) }]), TypeError);
  assert.throws(() => createZip([{ name: "a", data: "text" }]), TypeError);
});

// Rewrite the name inside both headers of a one-entry archive, keeping its length.
function renamed(name, replacement) {
  const buf = Buffer.from(createZip([{ name, data: Buffer.from("payload") }], { level: 0 }));
  const from = Buffer.from(name);
  const to = Buffer.from(replacement);
  for (let at = buf.indexOf(from); at >= 0; at = buf.indexOf(from, at + 1)) to.copy(buf, at);
  return buf;
}

test("zip-slip names in a hostile archive are refused on extract", () => {
  const dir = tmp();
  try {
    for (const bad of ["../escape.txt", "/abs/escape", "..\\escape"]) {
      const zip = readZip(renamed("x".repeat(bad.length), bad));
      const target = path.join(dir, "out");
      assert.throws(() => extractTo(zip, target), ZipError, bad);
      assert.ok(!fs.existsSync(path.join(dir, "escape.txt")));
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("extract will not overwrite an existing file", () => {
  const dir = tmp();
  try {
    fs.writeFileSync(path.join(dir, "a.txt"), "mine");
    assert.throws(() => extractTo(readZip(createZip([{ name: "a.txt", data: Buffer.from("theirs") }])), dir), /EEXIST/);
    assert.strictEqual(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "mine");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("corruption is detected", () => {
  const good = createZip(sample());
  const rand = rng(31);
  let rejected = 0;
  for (let i = 0; i < 1500; i++) {
    const bad = Buffer.from(good);
    bad[rand(bad.length)] ^= 1 << rand(8);
    try {
      const zip = readZip(bad);
      for (const e of zip.entries) zip.read(e);
    } catch (e) {
      assert.ok(e instanceof ZipError, `threw ${e && e.stack}`);
      rejected++;
    }
  }
  assert.ok(rejected > 1000, `only ${rejected} rejected`);
  for (let n = 0; n < good.length; n += 97) assert.throws(() => readZip(good.subarray(0, n)), ZipError);
});

test("random bytes only ever throw ZipError", () => {
  const rand = rng(2);
  for (let i = 0; i < 3000; i++) {
    const b = Buffer.from(Array.from({ length: rand(120) }, () => rand(256)));
    assert.throws(() => readZip(b), ZipError);
  }
});

test("a lying size cannot make us inflate more than declared", () => {
  const data = Buffer.alloc(100000);
  const buf = Buffer.from(createZip([{ name: "z", data }]));
  const at = buf.indexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 24;
  buf.writeUInt32LE(10, at);
  const zip = readZip(buf);
  assert.throws(() => zip.read(zip.entries[0]), ZipError);
  assert.throws(() => readZip(createZip([{ name: "z", data }]), { maxEntry: 1000 }).read({ ...zip.entries[0], size: 99999999 }), ZipError);
});

test("CLI create, list and extract round trip", () => {
  const dir = tmp();
  try {
    const src = path.join(dir, "proj");
    fs.mkdirSync(path.join(src, "sub"), { recursive: true });
    fs.writeFileSync(path.join(src, "a.txt"), "alpha ".repeat(500));
    fs.writeFileSync(path.join(src, "sub", "b.txt"), "beta");
    const zip = path.join(dir, "out.zip");
    const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
    assert.strictEqual(run("create", zip, src).status, 0);
    assert.deepStrictEqual(Object.keys(JSON.parse(py(LIST, zip))).sort(), ["proj/", "proj/a.txt", "proj/sub/", "proj/sub/b.txt"]);
    const listed = run("list", zip);
    assert.match(listed.stdout, /deflate\s+proj\/a\.txt/);
    const dest = path.join(dir, "dest");
    assert.strictEqual(run("extract", zip, dest).status, 0);
    assert.strictEqual(fs.readFileSync(path.join(dest, "proj", "sub", "b.txt"), "utf8"), "beta");
    assert.strictEqual(run("create", zip, src).status, 2);
    assert.strictEqual(run("list", path.join(dir, "missing.zip")).status, 2);
    fs.writeFileSync(path.join(dir, "junk"), "not a zip");
    assert.strictEqual(run("list", path.join(dir, "junk")).status, 1);
    assert.strictEqual(run().status, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
