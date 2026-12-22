const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { Sha3, hash, ALGORITHMS } = require("../scripts/sha3.js");

const CLI = path.join(__dirname, "..", "scripts", "sha3.js");
const FIXED = ["sha3-224", "sha3-256", "sha3-384", "sha3-512"];
const XOF = ["shake128", "shake256"];

function reference(algorithm, data, length) {
  const options = length === undefined ? undefined : { outputLength: length };
  return crypto.createHash(algorithm, options).update(data).digest("hex");
}

test("known digests of the empty string", () => {
  assert.strictEqual(
    hash("sha3-256", "").toString("hex"),
    "a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a",
  );
  assert.strictEqual(
    hash("shake128", "", 32).toString("hex"),
    "7f9c2ba4e88f827d616045507605853ed73b8093f6efbc88eb1a6eacfa66ef26",
  );
});

test("fixed digests match node:crypto at every length up to three blocks", () => {
  for (const algorithm of FIXED) {
    for (let n = 0; n <= 3 * ALGORITHMS[algorithm].rate + 1; n++) {
      const data = crypto.randomBytes(n);
      assert.strictEqual(hash(algorithm, data).toString("hex"), reference(algorithm, data), `${algorithm} ${n}`);
    }
  }
});

test("SHAKE matches node:crypto for input and output lengths around the block size", () => {
  for (const algorithm of XOF) {
    const { rate } = ALGORITHMS[algorithm];
    const edges = [0, 1, rate - 2, rate - 1, rate, rate + 1, 2 * rate - 1, 2 * rate, 2 * rate + 1, 1000];
    for (const n of edges) {
      const data = crypto.randomBytes(n);
      for (const length of edges) {
        assert.strictEqual(
          hash(algorithm, data, length).toString("hex"),
          reference(algorithm, data, length),
          `${algorithm} in=${n} out=${length}`,
        );
      }
    }
  }
});

test("input split anywhere and output read in pieces give the same bytes", () => {
  for (let trial = 0; trial < 300; trial++) {
    const algorithm = [...FIXED, ...XOF][trial % 6];
    const data = crypto.randomBytes(crypto.randomInt(600));
    const hasher = new Sha3(algorithm);
    for (let at = 0; at < data.length; ) {
      const step = crypto.randomInt(200);
      hasher.update(data.subarray(at, at + step));
      at += step;
    }
    if (hasher.size !== null) {
      assert.strictEqual(hasher.digest().toString("hex"), reference(algorithm, data));
      continue;
    }
    const pieces = [];
    let total = 0;
    while (total < 500) {
      const step = crypto.randomInt(200);
      pieces.push(hasher.squeeze(step));
      total += step;
    }
    assert.strictEqual(Buffer.concat(pieces).toString("hex"), reference(algorithm, data, total));
  }
});

test("digest does not disturb the object", () => {
  const hasher = new Sha3("sha3-256").update("abc");
  assert.strictEqual(hasher.digest().toString("hex"), reference("sha3-256", "abc"));
  assert.strictEqual(hasher.digest().toString("hex"), reference("sha3-256", "abc"));
  hasher.update("def");
  assert.strictEqual(hasher.digest().toString("hex"), reference("sha3-256", "abcdef"));
});

test("strings are hashed as UTF-8", () => {
  const text = "naïve \u{1F600}";
  assert.strictEqual(hash("sha3-512", text).toString("hex"), reference("sha3-512", Buffer.from(text, "utf8")));
});

test("misuse is rejected", () => {
  assert.throws(() => new Sha3("sha3-257"), /unknown algorithm/);
  assert.throws(() => new Sha3("toString"), /unknown algorithm/);
  assert.throws(() => hash("sha3-256", 42), TypeError);
  assert.throws(() => hash("shake128", ""), /needs an output length/);
  assert.throws(() => hash("shake128", "", -1), RangeError);
  assert.throws(() => hash("shake128", "", 1.5), RangeError);
  assert.throws(() => hash("sha3-256", "", 16), RangeError);
  assert.throws(() => new Sha3("sha3-256").squeeze(32), /fixed length/);
  assert.throws(() => new Sha3("shake128").squeeze(-1), RangeError);
  const stream = new Sha3("shake128");
  stream.squeeze(1);
  assert.throws(() => stream.update("x"), /after squeeze/);
  assert.throws(() => stream.digest(8), /after squeeze/);
});

test("command line", () => {
  const run = (args, input) => spawnSync(process.execPath, [CLI, ...args], { input, encoding: "utf8" });
  const piped = run(["sha3-256"], "abc");
  assert.strictEqual(piped.status, 0);
  assert.strictEqual(piped.stdout, `${reference("sha3-256", "abc")}  -\n`);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sha3-"));
  try {
    const file = path.join(dir, "data.bin");
    const data = crypto.randomBytes(5000);
    fs.writeFileSync(file, data);
    assert.strictEqual(run(["shake256", file]).stdout, `${reference("shake256", data, 64)}  ${file}\n`);
    assert.strictEqual(run(["shake128", file, "--length", "5"]).stdout, `${reference("shake128", data, 5)}  ${file}\n`);
    for (const args of [[], ["md5"], ["sha3-256", path.join(dir, "missing")], ["shake128", "--length", "x"],
      ["sha3-256", "--length", "4"], ["sha3-256", file, "extra"]]) {
      const result = run(args, "");
      assert.strictEqual(result.status, 2, args.join(" "));
      assert.strictEqual(result.stdout, "");
      assert.notStrictEqual(result.stderr, "");
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
