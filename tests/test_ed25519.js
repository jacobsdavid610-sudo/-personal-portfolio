const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { publicKey, sign, verify, L } = require("../scripts/ed25519.js");

const CLI = path.join(__dirname, "..", "scripts", "ed25519.js");
const PKCS8 = Buffer.from("302e020100300506032b657004220420", "hex");
const SPKI = Buffer.from("302a300506032b6570032100", "hex");

const nodePrivate = (seed) => crypto.createPrivateKey({ key: Buffer.concat([PKCS8, seed]), format: "der", type: "pkcs8" });
const nodePublic = (pub) => crypto.createPublicKey({ key: Buffer.concat([SPKI, pub]), format: "der", type: "spki" });
const nodeSign = (message, seed) => crypto.sign(null, message, nodePrivate(seed));
const nodeVerify = (message, sig, pub) => {
  try {
    return crypto.verify(null, message, nodePublic(pub), sig);
  } catch {
    return false;
  }
};

test("RFC 8032 test vectors 1 and 2", () => {
  const seed1 = Buffer.from("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60", "hex");
  assert.strictEqual(publicKey(seed1).toString("hex"), "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a");
  assert.strictEqual(
    sign(Buffer.alloc(0), seed1).toString("hex"),
    "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b",
  );
  const seed2 = Buffer.from("4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb", "hex");
  assert.strictEqual(publicKey(seed2).toString("hex"), "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c");
  assert.strictEqual(
    sign(Buffer.from("72", "hex"), seed2).toString("hex"),
    "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00",
  );
});

test("public keys and signatures are identical to node:crypto", () => {
  for (let i = 0; i < 25; i++) {
    const seed = crypto.randomBytes(32);
    const message = crypto.randomBytes(crypto.randomInt(0, 300));
    const pub = publicKey(seed);
    const nodePub = nodePublic(pub).export({ format: "der", type: "spki" }).subarray(12);
    assert.deepStrictEqual(pub, nodePub);
    const sig = sign(message, seed);
    assert.deepStrictEqual(sig, nodeSign(message, seed));
    assert.strictEqual(verify(message, sig, pub), true);
  }
});

test("verification agrees with node:crypto on damaged signatures, messages and keys", () => {
  let accepted = 0;
  let rejected = 0;
  for (let i = 0; i < 40; i++) {
    const seed = crypto.randomBytes(32);
    const message = crypto.randomBytes(crypto.randomInt(0, 40));
    const pub = publicKey(seed);
    const sig = sign(message, seed);
    for (let trial = 0; trial < 12; trial++) {
      let m = message;
      let s = Buffer.from(sig);
      let k = Buffer.from(pub);
      const target = trial % 4;
      const bit = 1 << crypto.randomInt(8);
      if (target === 0) s[crypto.randomInt(32)] ^= bit; // the commitment
      else if (target === 1) s[32 + crypto.randomInt(32)] ^= bit; // the scalar
      else if (target === 2) k[crypto.randomInt(32)] ^= bit;
      else m = Buffer.concat([message, Buffer.from([1])]);
      const expected = nodeVerify(m, s, k);
      assert.strictEqual(verify(m, s, k), expected, `${s.toString("hex")} ${k.toString("hex")}`);
      expected ? accepted++ : rejected++;
    }
  }
  assert.strictEqual(accepted, 0);
  assert.strictEqual(rejected, 480);
});

test("a scalar that is not reduced is refused, as node:crypto does", () => {
  const seed = crypto.randomBytes(32);
  const message = Buffer.from("malleable");
  const pub = publicKey(seed);
  const sig = sign(message, seed);
  const s = BigInt("0x" + Buffer.from(sig.subarray(32)).reverse().toString("hex"));
  const bumped = Buffer.from(sig);
  Buffer.from((s + L).toString(16).padStart(64, "0"), "hex").reverse().copy(bumped, 32);
  assert.strictEqual(verify(message, sig, pub), true);
  assert.strictEqual(verify(message, bumped, pub), false);
  assert.strictEqual(nodeVerify(message, bumped, pub), false);
});

test("keys that are not points, or are written in a non-canonical way", () => {
  const seed = crypto.randomBytes(32);
  const sig = sign(Buffer.from("x"), seed);
  const bad = [
    Buffer.alloc(32, 0xff), // y is above p
    Buffer.concat([Buffer.from([2]), Buffer.alloc(31)]), // y = 2 is not on the curve
    Buffer.concat([Buffer.from([0]), Buffer.alloc(30), Buffer.from([0x80])]), // x = 0 with the sign bit set
  ];
  for (const key of bad) {
    assert.strictEqual(verify(Buffer.from("x"), sig, key), false, key.toString("hex"));
    assert.strictEqual(nodeVerify(Buffer.from("x"), sig, key), false);
  }
  for (let n = 0; n < 70; n++) {
    if (n !== 64) assert.strictEqual(verify("x", Buffer.alloc(n), publicKey(seed)), false);
    if (n !== 32) assert.strictEqual(verify("x", sig, Buffer.alloc(n)), false);
  }
});

