const test = require("node:test");
const assert = require("node:assert");
const net = require("node:net");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { parse, parseNetwork, fromBigInt, fromBytes, Address, Ipv6Error } = require("../scripts/ipv6.js");

const CLI = path.join(__dirname, "..", "scripts", "ipv6.js");

function run(args) {
  const r = spawnSync(process.execPath, [CLI, ...args]);
  return { code: r.status, out: r.stdout.toString().replace(/\r\n/g, "\n"), err: r.stderr.toString() };
}

function rng(seed) {
  let s = seed;
  return (n) => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return (s >>> 8) % n;
  };
}

function bad(text, pattern) {
  assert.throws(() => parse(text), (e) => {
    assert.ok(e instanceof Ipv6Error, `${JSON.stringify(text)} threw ${e}`);
    if (pattern) assert.match(e.message, pattern);
    return true;
  });
}

function whatwg(text) {
  // The URL parser normalises IPv6 hosts: lower case, longest zero run compressed.
  return new URL(`http://[${text}]/`).hostname.slice(1, -1);
}

function randomAddress(rand) {
  // Mix of dense and sparse groups so zero runs of every length and position turn up.
  const g = [];
  for (let i = 0; i < 8; i++) {
    const k = rand(4);
    g.push(k === 0 ? rand(65536) : k === 1 ? 0 : k === 2 ? rand(16) : [0xffff, 0x100, 0xff00][rand(3)]);
  }
  return g;
}

test("parses the common forms", () => {
  assert.strictEqual(parse("::").value, 0n);
  assert.strictEqual(parse("::1").value, 1n);
  assert.strictEqual(parse("1::").value, 1n << 112n);
  assert.strictEqual(parse("2001:db8::1").value, (0x20010db8n << 96n) | 1n);
  assert.strictEqual(parse("1:2:3:4:5:6:7:8").value, 0x00010002000300040005000600070008n);
  assert.strictEqual(parse("::ffff:1.2.3.4").value, 0xffff01020304n);
  assert.strictEqual(parse("1:2:3:4:5:6:1.2.3.4").value, 0x000100020003000400050006_01020304n);
  assert.strictEqual(parse("::1.2.3.4").value, 0x01020304n);
  assert.strictEqual(parse("FE80::ABCD").value, parse("fe80::abcd").value);
  assert.strictEqual(parse("0001:0002:0003:0004:0005:0006:0007:0008").value, parse("1:2:3:4:5:6:7:8").value);
  assert.strictEqual(parse("1:2:3:4:5:6:7::").value, 0x0001000200030004000500060007_0000n);
  assert.strictEqual(parse("::2:3:4:5:6:7:8").value, 0x0002000300040005000600070008n);
});

test("zones", () => {
  const a = parse("fe80::1%eth0");
  assert.strictEqual(a.zone, "eth0");
  assert.strictEqual(a.toString(), "fe80::1%eth0");
  assert.strictEqual(a.toString("full"), "fe80:0000:0000:0000:0000:0000:0000:0001%eth0");
  assert.ok(a.equals(parse("fe80::1")));
  bad("fe80::1%");
  bad("fe80::1%a b");
  bad("fe80::1%a%b");
});

test("rejects bad input with a useful message", () => {
  const cases = ["", " ", "1.2.3.4", "1::2::3", ":::", "1:::2", ":1:2:3:4:5:6:7", "1:2:3:4:5:6:7:", "1:2:3:4:5:6:7", "1:2:3:4:5:6:7:8:9",
    "12345::", "g::1", "::1.2.3", "::1.2.3.4.5", "::1.2.3.256", "::1.2.3.04", "::01.2.3.4", "::1.2.3.-4", "1.2.3.4::", "::1.2.3.4:1", "1:2:3:4:5:6:7:8::",
    "1:2:3:4:5:6:1.2.3.4:5", "::ffff:1.2.3.4.", "1::2:", ":1::2", "::-1", "::1 ", " ::1", "[::1]", "::1/64", "1:2:3:4::5:6:7:8"];
  for (const c of cases) bad(c);
  bad("1::2::3", /more than one ::/);
  bad("12345::", /bad group "12345"/);
  bad("::1.2.3.256", /above 255/);
  bad("1:2:3:4:5:6:7", /expected 8 groups, found 7/);
  bad("1:2:3:4:5:6:7:8:9", /expected 8 groups/);
  bad("g::1", /unexpected character "g" at position 0/);
  bad("", /empty/);
  assert.throws(() => parse(5), TypeError);
});

