const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { publicKey, isPublicKey, sign, verify, add, multiply, G, N, P } = require("../scripts/p256.js");

const CLI = path.join(__dirname, "..", "scripts", "p256.js");
const h = (text) => Buffer.from(text, "hex");
const b32 = (number) => h(number.toString(16).padStart(64, "0"));

const RFC_KEY = h("c9afa9d845ba75166b5c215767b1d6934e50c3db36e89b127b8a622b120f6721");

function nodeKeys(priv) {
  const pub = publicKey(priv);
  const jwk = {
    kty: "EC", crv: "P-256",
    x: pub.subarray(1, 33).toString("base64url"), y: pub.subarray(33).toString("base64url"),
  };
  return {
    privateKey: { key: crypto.createPrivateKey({ key: { ...jwk, d: priv.toString("base64url") }, format: "jwk" }), dsaEncoding: "ieee-p1363" },
    publicKey: { key: crypto.createPublicKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" },
  };
}

test("RFC 6979 A.2.5 public key and signatures", () => {
  assert.strictEqual(
    publicKey(RFC_KEY).toString("hex"),
    "04" + "60fed4ba255a9d31c961eb74c6356d68c049b8923b61fa6ce669622e60f29fb6" +
      "7903fe1008b8bc99a41ae9e95628bc64f2f1b20c2d7e9f5177a3c294d4462299",
  );
  assert.strictEqual(
    sign("sample", RFC_KEY).toString("hex"),
    "efd48b2aacb6a8fd1140dd9cd45e81d69d2c877b56aaf991c34d0ea84eaf3716" +
      "f7cb1c942d657c41d436c7a1b6e29f65f3e900dbb9aff4064dc4ab2f843acda8",
  );
  assert.strictEqual(
    sign("test", RFC_KEY).toString("hex"),
    "f1abb023518351cd71d881567b1ea663ed3efcf6c5132b354f28d3b0b7d38367" +
      "019f4113742a2b14bd25926b49c649155f267e60d3814b4c0cc84250e46f0083",
  );
});

test("public keys match node:crypto", () => {
  for (let i = 0; i < 40; i++) {
    const ecdh = crypto.createECDH("prime256v1");
    const expected = ecdh.generateKeys();
    const raw = ecdh.getPrivateKey();
    const priv = Buffer.concat([Buffer.alloc(32 - raw.length), raw]);
    assert.deepStrictEqual(publicKey(priv), expected);
  }
});

test("signatures verify in both directions", () => {
  for (let i = 0; i < 20; i++) {
    const priv = crypto.randomBytes(32);
    const message = crypto.randomBytes(i * 7);
    const keys = nodeKeys(priv);
    assert.ok(crypto.verify("sha256", message, keys.publicKey, sign(message, priv)));
    assert.ok(verify(message, crypto.sign("sha256", message, keys.privateKey), publicKey(priv)));
  }
});

test("any single damaged byte is refused", () => {
  const pub = publicKey(RFC_KEY);
  const signature = sign("sample", RFC_KEY);
  for (let i = 0; i < 64; i++) {
    const bad = Buffer.from(signature);
    bad[i] ^= 1;
    assert.strictEqual(verify("sample", bad, pub), false, `signature byte ${i}`);
  }
  for (let i = 0; i < 65; i++) {
    const bad = Buffer.from(pub);
    bad[i] ^= 1;
    assert.strictEqual(verify("sample", signature, bad), false, `public key byte ${i}`);
  }
  assert.strictEqual(verify("samplf", signature, pub), false);
});

test("r and s must be from 1 to n - 1, and n - s is also valid", () => {
  const pub = publicKey(RFC_KEY);
  const signature = sign("test", RFC_KEY);
  const r = signature.subarray(0, 32);
  const s = BigInt("0x" + signature.subarray(32).toString("hex"));
  assert.strictEqual(verify("test", Buffer.concat([r, b32(N - s)]), pub), true);
  assert.strictEqual(verify("test", Buffer.concat([r, b32(s + N)]), pub), false); // s is small enough to fit
  for (const bad of [0n, N]) {
    assert.strictEqual(verify("test", Buffer.concat([b32(bad), b32(s)]), pub), false);
    assert.strictEqual(verify("test", Buffer.concat([r, b32(bad)]), pub), false);
  }
});

test("public keys must be reduced and on the curve", () => {
  const power = (base, exponent) => {
    let result = 1n;
    for (; exponent > 0n; exponent >>= 1n) {
      if (exponent & 1n) result = (result * base) % P;
      base = (base * base) % P;
    }
    return result;
  };
  const b = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
  // a point with a tiny x, so that x + p still fits in 32 bytes
  let x = 0n;
  let y;
  for (;;) {
    const square = (((x * x * x - 3n * x + b) % P) + P) % P;
    y = power(square, (P + 1n) / 4n);
    if ((y * y) % P === square) break;
    x++;
  }
  const encode = (px, py) => Buffer.concat([Buffer.from([4]), b32(px), b32(py)]);
  assert.strictEqual(isPublicKey(encode(x, y)), true);
  assert.strictEqual(isPublicKey(encode(x + P, y)), false);
  assert.strictEqual(isPublicKey(encode(x, y + 1n)), false);
  assert.strictEqual(isPublicKey(publicKey(RFC_KEY)), true);
});

test("a padded signature and one that reaches infinity are refused", () => {
  const pub = publicKey(RFC_KEY);
  const signature = sign("sample", RFC_KEY);
  // find a message whose s starts with a zero byte, then drop or pad that byte
  let message;
  let short;
  for (let i = 0; short === undefined; i++) {
    message = `message ${i}`;
    const candidate = sign(message, RFC_KEY);
    if (candidate[32] === 0) short = candidate;
  }
  assert.strictEqual(verify(message, short, pub), true);
  assert.strictEqual(verify(message, Buffer.concat([short.subarray(0, 32), short.subarray(33)]), pub), false);
  assert.strictEqual(verify("sample", Buffer.concat([signature.subarray(0, 32), Buffer.alloc(1), signature.subarray(32)]), pub), false);

  // r = -z / d makes u1 G + u2 Q the point at infinity
  const d = BigInt("0x" + RFC_KEY.toString("hex"));
  const z = BigInt("0x" + crypto.createHash("sha256").update("sample").digest("hex"));
  let inverse = 1n;
  for (let base = d, e = N - 2n; e > 0n; e >>= 1n) {
    if (e & 1n) inverse = (inverse * base) % N;
    base = (base * base) % N;
  }
  const r = (N - ((z * inverse) % N)) % N;
  assert.strictEqual(verify("sample", Buffer.concat([b32(r), b32(1n)]), pub), false);
});

test("point arithmetic edge cases", () => {
  const minusG = [G[0], P - G[1]];
  assert.strictEqual(add(G, minusG), null);
  assert.deepStrictEqual(add(G, null), G);
  assert.deepStrictEqual(add(null, G), G);
  assert.strictEqual(multiply(N, G), null);
  assert.deepStrictEqual(multiply(N - 1n, G), minusG);
  assert.deepStrictEqual(multiply(N + 1n, G), G);
});

test("bad keys, lengths and types", () => {
  for (const bad of [Buffer.alloc(32), b32(N), Buffer.alloc(31, 1), Buffer.alloc(33, 1)]) {
    assert.throws(() => publicKey(bad), RangeError);
    assert.throws(() => sign("x", bad), RangeError);
  }
  assert.doesNotThrow(() => publicKey(b32(N - 1n)));
  assert.throws(() => publicKey("x".repeat(32)), TypeError);
  assert.throws(() => verify("x", "y", publicKey(RFC_KEY)), TypeError);
  const signature = sign("x", RFC_KEY);
  assert.strictEqual(verify("x", signature.subarray(1), publicKey(RFC_KEY)), false);
  assert.strictEqual(verify("x", signature, publicKey(RFC_KEY).subarray(0, 64)), false);
});

test("command line", () => {
  const run = (args, input) => spawnSync(process.execPath, [CLI, ...args], { input, encoding: "utf8" });
  const key = RFC_KEY.toString("hex");
  const pub = publicKey(RFC_KEY).toString("hex");
  const signature = sign("sample", RFC_KEY).toString("hex");
  assert.strictEqual(run(["pub", key]).stdout.trim(), pub);
  assert.strictEqual(run(["sign", key], "sample").stdout.trim(), signature);
  assert.strictEqual(run(["verify", pub, signature], "sample").status, 0);
  const wrong = run(["verify", pub, signature], "other");
  assert.strictEqual(wrong.status, 1);
  assert.strictEqual(wrong.stdout.trim(), "invalid");
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "p256-"));
  try {
    const file = path.join(folder, "m");
    fs.writeFileSync(file, "sample");
    assert.strictEqual(run(["sign", key, file]).stdout.trim(), signature);
    assert.strictEqual(run(["sign", key, path.join(folder, "missing")]).status, 2);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
  assert.strictEqual(run([]).status, 2);
  assert.strictEqual(run(["pub"]).status, 2);
  assert.strictEqual(run(["pub", key, "extra"]).status, 2);
  assert.strictEqual(run(["pub", "zz"]).status, 2);
});
