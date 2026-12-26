const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { chacha20, poly1305, seal, open, AuthenticationError } = require("../scripts/chacha20poly1305.js");

const CLI = path.join(__dirname, "..", "scripts", "chacha20poly1305.js");

function nodeSeal(key, nonce, plaintext, aad) {
  const cipher = crypto.createCipheriv("chacha20-poly1305", key, nonce, { authTagLength: 16 });
  cipher.setAAD(aad, { plaintextLength: plaintext.length });
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([body, cipher.getAuthTag()]);
}

function nodeStream(key, nonce, counter, data) {
  const iv = Buffer.alloc(16);
  iv.writeUInt32LE(counter, 0);
  nonce.copy(iv, 4);
  return Buffer.concat([crypto.createCipheriv("chacha20", key, iv).update(data)]);
}

test("RFC 8439 Poly1305 example (section 2.5.2)", () => {
  const key = Buffer.from("85d6be7857556d337f4452fe42d506a80103808afb0db2fd4abff6af4149f51b", "hex");
  const tag = poly1305(key, Buffer.from("Cryptographic Forum Research Group"));
  assert.strictEqual(tag.toString("hex"), "a8061dc1305136c6c22b8baf0c0127a9");
});

test("RFC 8439 ChaCha20 example (section 2.4.2)", () => {
  const key = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
  const nonce = Buffer.from("000000000000004a00000000", "hex");
  const text = "Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.";
  const out = chacha20(key, nonce, 1, Buffer.from(text));
  assert.strictEqual(out.subarray(0, 16).toString("hex"), "6e2e359a2568f98041ba0728dd0d6981");
  assert.strictEqual(chacha20(key, nonce, 1, out).toString(), text);
});

test("RFC 8439 AEAD example (section 2.8.2)", () => {
  const key = Buffer.from(Array.from({ length: 32 }, (_, i) => 0x80 + i));
  const nonce = Buffer.from("070000004041424344454647", "hex");
  const aad = Buffer.from("50515253c0c1c2c3c4c5c6c7", "hex");
  const text = "Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.";
  const sealed = seal(key, nonce, Buffer.from(text), aad);
  assert.strictEqual(sealed.subarray(-16).toString("hex"), "1ae10b594f09e26a7e902ecbd0600691");
  assert.strictEqual(sealed.subarray(0, 8).toString("hex"), "d31a8d34648e60db");
  assert.strictEqual(open(key, nonce, sealed, aad).toString(), text);
});

test("key stream matches node:crypto for every length and several counters", () => {
  for (const counter of [0, 1, 7, 0xfffffff0]) {
    const key = crypto.randomBytes(32);
    const nonce = crypto.randomBytes(12);
    for (let n = 0; n <= 200; n++) {
      const data = crypto.randomBytes(n);
      assert.deepStrictEqual(chacha20(key, nonce, counter, data), nodeStream(key, nonce, counter, data), `${counter} ${n}`);
    }
  }
});

test("sealed messages are identical to node:crypto, for every plaintext and aad length around the block sizes", () => {
  const key = crypto.randomBytes(32);
  const nonce = crypto.randomBytes(12);
  for (const n of [0, 1, 15, 16, 17, 31, 32, 33, 63, 64, 65, 127, 128, 129, 1000]) {
    for (const a of [0, 1, 15, 16, 17, 33]) {
      const plaintext = crypto.randomBytes(n);
      const aad = crypto.randomBytes(a);
      const mine = seal(key, nonce, plaintext, aad);
      assert.deepStrictEqual(mine, nodeSeal(key, nonce, plaintext, aad), `${n} ${a}`);
      assert.deepStrictEqual(open(key, nonce, mine, aad), plaintext);
    }
  }
});

test("every single-bit change to a sealed message, its aad, key or nonce is refused", () => {
  const key = crypto.randomBytes(32);
  const nonce = crypto.randomBytes(12);
  const aad = crypto.randomBytes(20);
  const sealed = seal(key, nonce, crypto.randomBytes(40), aad);
  const flip = (buf, bit) => {
    const copy = Buffer.from(buf);
    copy[bit >> 3] ^= 1 << (bit & 7);
    return copy;
  };
  for (let bit = 0; bit < sealed.length * 8; bit++) assert.throws(() => open(key, nonce, flip(sealed, bit), aad), AuthenticationError);
  for (let bit = 0; bit < aad.length * 8; bit++) assert.throws(() => open(key, nonce, sealed, flip(aad, bit)), AuthenticationError);
  for (let bit = 0; bit < 256; bit++) assert.throws(() => open(flip(key, bit), nonce, sealed, aad), AuthenticationError);
  for (let bit = 0; bit < 96; bit++) assert.throws(() => open(key, flip(nonce, bit), sealed, aad), AuthenticationError);
  for (let n = 0; n < sealed.length; n++) assert.throws(() => open(key, nonce, sealed.subarray(0, n), aad), AuthenticationError);
  assert.throws(() => open(key, nonce, Buffer.concat([sealed, Buffer.from([0])]), aad), AuthenticationError);
  assert.strictEqual(open(key, nonce, sealed, aad).length, 40);
});

