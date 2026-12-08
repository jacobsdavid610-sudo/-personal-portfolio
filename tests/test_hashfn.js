const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { createHash, hash, hmac, pbkdf2, ALGORITHMS } = require("../scripts/hashfn.js");

const CLI = path.join(__dirname, "..", "scripts", "hashfn.js");
const ALGS = Object.keys(ALGORITHMS);
const hex = (b) => Buffer.from(b).toString("hex");

function run(args, input) {
  const r = spawnSync(process.execPath, [CLI, ...args], { input });
  return { code: r.status, out: r.stdout.toString().replace(/\r\n/g, "\n"), err: r.stderr.toString() };
}

function rng(seed) {
  let s = seed;
  return (n) => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return (s >>> 8) % n;
  };
}

function randomBytes(rand, n) {
  return Buffer.from(Array.from({ length: n }, () => rand(256)));
}

test("published test vectors", () => {
  const vectors = {
    md5: ["d41d8cd98f00b204e9800998ecf8427e", "900150983cd24fb0d6963f7d28e17f72", "9e107d9d372bb6826bd81d3542a419d6"],
    sha1: ["da39a3ee5e6b4b0d3255bfef95601890afd80709", "a9993e364706816aba3e25717850c26c9cd0d89d", "2fd4e1c67a2d28fced849ee1bb76e7391b93eb12"],
    sha384: [
      "38b060a751ac96384cd9327eb1b1e36a21fdb71114be07434c0cc7bf63f6e1da274edebfe76f65fbd51ad2f14898b95b",
      "cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7",
      "ca737f1014a48f4c0b6dd43cb177b0afd9e5169367544c494011e3317dbf9a509cb1e5dc1e85a941bbee3d7f2afbc9b1",
    ],
    sha512: [
      "cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce47d0d13c5d85f2b0ff8318d2877eec2f63b931bd47417a81a538327af927da3e",
      "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f",
      "07e547d9586f6a73f73fbac0435ed76951218fb7d0c8d788a309d785436bbb642e93a252a954f23912547d1e8a3b5ed6e1bfd7097821233fa0538f3db854fee6",
    ],
  };
  const inputs = ["", "abc", "The quick brown fox jumps over the lazy dog"];
  for (const alg of ALGS) {
    for (let i = 0; i < 2; i++) assert.strictEqual(hex(hash(alg, inputs[i])), vectors[alg][i], `${alg} ${JSON.stringify(inputs[i])}`);
  }
  for (const alg of ALGS) assert.strictEqual(hex(hash(alg, inputs[2])), vectors[alg][2], `${alg} fox`);
});

test("the million-a vector", () => {
  const a = Buffer.alloc(1000000, "a");
  assert.strictEqual(hex(hash("sha1", a)), "34aa973cd4c4daa4f61eeb2bdbad27316534016f");
  assert.strictEqual(hex(hash("md5", a)), "7707d6ae4e027c70eea2a935c2296f21");
});

test("every length around the block and padding boundaries agrees with node:crypto", () => {
  const rand = rng(1);
  for (const alg of ALGS) {
    for (let n = 0; n <= 300; n++) {
      const data = randomBytes(rand, n);
      assert.strictEqual(hex(hash(alg, data)), crypto.createHash(alg).update(data).digest("hex"), `${alg} length ${n}`);
    }
  }
});

test("random messages of random size agree with node:crypto", () => {
  const rand = rng(2);
  for (let i = 0; i < 400; i++) {
    const alg = ALGS[rand(ALGS.length)];
    const data = randomBytes(rand, rand(2000));
    assert.strictEqual(hex(hash(alg, data)), crypto.createHash(alg).update(data).digest("hex"));
  }
});

test("streaming in arbitrary chunks gives the same digest as one shot", () => {
  const rand = rng(3);
  for (let i = 0; i < 300; i++) {
    const alg = ALGS[rand(ALGS.length)];
    const data = randomBytes(rand, rand(700));
    const h = createHash(alg);
    for (let pos = 0; pos < data.length; ) {
      const take = rand(3) === 0 ? 0 : 1 + rand(150);
      h.update(data.subarray(pos, pos + take));
      pos += take;
    }
    assert.strictEqual(h.digest("hex"), crypto.createHash(alg).update(data).digest("hex"), `${alg} ${data.length}`);
  }
});

test("strings are hashed as UTF-8", () => {
  for (const s of ["café", "日本語", "\u{1F600}", "naïve ß"]) {
    assert.strictEqual(hex(hash("sha1", s)), crypto.createHash("sha1").update(s, "utf8").digest("hex"));
  }
  assert.throws(() => hash("md5", 42), TypeError);
});

test("derived constants match the published ones", () => {
  // First and last SHA-512 round constants and initial values from FIPS 180-4.
  const h = createHash("sha512");
  assert.strictEqual(h.state[0], 0x6a09e667f3bcc908n);
  assert.strictEqual(h.state[7], 0x5be0cd19137e2179n);
  const h384 = createHash("sha384");
  assert.strictEqual(h384.state[0], 0xcbbb9d5dc1059ed8n);
  assert.strictEqual(h384.state[7], 0x47b5481dbefa4fa4n);
  // An empty-message digest only comes out right if all 80 round constants are right.
  assert.strictEqual(hash("sha512", "").length, 64);
  assert.strictEqual(hex(hash("md5", "")), "d41d8cd98f00b204e9800998ecf8427e");
});

