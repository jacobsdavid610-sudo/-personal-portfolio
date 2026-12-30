const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { x25519, publicKey, sharedSecret, BASE, P } = require("../scripts/x25519.js");

const CLI = path.join(__dirname, "..", "scripts", "x25519.js");
const PKCS8 = Buffer.from("302e020100300506032b656e04220420", "hex");
const SPKI = Buffer.from("302a300506032b656e032100", "hex");
const h = (text) => Buffer.from(text, "hex");

const nodePrivate = (raw) => crypto.createPrivateKey({ key: Buffer.concat([PKCS8, raw]), format: "der", type: "pkcs8" });
const nodePublic = (raw) => crypto.createPublicKey({ key: Buffer.concat([SPKI, raw]), format: "der", type: "spki" });
const nodeShared = (priv, pub) => crypto.diffieHellman({ privateKey: nodePrivate(priv), publicKey: nodePublic(pub) });
const nodePublicOf = (priv) => crypto.createPublicKey(nodePrivate(priv)).export({ format: "der", type: "spki" }).subarray(-32);

const le = (number) => Buffer.from(number.toString(16).padStart(64, "0"), "hex").reverse();

test("RFC 7748 section 5.2 vectors", () => {
  assert.strictEqual(
    x25519(h("a546e36bf0527c9d3b16154b82465edd62144c0ac1fc5a18506a2244ba449ac4"),
      h("e6db6867583030db3594c1a424b15f7c726624ec26b3353b10a903a6d0ab1c4c")).toString("hex"),
    "c3da55379de9c6908e94ea4df28d084f32eccf03491c71f754b4075577a28552",
  );
  assert.strictEqual(
    x25519(h("4b66e9d4d1b4673c5ad22691957d6af5c11b6421e0ea01d42ca4169e7918ba0d"),
      h("e5210f12786811d3f4b7959d0538ae2c31dbe7106fc03c3efc4cd549c715a493")).toString("hex"),
    "95cbde9476e8907d7aade45cb4b873f88b595a68799fa152e6f8f7647aac7957",
  );
});

test("RFC 7748 iterated vector, 1 and 1000 rounds", () => {
  let k = BASE;
  let u = BASE;
  for (let i = 1; i <= 1000; i++) {
    [k, u] = [x25519(k, u), k];
    if (i === 1) assert.strictEqual(k.toString("hex"), "422c8e7a6227d7bca1350b3e2bb7279f7897b87bb6854b783c60e80311ae3079");
  }
  assert.strictEqual(k.toString("hex"), "684cf59ba83309552800ef566f2f4d3c1c3887c49360e3875f2eb94d99532c51");
});

test("RFC 7748 section 6.1 Diffie-Hellman", () => {
  const alice = h("77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a");
  const bob = h("5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb");
  assert.strictEqual(publicKey(alice).toString("hex"), "8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a");
  assert.strictEqual(publicKey(bob).toString("hex"), "de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f");
  const expected = "4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742";
  assert.strictEqual(sharedSecret(alice, publicKey(bob)).toString("hex"), expected);
  assert.strictEqual(sharedSecret(bob, publicKey(alice)).toString("hex"), expected);
});

test("public keys and shared secrets match node:crypto", () => {
  for (let i = 0; i < 100; i++) {
    const a = crypto.randomBytes(32);
    const b = crypto.randomBytes(32);
    assert.deepStrictEqual(publicKey(a), Buffer.from(nodePublicOf(a)));
    assert.deepStrictEqual(sharedSecret(a, publicKey(b)), nodeShared(a, publicKey(b)));
  }
});

test("arbitrary peer points, including the twist, match node:crypto", () => {
  for (let i = 0; i < 100; i++) {
    const priv = crypto.randomBytes(32);
    const point = crypto.randomBytes(32); // about half are not on the curve itself
    assert.deepStrictEqual(sharedSecret(priv, point), nodeShared(priv, point));
  }
});

test("non-canonical u and the ignored top bit match node:crypto", () => {
  const priv = crypto.randomBytes(32);
  for (let extra = 2n; extra < 19n; extra++) {
    assert.deepStrictEqual(x25519(priv, le(P + extra)), x25519(priv, le(extra)));
    assert.deepStrictEqual(x25519(priv, le(P + extra)), nodeShared(priv, le(P + extra)));
  }
  const point = publicKey(crypto.randomBytes(32));
  const flipped = Buffer.from(point);
  flipped[31] |= 0x80;
  assert.deepStrictEqual(x25519(priv, flipped), x25519(priv, point));
});

test("clamped bits of the private key make no difference", () => {
  const base = crypto.randomBytes(32);
  const reference = publicKey(base);
  for (const [index, mask] of [[0, 1], [0, 2], [0, 4], [31, 64], [31, 128]]) {
    const changed = Buffer.from(base);
    changed[index] ^= mask;
    assert.deepStrictEqual(publicKey(changed), reference, `byte ${index} mask ${mask}`);
  }
  for (const [index, mask] of [[0, 8], [31, 32]]) {
    const changed = Buffer.from(base);
    changed[index] ^= mask;
    assert.notDeepStrictEqual(publicKey(changed), reference, `byte ${index} mask ${mask}`);
  }
});

test("small-order points give zeros from x25519 and are refused by sharedSecret", () => {
  const priv = crypto.randomBytes(32);
  for (const u of [0n, 1n, P - 1n, P, P + 1n]) {
    assert.deepStrictEqual(x25519(priv, le(u)), Buffer.alloc(32), String(u));
    assert.throws(() => sharedSecret(priv, le(u)), /small order/);
  }
});

test("inputs are not modified and bad inputs are rejected", () => {
  const priv = Buffer.alloc(32, 0xff);
  const point = Buffer.alloc(32, 0xff);
  x25519(priv, point);
  assert.deepStrictEqual(priv, Buffer.alloc(32, 0xff));
  assert.deepStrictEqual(point, Buffer.alloc(32, 0xff));
  assert.throws(() => x25519(Buffer.alloc(31), BASE), RangeError);
  assert.throws(() => x25519(priv, Buffer.alloc(33)), RangeError);
  assert.throws(() => publicKey("a".repeat(32)), TypeError);
});

test("command line", () => {
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
  const priv = crypto.randomBytes(32);
  const peer = publicKey(crypto.randomBytes(32));
  assert.strictEqual(run("pub", priv.toString("hex")).stdout.trim(), publicKey(priv).toString("hex"));
  const shared = run("shared", priv.toString("hex"), peer.toString("hex"));
  assert.strictEqual(shared.status, 0);
  assert.strictEqual(shared.stdout.trim(), sharedSecret(priv, peer).toString("hex"));
  assert.strictEqual(run().status, 2);
  assert.strictEqual(run("pub").status, 2);
  assert.strictEqual(run("shared", priv.toString("hex")).status, 2);
  assert.strictEqual(run("shared", priv.toString("hex"), peer.toString("hex"), "extra").status, 2);
  assert.strictEqual(run("pub", "zz").status, 1);
  const weak = run("shared", priv.toString("hex"), "0".repeat(64));
  assert.strictEqual(weak.status, 1);
  assert.match(weak.stderr, /small order/);
});