test("Poly1305 on extreme inputs: all-ones blocks and the clamp", () => {
  // These stress the reduction mod 2^130 - 5. The expected values come from the definition
  // written a second way: schoolbook evaluation of the polynomial with a plain loop.
  const reference = (key, data) => {
    const r = BigInt("0x" + Buffer.from(key.subarray(0, 16)).reverse().toString("hex")) & 0x0ffffffc0ffffffc0ffffffc0fffffffn;
    const s = BigInt("0x" + Buffer.from(key.subarray(16)).reverse().toString("hex"));
    const p = (1n << 130n) - 5n;
    const blocks = [];
    for (let i = 0; i < data.length; i += 16) {
      const chunk = data.subarray(i, i + 16);
      blocks.push(BigInt("0x" + (chunk.length ? Buffer.from(chunk).reverse().toString("hex") : "0")) + (1n << BigInt(8 * chunk.length)));
    }
    // Horner's rule folded the other way round: sum of block_i * r^(n - i), taken mod p only at the end.
    let total = 0n;
    blocks.forEach((b, i) => {
      total += b * r ** BigInt(blocks.length - i);
    });
    const tag = ((total % p) + s) % (1n << 128n);
    return Buffer.from(tag.toString(16).padStart(32, "0"), "hex").reverse();
  };
  for (const fill of [0x00, 0xff, 0x80, 0x01]) {
    for (const n of [0, 1, 15, 16, 17, 48, 160]) {
      const key = Buffer.alloc(32, fill);
      const data = Buffer.alloc(n, 0xff);
      assert.deepStrictEqual(poly1305(key, data), reference(key, data), `${fill} ${n}`);
    }
  }
  for (let i = 0; i < 200; i++) {
    const key = crypto.randomBytes(32);
    const data = crypto.randomBytes(crypto.randomInt(0, 120));
    assert.deepStrictEqual(poly1305(key, data), reference(key, data));
  }
});

test("argument checks", () => {
  const key = Buffer.alloc(32);
  const nonce = Buffer.alloc(12);
  assert.throws(() => seal(Buffer.alloc(31), nonce, Buffer.alloc(1)), RangeError);
  assert.throws(() => seal(key, Buffer.alloc(11), Buffer.alloc(1)), RangeError);
  assert.throws(() => seal("key", nonce, Buffer.alloc(1)), TypeError);
  assert.throws(() => seal(key, nonce, "text"), TypeError);
  assert.throws(() => chacha20(key, nonce, -1, Buffer.alloc(1)), RangeError);
  assert.throws(() => chacha20(key, nonce, 2 ** 32, Buffer.alloc(1)), RangeError);
  assert.throws(() => chacha20(key, nonce, 2 ** 32 - 1, Buffer.alloc(65)), /wrap/);
  assert.doesNotThrow(() => chacha20(key, nonce, 2 ** 32 - 1, Buffer.alloc(64)));
  assert.throws(() => poly1305(Buffer.alloc(16), Buffer.alloc(1)), RangeError);
});

test("command line", () => {
  const run = (args, input) => spawnSync(process.execPath, [CLI, ...args], { input });
  const key = crypto.randomBytes(32);
  const nonce = crypto.randomBytes(12);
  const aad = crypto.randomBytes(5);
  const message = Buffer.from("attack at dawn");
  const common = [key.toString("hex"), nonce.toString("hex"), "--aad", aad.toString("hex")];
  const sealed = run(["seal", ...common], message);
  assert.strictEqual(sealed.status, 0);
  assert.strictEqual(sealed.stdout.toString().trim(), nodeSeal(key, nonce, message, aad).toString("hex"));
  const opened = run(["open", ...common], sealed.stdout);
  assert.strictEqual(opened.status, 0);
  assert.deepStrictEqual(opened.stdout, message);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-"));
  try {
    const file = path.join(dir, "msg");
    fs.writeFileSync(file, message);
    assert.strictEqual(run(["seal", ...common, file]).stdout.toString(), sealed.stdout.toString());
    const wrongAad = run(["open", key.toString("hex"), nonce.toString("hex")], sealed.stdout);
    assert.strictEqual(wrongAad.status, 1);
    assert.strictEqual(wrongAad.stdout.length, 0);
    assert.match(wrongAad.stderr.toString(), /authentication failed/);
    for (const args of [[], ["seal"], ["seal", "zz", nonce.toString("hex")], ["seal", key.toString("hex"), "00"],
      ["seal", ...common, file, "extra"], ["wrap", ...common], ["seal", ...common, path.join(dir, "missing")],
      ["seal", ...common.slice(0, 2), "--aad", "xyz"]]) {
      const result = run(args, "");
      assert.strictEqual(result.status, 2, args.join(" "));
      assert.strictEqual(result.stdout.length, 0);
    }
    assert.strictEqual(run(["open", ...common], "not hex").status, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