test("validity agrees with net.isIPv6 on hand-picked and random strings", () => {
  const rand = rng(1);
  const alphabet = ["0", "1", "a", "F", "ffff", "12345", ":", "::", ":", ".", "1.2.3.4", "256", "00", "%", "eth0", "g", "-", " "];
  let valid = 0;
  for (let i = 0; i < 40000; i++) {
    let s = "";
    for (let n = 1 + rand(9); n > 0; n--) s += alphabet[rand(alphabet.length)];
    let ours = true;
    try {
      parse(s);
    } catch (e) {
      assert.ok(e instanceof Ipv6Error, `${JSON.stringify(s)}: ${e}`);
      ours = false;
    }
    assert.strictEqual(ours, net.isIPv6(s), `disagree on ${JSON.stringify(s)}`);
    if (ours) valid++;
  }
  assert.ok(valid > 200, `only ${valid} valid strings were generated`);
});

test("valid forms of random addresses always parse, in every spelling", () => {
  const rand = rng(2);
  for (let i = 0; i < 3000; i++) {
    const g = randomAddress(rand);
    const want = g.reduce((v, x) => (v << 16n) | BigInt(x), 0n);
    assert.strictEqual(parse(g.map((x) => x.toString(16)).join(":")).value, want);
    assert.strictEqual(parse(g.map((x) => x.toString(16).padStart(4, "0").toUpperCase()).join(":")).value, want);
    // Compress any zero run (not just the longest) with ::
    for (let s = 0; s < 8; s++) {
      for (let e = s + 1; e <= 8; e++) {
        if (g.slice(s, e).every((x) => x === 0) && rand(6) === 0) {
          const text = g.slice(0, s).map((x) => x.toString(16)).join(":") + "::" + g.slice(e).map((x) => x.toString(16)).join(":");
          assert.strictEqual(parse(text).value, want, text);
        }
      }
    }
    // Dotted tail
    const tail = `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;
    assert.strictEqual(parse(g.slice(0, 6).map((x) => x.toString(16)).join(":") + ":" + tail).value, want);
  }
});

test("canonical form matches the WHATWG URL serializer and round-trips", () => {
  const rand = rng(3);
  let compressed = 0;
  let single = 0;
  for (let i = 0; i < 5000; i++) {
    const g = randomAddress(rand);
    const full = g.map((x) => x.toString(16).padStart(4, "0")).join(":");
    const a = parse(full);
    const canon = a.toString();
    // The URL serializer renders ::ffff:a.b.c.d in hex, the same as ours.
    assert.strictEqual(canon, whatwg(full), full);
    assert.strictEqual(parse(canon).value, a.value);
    assert.strictEqual(parse(a.toString("full")).value, a.value);
    assert.strictEqual(a.toString("full"), full);
    assert.strictEqual(canon, canon.toLowerCase());
    if (canon.includes("::")) compressed++;
    if (g.filter((x) => x === 0).length === 1) single++;
  }
  assert.ok(compressed > 500 && single > 100, `compressed ${compressed}, single ${single}`);
});

test("RFC 5952 rules", () => {
  const s = (t) => parse(t).toString();
  assert.strictEqual(s("2001:0db8:0000:0000:0000:0000:0000:0001"), "2001:db8::1");
  assert.strictEqual(s("2001:db8:0:1:1:1:1:1"), "2001:db8:0:1:1:1:1:1"); // a single zero group is not compressed
  assert.strictEqual(s("2001:0:0:1:0:0:0:1"), "2001:0:0:1::1"); // the longest run wins
  assert.strictEqual(s("2001:db8:0:0:1:0:0:1"), "2001:db8::1:0:0:1"); // the first of equal runs wins
  assert.strictEqual(s("0:0:0:0:0:0:0:0"), "::");
  assert.strictEqual(s("0:0:0:0:0:0:0:1"), "::1");
  assert.strictEqual(s("1:0:0:0:0:0:0:0"), "1::");
  assert.strictEqual(s("ABCD:EF01::"), "abcd:ef01::");
  assert.strictEqual(s("1:2:3:4:5:6:0:8"), "1:2:3:4:5:6:0:8");
});

test("mixed style only changes IPv4-mapped addresses", () => {
  assert.strictEqual(parse("::ffff:1.2.3.4").toString("mixed"), "::ffff:1.2.3.4");
  assert.strictEqual(parse("::ffff:0102:0304").toString("mixed"), "::ffff:1.2.3.4");
  assert.strictEqual(parse("::ffff:1.2.3.4").toString(), "::ffff:102:304");
  assert.strictEqual(parse("2001:db8::1").toString("mixed"), "2001:db8::1");
  assert.strictEqual(parse("::1.2.3.4").toString("mixed"), "::102:304");
  for (const t of ["::ffff:0.0.0.0", "::ffff:255.255.255.255", "::ffff:10.0.0.1"]) assert.strictEqual(parse(parse(t).toString("mixed")).value, parse(t).value);
  assert.throws(() => parse("::1").toString("fancy"), Ipv6Error);
});

test("bytes, BigInt and construction", () => {
  const a = parse("2001:db8::ff00:42:8329");
  assert.deepStrictEqual([...a.bytes()], [0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0xff, 0x00, 0x00, 0x42, 0x83, 0x29]);
  assert.ok(fromBytes(a.bytes()).equals(a));
  assert.ok(fromBigInt(a.value).equals(a));
  assert.strictEqual(fromBigInt((1n << 128n) - 1n).toString(), "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff");
  assert.throws(() => fromBigInt(-1n), Ipv6Error);
  assert.throws(() => fromBigInt(1n << 128n), Ipv6Error);
  assert.throws(() => fromBigInt(5), Ipv6Error);
  assert.throws(() => fromBytes(Buffer.alloc(15)), Ipv6Error);
  a.zone = "x"; // addresses are frozen; the assignment is ignored (this file is not in strict mode)
  assert.strictEqual(a.zone, null);
  assert.ok(Object.isFrozen(a));
  const rand = rng(4);
  for (let i = 0; i < 500; i++) {
    const b = Buffer.alloc(16);
    for (let k = 0; k < 16; k++) b[k] = rand(256);
    const x = fromBytes(b);
    assert.ok(x.bytes().equals(b));
    assert.ok(parse(x.toString()).equals(x));
  }
});

test("kinds", () => {
  const k = (t) => parse(t).kind();
  assert.strictEqual(k("::"), "unspecified");
  assert.strictEqual(k("::1"), "loopback");
  assert.strictEqual(k("ff02::1"), "multicast");
  assert.strictEqual(k("fe80::1"), "link-local");
  assert.strictEqual(k("febf:ffff::"), "link-local");
  assert.strictEqual(k("fec0::1"), "global"); // site-local is deprecated, just outside fe80::/10
  assert.strictEqual(k("fc00::1"), "unique-local");
  assert.strictEqual(k("fd12:3456::1"), "unique-local");
  assert.strictEqual(k("fe00::1"), "global");
  assert.strictEqual(k("::ffff:8.8.8.8"), "ipv4-mapped");
  assert.strictEqual(k("2001:db8::1"), "documentation");
  assert.strictEqual(k("2001:db9::1"), "global");
  assert.strictEqual(k("2606:4700::1111"), "global");
});

test("reverse DNS names", () => {
  assert.strictEqual(parse("2001:db8::567:89ab").arpa(), "b.a.9.8.7.6.5.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.8.b.d.0.1.0.0.2.ip6.arpa");
  assert.strictEqual(parse("::1").arpa(), "1.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.ip6.arpa");
  assert.strictEqual(parse("::").arpa().split(".").length, 34);
});

test("networks: range, size and masking", () => {
  const n = parseNetwork("2001:db8:abcd:1234::/48");
  assert.strictEqual(n.toString(), "2001:db8:abcd::/48");
  assert.strictEqual(n.first.toString(), "2001:db8:abcd::");
  assert.strictEqual(n.last.toString(), "2001:db8:abcd:ffff:ffff:ffff:ffff:ffff");
  assert.strictEqual(n.size, 1n << 80n);
  assert.strictEqual(parseNetwork("::/0").size, 1n << 128n);
  assert.strictEqual(parseNetwork("::/0").last.toString(), "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff");
  assert.strictEqual(parseNetwork("::1/128").size, 1n);
  assert.strictEqual(parseNetwork("::1/128").last.toString(), "::1");
  assert.strictEqual(parseNetwork("fe80::1/10").toString(), "fe80::/10");
  assert.strictEqual(n.hadHostBits, true);
  assert.strictEqual(parseNetwork("2001:db8::/32").hadHostBits, false);
  assert.throws(() => parseNetwork("2001:db8:abcd:1234::/48", { strict: true }), /bits set after the prefix.*did you mean 2001:db8:abcd::\/48/);
  assert.doesNotThrow(() => parseNetwork("2001:db8::/32", { strict: true }));
});

test("network errors", () => {
  for (const t of ["2001:db8::", "2001:db8::/", "2001:db8::/129", "2001:db8::/-1", "2001:db8::/1x", "2001:db8::/0064", "bad/64", "fe80::1%eth0/64", "::/1/2"]) {
    assert.throws(() => parseNetwork(t), Ipv6Error, t);
  }
  assert.throws(() => parseNetwork(5), TypeError);
});

test("contains and overlaps agree with brute-force prefix comparison", () => {
  const rand = rng(5);
  const bin = (v) => v.toString(2).padStart(128, "0");
  for (let i = 0; i < 4000; i++) {
    const len = rand(129);
    const base = fromBigInt(BigInt("0x" + Array.from({ length: 32 }, () => rand(16).toString(16)).join("")));
    const n = parseNetwork(`${base}/${len}`);
    // Pick a point sometimes inside (by copying the prefix), sometimes random.
    let v;
    if (rand(2)) {
      const noise = BigInt("0x" + Array.from({ length: 32 }, () => rand(16).toString(16)).join(""));
      v = (n.address.value | (noise & ((1n << BigInt(128 - len)) - 1n)));
    } else v = BigInt("0x" + Array.from({ length: 32 }, () => rand(16).toString(16)).join(""));
    const expect = bin(v).slice(0, len) === bin(n.address.value).slice(0, len);
    assert.strictEqual(n.contains(fromBigInt(v)), expect, `${n} ${fromBigInt(v)}`);
    assert.strictEqual(n.contains(fromBigInt(v).toString()), expect);
  }
  const a = parseNetwork("2001:db8::/32");
  assert.ok(a.contains(parseNetwork("2001:db8:1::/48")));
  assert.ok(!a.contains(parseNetwork("2001::/16")));
  assert.ok(a.overlaps(parseNetwork("2001::/16")));
  assert.ok(!a.overlaps(parseNetwork("2001:db9::/32")));
  assert.ok(a.contains(a.first) && a.contains(a.last));
  assert.ok(!a.contains(fromBigInt(a.last.value + 1n)));
  assert.ok(!a.contains(fromBigInt(a.first.value - 1n)));
});

test("subnets partition the parent exactly", () => {
  const n = parseNetwork("2001:db8::/32");
  const subs = n.subnets(36);
  assert.strictEqual(subs.length, 16);
  assert.strictEqual(subs[0].toString(), "2001:db8::/36");
  assert.strictEqual(subs[1].toString(), "2001:db8:1000::/36");
  assert.strictEqual(subs[15].toString(), "2001:db8:f000::/36");
  for (let i = 0; i < subs.length; i++) {
    assert.ok(n.contains(subs[i]));
    if (i > 0) assert.strictEqual(subs[i].first.value, subs[i - 1].last.value + 1n); // contiguous
    for (let j = i + 1; j < subs.length; j++) assert.ok(!subs[i].overlaps(subs[j]));
  }
  assert.strictEqual(subs[0].first.value, n.first.value);
  assert.strictEqual(subs[15].last.value, n.last.value);
  assert.strictEqual(n.subnets(32).length, 1);
  assert.strictEqual(parseNetwork("::1/127").subnets(128).length, 2);
  assert.throws(() => n.subnets(31), Ipv6Error);
  assert.throws(() => n.subnets(129), Ipv6Error);
  assert.throws(() => n.subnets(64), /would make 4294967296 subnets/);
  assert.strictEqual(n.subnets(48).length, 65536);
});

test("CLI: addresses", () => {
  const r = run(["2001:0DB8:0:0:0:0:0:1"]);
  assert.strictEqual(r.code, 0);
  assert.match(r.out, /^2001:db8::1\n {2}full: 2001:0db8:0000:0000:0000:0000:0000:0001\n {2}kind: documentation\n {2}arpa: 1\.0\.0\.0\./);
  assert.match(run(["::ffff:1.2.3.4"]).out, /^::ffff:102:304\n/);
  assert.strictEqual(run(["::1", "fe80::1"]).out.split("\n").filter((l) => l && !l.startsWith(" ")).length, 2);
});

test("CLI: prefixes, --contains and errors", () => {
  assert.match(run(["2001:db8::/126"]).out, /^2001:db8::\/126\n {2}first: 2001:db8::\n {2}last: {2}2001:db8::3\n {2}size: {2}4\n/);
  const inside = run(["--contains", "2001:db8::/32", "2001:db8::1", "2001:db8:ffff::2"]);
  assert.strictEqual(inside.code, 0);
  assert.strictEqual(inside.out, "2001:db8::1\tinside 2001:db8::/32\n2001:db8:ffff::2\tinside 2001:db8::/32\n");
  const mixed = run(["--contains", "2001:db8::/32", "2001:db8::1", "2001:db9::1"]);
  assert.strictEqual(mixed.code, 1);
  assert.match(mixed.out, /2001:db9::1\toutside/);
  const bad1 = run(["1::2::3"]);
  assert.strictEqual(bad1.code, 2);
  assert.match(bad1.err, /ipv6: more than one ::/);
  assert.strictEqual(run([]).code, 2);
  assert.strictEqual(run(["--contains"]).code, 2);
  assert.strictEqual(run(["--wat", "::1"]).code, 2);
  assert.strictEqual(run(["--contains", "nonsense", "::1"]).code, 2);
  assert.strictEqual(run(["--help"]).code, 0);
});
