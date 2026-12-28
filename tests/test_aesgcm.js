const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { encrypt, decrypt, ctr, seal, open, AuthenticationError, SBOX } = require("../scripts/aesgcm.js");

const CLI = path.join(__dirname, "..", "scripts", "aesgcm.js");
const hex = (s) => Buffer.from(s, "hex");
const rnd = (n) => crypto.randomBytes(n);

function nodeSeal(key, nonce, pt, aad) {
  const c = crypto.createCipheriv(`aes-${key.length * 8}-gcm`, key, nonce);
  c.setAAD(aad);
  return Buffer.concat([c.update(pt), c.final(), c.getAuthTag()]);
}

test("S-box matches the published table at known points", () => {
  assert.strictEqual(SBOX[0x00], 0x63);
  assert.strictEqual(SBOX[0x01], 0x7c);
  assert.strictEqual(SBOX[0x53], 0xed);
  assert.strictEqual(SBOX[0xff], 0x16);
  assert.strictEqual(new Set(SBOX).size, 256);
});

test("FIPS 197 appendix C: all three key sizes", () => {
  const pt = hex("00112233445566778899aabbccddeeff");
  const cases = [
    ["000102030405060708090a0b0c0d0e0f", "69c4e0d86a7b0430d8cdb78070b4c55a"],
    ["000102030405060708090a0b0c0d0e0f1011121314151617", "dda97ca4864cdfe06eaf70a0ec0d7191"],
    ["000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f", "8ea2b7ca516745bfeafc49904b496089"],
  ];
  for (const [k, c] of cases) {
    assert.strictEqual(Buffer.from(encrypt(hex(k), pt)).toString("hex"), c);
    assert.strictEqual(Buffer.from(decrypt(hex(k), hex(c))).toString("hex"), "00112233445566778899aabbccddeeff");
  }
});

test("block cipher matches node:crypto ECB for 150 random keys and blocks", () => {
  for (let i = 0; i < 150; i++) {
    const key = rnd([16, 24, 32][i % 3]);
    const block = rnd(16);
    const want = crypto.createCipheriv(`aes-${key.length * 8}-ecb`, key, null).setAutoPadding(false).update(block);
    assert.strictEqual(Buffer.from(encrypt(key, block)).toString("hex"), want.toString("hex"));
    assert.strictEqual(Buffer.from(decrypt(key, want)).toString("hex"), block.toString("hex"));
  }
});

test("CTR matches node:crypto, including a counter that carries across bytes", () => {
  for (const keyLen of [16, 24, 32]) {
    for (const len of [0, 1, 15, 16, 17, 100]) {
      for (const tail of ["00", "ff", "fffe", "ffffffffffffffff"]) {
        const key = rnd(keyLen);
        const iv = Buffer.concat([rnd(16 - tail.length / 2), hex(tail)]);
        const data = rnd(len);
        const want = crypto.createCipheriv(`aes-${keyLen * 8}-ctr`, key, iv).update(data);
        assert.strictEqual(Buffer.from(ctr(key, iv, data)).toString("hex"), want.toString("hex"));
      }
    }
  }
});

test("GCM test cases 1, 2 and 4 from the original specification", () => {
  const zeroKey = Buffer.alloc(16);
  const zeroIv = Buffer.alloc(12);
  assert.strictEqual(seal(zeroKey, zeroIv, Buffer.alloc(0)).toString("hex"), "58e2fccefa7e3061367f1d57a4e7455a");
  assert.strictEqual(
    seal(zeroKey, zeroIv, Buffer.alloc(16)).toString("hex"),
    "0388dace60b6a392f328c2b971b2fe78" + "ab6e47d42cec13bdf53a67b21257bddf");
  const key = hex("feffe9928665731c6d6a8f9467308308");
  const iv = hex("cafebabefacedbaddecaf888");
  const pt = hex(
    "d9313225f88406e5a55909c5aff5269a86a7a9531534f7da2e4c303d8a318a72" +
    "1c3c0c95956809532fcf0e2449a6b525b16aedf5aa0de657ba637b39");
  const aad = hex("feedfacedeadbeeffeedfacedeadbeefabaddad2");
  const want =
    "42831ec2217774244b7221b784d0d49ce3aa212f2c02a4e035c17e2329aca12e" +
    "21d514b25466931c7d8f6a5aac84aa051ba30b396a0aac973d58e091" +
    "5bc94fbc3221a5db94fae95ae7121a47";
  assert.strictEqual(seal(key, iv, pt, aad).toString("hex"), want);
  assert.strictEqual(open(key, iv, hex(want), aad).toString("hex"), pt.toString("hex"));
});