test("identity point and its encodings: node:crypto is more lenient about keys than RFC 8032", () => {
  const encode = (y, sign = 0) => {
    const b = Buffer.alloc(32);
    for (let i = 0; i < 32; i++) b[i] = Number((y >> BigInt(8 * i)) & 0xffn);
    b[31] |= sign << 7;
    return b;
  };
  const p = 2n ** 255n - 19n;
  const identity = encode(1n);
  // RFC 8032 section 5.1.3 says to refuse y >= p, and x = 0 with the sign bit set.
  const strictlyInvalid = [encode(1n + p), encode(1n, 1), encode(p - 1n, 1)];
  const keys = [identity, encode(p - 1n), ...strictlyInvalid];
  const commitments = [identity, encode(1n + p), encode(1n, 1)];
  const base = Buffer.from("5866666666666666666666666666666666666666666666666666666666666666", "hex");
  const message = Buffer.from("m");
  let both = 0;
  let stricter = 0;
  for (const key of keys) {
    for (const [commit, scalar] of [...commitments.map((c) => [c, Buffer.alloc(32)]), [base, encode(1n)]]) {
      const sig = Buffer.concat([commit, scalar]);
      const ours = verify(message, sig, key);
      const theirs = nodeVerify(message, sig, key);
      const label = `${key.toString("hex")} ${sig.toString("hex")}`;
      if (strictlyInvalid.some((k) => k.equals(key))) {
        assert.strictEqual(ours, false, label);
        stricter += theirs;
      } else {
        assert.strictEqual(ours, theirs, label);
        both += ours;
      }
    }
  }
  // The identity key accepts at least these two forged signatures in both implementations.
  assert.ok(both >= 2, `${both} accepted by both`);
  assert.ok(stricter >= 1, "node accepts at least one encoding that is refused here");
});

test("a key or signature with a byte too many is refused", () => {
  const seed = crypto.randomBytes(32);
  const sig = sign("x", seed);
  const pub = publicKey(seed);
  assert.strictEqual(verify("x", Buffer.concat([sig, Buffer.from([0])]), pub), false);
  assert.strictEqual(verify("x", Buffer.concat([Buffer.from([0]), sig]), pub), false);
  assert.strictEqual(verify("x", sig, Buffer.concat([pub, Buffer.from([0])])), false);
  assert.strictEqual(verify("x", sig, pub), true);
});

test("random points as keys: both implementations accept or refuse alike", () => {
  const seed = crypto.randomBytes(32);
  const message = Buffer.from("m");
  const sig = sign(message, seed);
  for (let i = 0; i < 60; i++) {
    const key = crypto.randomBytes(32);
    assert.strictEqual(verify(message, sig, key), nodeVerify(message, sig, key));
  }
});

test("seeds and types", () => {
  assert.throws(() => publicKey(Buffer.alloc(31)), RangeError);
  assert.throws(() => sign("m", Buffer.alloc(33)), RangeError);
  assert.throws(() => sign(42, Buffer.alloc(32)), TypeError);
  const seed = Buffer.alloc(32, 7);
  assert.deepStrictEqual(sign("héllo", seed), sign(Buffer.from("héllo", "utf8"), seed));
});

test("command line", () => {
  const run = (args, input) => spawnSync(process.execPath, [CLI, ...args], { input, encoding: "utf8" });
  const seed = "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60";
  const pub = run(["pub", seed]).stdout.trim();
  assert.strictEqual(pub, "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ed-"));
  try {
    const file = path.join(dir, "msg");
    fs.writeFileSync(file, "hello");
    const signature = run(["sign", seed, file]).stdout.trim();
    assert.strictEqual(signature, sign(Buffer.from("hello"), Buffer.from(seed, "hex")).toString("hex"));
    const good = run(["verify", pub, signature, file]);
    assert.strictEqual(good.status, 0);
    assert.strictEqual(good.stdout, "valid\n");
    assert.strictEqual(run(["sign", seed], "hello").stdout.trim(), signature);
    const wrong = run(["verify", pub, signature], "hellp");
    assert.strictEqual(wrong.status, 1);
    assert.strictEqual(wrong.stdout, "invalid\n");
    for (const args of [[], ["pub"], ["pub", "zz"], ["sign", seed, file, "extra"], ["verify", pub, "00"],
      ["sign", seed, path.join(dir, "missing")], ["bogus"]]) {
      const result = run(args, "");
      assert.strictEqual(result.status, 2, args.join(" "));
      assert.notStrictEqual(result.stderr, "");
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