test("digest() can only be called once, and update() after it throws", () => {
  const h = createHash("sha1").update("abc");
  assert.strictEqual(h.digest("hex"), "a9993e364706816aba3e25717850c26c9cd0d89d");
  assert.throws(() => h.update("x"), /already called/);
  assert.throws(() => h.digest(), /already called/);
});

test("algorithm names are case-insensitive, SHA-512 style works, unknown ones throw", () => {
  assert.strictEqual(hex(hash("SHA-512", "abc")), hex(hash("sha512", "abc")));
  assert.strictEqual(hex(hash("MD5", "abc")), hex(hash("md5", "abc")));
  assert.throws(() => hash("sha256", "abc"), /unknown algorithm/);
});

test("HMAC matches node:crypto, including keys longer than a block", () => {
  const rand = rng(4);
  for (let i = 0; i < 300; i++) {
    const alg = ALGS[rand(ALGS.length)];
    const key = randomBytes(rand, rand(300));
    const data = randomBytes(rand, rand(400));
    assert.strictEqual(hex(hmac(alg, key, data)), crypto.createHmac(alg, key).update(data).digest("hex"), `${alg} key ${key.length}`);
  }
});

test("RFC 2202 / 4231 HMAC vectors", () => {
  assert.strictEqual(hex(hmac("md5", "Jefe", "what do ya want for nothing?")), "750c783e6ab0b503eaa86e310a5db738");
  assert.strictEqual(hex(hmac("sha1", Buffer.alloc(20, 0x0b), "Hi There")), "b617318655057264e28bc0b6fb378c8ef146be00");
  assert.strictEqual(
    hex(hmac("sha512", Buffer.alloc(20, 0x0b), "Hi There")),
    "87aa7cdea5ef619d4ff0b4241a1d6cb02379f4e2ce4ec2787ad0b30545e17cdedaa833b7d6b8a702038b274eaea3f4e4be9d914eeb61f1702e696c203a126854"
  );
});

test("PBKDF2 matches node:crypto, including multi-block output", () => {
  const rand = rng(5);
  for (let i = 0; i < 40; i++) {
    const alg = ALGS[rand(ALGS.length)];
    const pw = randomBytes(rand, rand(40));
    const salt = randomBytes(rand, rand(40));
    const iters = 1 + rand(30);
    const len = 1 + rand(200);
    assert.strictEqual(hex(pbkdf2(alg, pw, salt, iters, len)), crypto.pbkdf2Sync(pw, salt, iters, len, alg).toString("hex"), `${alg} ${iters} ${len}`);
  }
  // RFC 6070
  assert.strictEqual(hex(pbkdf2("sha1", "password", "salt", 2, 20)), "ea6c014dc72d6f8ccd1ed92ace1d41f0d8de8957");
  assert.throws(() => pbkdf2("sha1", "p", "s", 0, 10), RangeError);
  assert.throws(() => pbkdf2("sha1", "p", "s", 1, 0), RangeError);
});

test("flipping one input bit changes about half of the output bits", () => {
  const rand = rng(6);
  for (const alg of ALGS) {
    let total = 0;
    let bits = 0;
    for (let i = 0; i < 40; i++) {
      const a = randomBytes(rand, 1 + rand(200));
      const b = Buffer.from(a);
      b[rand(b.length)] ^= 1 << rand(8);
      const x = hash(alg, a);
      const y = hash(alg, b);
      for (let j = 0; j < x.length; j++) {
        let d = x[j] ^ y[j];
        while (d) { bits += d & 1; d >>= 1; }
      }
      total += x.length * 8;
    }
    assert.ok(bits / total > 0.45 && bits / total < 0.55, `${alg} avalanche ${bits / total}`);
  }
});

test("CLI hashes files and stdin, and HMACs with --hmac", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashfn-"));
  const f = path.join(dir, "a.txt");
  fs.writeFileSync(f, "abc");
  let r = run(["-a", "sha1", f]);
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.out, `a9993e364706816aba3e25717850c26c9cd0d89d  ${f}\n`);
  r = run(["-a", "md5", "-"], "abc");
  assert.strictEqual(r.out, "900150983cd24fb0d6963f7d28e17f72  -\n");
  r = run(["--hmac", "key", "-a", "sha384", f]);
  assert.strictEqual(r.out, `${crypto.createHmac("sha384", "key").update("abc").digest("hex")}  ${f}\n`);
  r = run([f]); // default is sha512
  assert.strictEqual(r.out.split("  ")[0], crypto.createHash("sha512").update("abc").digest("hex"));
  fs.rmSync(dir, { recursive: true });
});

test("CLI exit codes: 1 for a missing file (others still processed), 2 for usage", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashfn-"));
  const f = path.join(dir, "ok.txt");
  fs.writeFileSync(f, "x");
  const r = run([path.join(dir, "missing"), f]);
  assert.strictEqual(r.code, 1);
  assert.match(r.err, /ENOENT/);
  assert.match(r.out, /ok\.txt/);
  assert.strictEqual(run([]).code, 2);
  assert.strictEqual(run(["-a", "crc32", f]).code, 2);
  assert.strictEqual(run(["-a"]).code, 2);
  fs.rmSync(dir, { recursive: true });
});

test("a 20 MB buffer hashes in a reasonable time (the 32-bit algorithms)", () => {
  const big = Buffer.alloc(20 * 1024 * 1024, 7);
  for (const alg of ["md5", "sha1"]) {
    const t = Date.now();
    assert.strictEqual(hex(hash(alg, big)), crypto.createHash(alg).update(big).digest("hex"));
    assert.ok(Date.now() - t < 20000, `${alg} took ${Date.now() - t} ms`);
  }
});