test("sealed output is identical to node:crypto across key sizes, lengths and AAD", () => {
  let n = 0;
  for (const keyLen of [16, 24, 32]) {
    for (const len of [0, 1, 15, 16, 17, 31, 32, 33, 64, 100]) {
      for (const aadLen of [0, 1, 15, 16, 17, 40]) {
        const key = rnd(keyLen), iv = rnd(12), pt = rnd(len), aad = rnd(aadLen);
        const got = seal(key, iv, pt, aad);
        assert.strictEqual(got.toString("hex"), nodeSeal(key, iv, pt, aad).toString("hex"), `${keyLen}/${len}/${aadLen}`);
        assert.strictEqual(open(key, iv, got, aad).toString("hex"), pt.toString("hex"));
        n++;
      }
    }
  }
  assert.strictEqual(n, 180);
});

test("nonces that are not 12 bytes go through GHASH and agree with node:crypto", () => {
  for (const nonceLen of [1, 8, 11, 13, 16, 17, 60]) {
    for (const keyLen of [16, 32]) {
      const key = rnd(keyLen), iv = rnd(nonceLen), pt = rnd(37), aad = rnd(9);
      const got = seal(key, iv, pt, aad);
      assert.strictEqual(got.toString("hex"), nodeSeal(key, iv, pt, aad).toString("hex"), `nonce ${nonceLen}`);
      assert.strictEqual(open(key, iv, got, aad).toString("hex"), pt.toString("hex"));
    }
  }
});

test("every single-bit change to message, tag, AAD, key and nonce is rejected", () => {
  const key = rnd(16), iv = rnd(12), pt = rnd(40), aad = rnd(20);
  const sealed = seal(key, iv, pt, aad);
  const flip = (buf, bit) => { const c = Buffer.from(buf); c[bit >> 3] ^= 1 << (bit & 7); return c; };
  let tried = 0;
  for (let b = 0; b < sealed.length * 8; b++, tried++) assert.throws(() => open(key, iv, flip(sealed, b), aad), AuthenticationError);
  for (let b = 0; b < aad.length * 8; b++, tried++) assert.throws(() => open(key, iv, sealed, flip(aad, b)), AuthenticationError);
  for (let b = 0; b < key.length * 8; b++, tried++) assert.throws(() => open(flip(key, b), iv, sealed, aad), AuthenticationError);
  for (let b = 0; b < iv.length * 8; b++, tried++) assert.throws(() => open(key, flip(iv, b), sealed, aad), AuthenticationError);
  assert.strictEqual(tried, 56 * 8 + 160 + 128 + 96);
});

test("every truncation and an empty input are rejected", () => {
  const key = rnd(32), iv = rnd(12);
  const sealed = seal(key, iv, rnd(20), rnd(3));
  for (let n = 0; n < sealed.length; n++) {
    assert.throws(() => open(key, iv, sealed.subarray(0, n), Buffer.alloc(0)), AuthenticationError);
  }
});

test("argument checks", () => {
  const key = rnd(16), iv = rnd(12);
  assert.throws(() => seal(rnd(15), iv, Buffer.alloc(0)), RangeError);
  assert.throws(() => seal(rnd(20), iv, Buffer.alloc(0)), RangeError);
  assert.throws(() => seal(key, Buffer.alloc(0), Buffer.alloc(0)), RangeError);
  assert.throws(() => seal("0".repeat(32), iv, Buffer.alloc(0)), TypeError);
  assert.throws(() => seal(key, iv, "text"), TypeError);
  assert.throws(() => encrypt(key, rnd(15)), RangeError);
  assert.throws(() => ctr(key, rnd(12), rnd(4)), RangeError);
});

test("command line: seal, open, wrong tag exits 1, bad usage exits 2", () => {
  const key = rnd(16).toString("hex"), iv = rnd(12).toString("hex"), aad = "0102";
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aesgcm-"));
  try {
    const file = path.join(dir, "msg");
    fs.writeFileSync(file, "attack at dawn");
    const s = spawnSync(process.execPath, [CLI, "seal", key, iv, "--aad", aad, file]);
    assert.strictEqual(s.status, 0);
    const out = s.stdout.toString().trim();
    assert.strictEqual(out, nodeSeal(hex(key), hex(iv), Buffer.from("attack at dawn"), hex(aad)).toString("hex"));
    const o = spawnSync(process.execPath, [CLI, "open", key, iv, "--aad", aad], { input: out });
    assert.strictEqual(o.status, 0);
    assert.strictEqual(o.stdout.toString(), "attack at dawn");
    const bad = (out[0] === "0" ? "1" : "0") + out.slice(1);
    const r = spawnSync(process.execPath, [CLI, "open", key, iv, "--aad", aad], { input: bad });
    assert.strictEqual(r.status, 1);
    assert.strictEqual(r.stdout.length, 0);
    assert.strictEqual(spawnSync(process.execPath, [CLI, "seal", key]).status, 2);
    assert.strictEqual(spawnSync(process.execPath, [CLI, "seal", "zz", iv], { input: "x" }).status, 2);
    assert.strictEqual(spawnSync(process.execPath, [CLI, "seal", key, iv, "--aad"], { input: "x" }).status, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
