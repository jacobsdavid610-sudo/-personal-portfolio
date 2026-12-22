const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { encode, decode, Base85Error } = require("../scripts/base85.js");

const CLI = path.join(__dirname, "..", "scripts", "base85.js");

function rng(seed) {
  let s = seed;
  return (n) => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return (s >>> 8) % n;
  };
}

function inputs() {
  const rand = rng(6);
  const list = [Buffer.alloc(0), Buffer.alloc(4), Buffer.alloc(9), Buffer.from([255, 255, 255, 255]), Buffer.from("hello")];
  for (let i = 0; i < 1500; i++) {
    // Many zero and 0xff bytes so the 'z' shortcut and the 32-bit limit are exercised.
    list.push(Buffer.from(Array.from({ length: rand(40) }, () => [0, 255, rand(256)][rand(3)])));
  }
  return list;
}

// Python's base64 module is the reference for Ascii85 and for RFC 1924 digits.
function python(cases) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "b85-"));
  try {
    const file = path.join(dir, "in.json");
    fs.writeFileSync(file, JSON.stringify(cases.map((b) => b.toString("hex"))));
    const code = `
import sys, json, base64
out = []
for h in json.load(open(sys.argv[1])):
    b = bytes.fromhex(h)
    out.append([base64.a85encode(b).decode("ascii"), base64.a85encode(b, adobe=True).decode("ascii"), base64.b85encode(b).decode("ascii")])
print(json.dumps(out))
`;
    const r = spawnSync("python", ["-I", "-c", code, file], { encoding: "utf8", maxBuffer: 1 << 26 });
    assert.strictEqual(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("encoders agree with Python and decoders invert them", () => {
  const cases = inputs();
  const want = python(cases);
  cases.forEach((b, i) => {
    const [a85, adobe, b85] = want[i];
    assert.strictEqual(encode(b), a85, `ascii85 ${b.toString("hex")}`);
    assert.strictEqual(encode(b, { adobe: true }), adobe, `adobe ${b.toString("hex")}`);
    assert.strictEqual(encode(b, { variant: "rfc1924" }), b85, `rfc1924 ${b.toString("hex")}`);
    assert.ok(decode(a85).equals(b), `decode ascii85 ${b.toString("hex")}`);
    assert.ok(decode(adobe, { adobe: true }).equals(b), `decode adobe ${b.toString("hex")}`);
    assert.ok(decode(b85, { variant: "rfc1924" }).equals(b), `decode rfc1924 ${b.toString("hex")}`);
  });
});

test("Z85 is the same digits as RFC 1924 under a different alphabet", () => {
  const rfc = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%&()*+-;<=>?@^_`{|}~";
  const z85 = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?&<>()[]{}@%$#";
  const rand = rng(7);
  for (let i = 0; i < 2000; i++) {
    const b = Buffer.from(Array.from({ length: 4 * rand(10) }, () => rand(256)));
    const viaRfc = [...encode(b, { variant: "rfc1924" })].map((c) => z85[rfc.indexOf(c)]).join("");
    assert.strictEqual(encode(b, { variant: "z85" }), viaRfc);
    assert.ok(decode(viaRfc, { variant: "z85" }).equals(b));
  }
});

test("known vectors", () => {
  // From the ZeroMQ Z85 specification.
  const bytes = Buffer.from("864FD26FB559F75B", "hex");
  assert.strictEqual(encode(bytes, { variant: "z85" }), "HelloWorld");
  assert.strictEqual(encode(Buffer.from("Man ")), "9jqo^");
  assert.strictEqual(encode(Buffer.alloc(8)), "zz");
  assert.strictEqual(encode(Buffer.alloc(0), { adobe: true }), "<~~>");
});

test("whitespace is ignored when decoding Ascii85, and wrapping works", () => {
  const data = Buffer.from(Array.from({ length: 200 }, (_, i) => i));
  const wrapped = encode(data, { wrap: 20 });
  assert.ok(wrapped.split("\n").every((l) => l.length <= 20));
  assert.ok(decode(wrapped).equals(data));
  assert.ok(decode(" 9j\tqo\r\n^ ").equals(Buffer.from("Man ")));
});

test("malformed input is a Base85Error", () => {
  const bad = [
    ["~~~~~", "ascii85"], // above 2^32
    ["s8W-\"", "ascii85"], // just above 0xffffffff
    ["9", "ascii85"], // one leftover digit
    ["9jq z", "ascii85"],
    ["9j{", "ascii85"],
    ["9jqzo^", "ascii85"], // z in the middle of a group would otherwise decode as zeros plus text
    ["9jqéo", "ascii85"],
    ["<~9jqo^", "ascii85"],
    ["9jqo^abc!", "rfc1924"], // not a whole group of digits, and an odd tail
    ["HelloWorl", "z85"],
    ["Helloé", "z85"],
    ["Hello|orld", "z85"],
  ];
  for (const [text, variant] of bad) assert.throws(() => decode(text, { variant }), Base85Error, `${text} (${variant})`);
  assert.throws(() => decode("9jqo^", { adobe: true }), Base85Error);
  assert.throws(() => encode(Buffer.alloc(3), { variant: "z85" }), Base85Error);
});

test("non-canonical final groups are rejected", () => {
  // "9jqo" decodes to "Man"; "9jqp" would decode to the same three bytes.
  assert.ok(decode("9jqo").equals(Buffer.from("Man")));
  assert.throws(() => decode("9jqp"), /non-canonical/);
});

test("argument errors", () => {
  assert.throws(() => encode("text"), TypeError);
  assert.throws(() => decode(Buffer.from("x")), TypeError);
  assert.throws(() => encode(Buffer.alloc(1), { variant: "nope" }), RangeError);
});

test("CLI encodes, decodes and reports errors", () => {
  const run = (args, input) => spawnSync(process.execPath, [CLI, ...args], { input });
  const data = Buffer.from(Array.from({ length: 1000 }, (_, i) => (i * 7) % 256));
  const text = run([], data).stdout;
  assert.ok(text.toString().split("\n").every((l) => l.length <= 75));
  assert.ok(run(["-d"], text).stdout.equals(data));
  assert.strictEqual(run(["--adobe"], Buffer.from("Man ")).stdout.toString(), "<~9jqo^~>\n");
  assert.ok(run(["-d", "--adobe"], Buffer.from("<~9jqo^~>")).stdout.equals(Buffer.from("Man ")));
  assert.strictEqual(run(["-d"], Buffer.from("9")).status, 1);
  assert.strictEqual(run(["--wat"]).status, 2);
});
