const test = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { parse, JsonParseError } = require("../scripts/jsonparse.js");

const CLI = path.join(__dirname, "..", "scripts", "jsonparse.js");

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

function bad(text, pattern, options) {
  assert.throws(() => parse(text, options), (e) => {
    assert.ok(e instanceof JsonParseError, `${JSON.stringify(text)} threw ${e}`);
    if (pattern) assert.match(e.message, pattern);
    return true;
  });
}

test("scalars", () => {
  assert.strictEqual(parse("null"), null);
  assert.strictEqual(parse(" true "), true);
  assert.strictEqual(parse("false"), false);
  assert.strictEqual(parse("0"), 0);
  assert.ok(Object.is(parse("-0"), -0));
  assert.strictEqual(parse("12.5e-1"), 1.25);
  assert.strictEqual(parse("1E+3"), 1000);
  assert.strictEqual(parse('"hi"'), "hi");
});

test("containers", () => {
  assert.deepStrictEqual(parse("[]"), []);
  assert.deepStrictEqual(parse("{}"), {});
  assert.deepStrictEqual(parse('[1, [2, [3]], {"a": [true]}]'), [1, [2, [3]], { a: [true] }]);
  assert.deepStrictEqual(parse('{"a":1,"b":{"c":null}}'), { a: 1, b: { c: null } });
});

test("string escapes", () => {
  assert.strictEqual(parse('"\\"\\\\\\/\\b\\f\\n\\r\\t"'), '"\\/\b\f\n\r\t');
  assert.strictEqual(parse('"\\u0041\\u00e9\\u20AC"'), "Aé€");
  assert.strictEqual(parse('"\\ud83d\\ude00"'), "\u{1F600}");
  assert.strictEqual(parse('"\u{1F600} café"'), "\u{1F600} café");
});

test("duplicate keys keep the last value, __proto__ is an ordinary key", () => {
  assert.deepStrictEqual(parse('{"a":1,"a":2}'), { a: 2 });
  const o = parse('{"__proto__": {"polluted": true}, "x": 1}');
  assert.strictEqual(Object.getPrototypeOf(o), Object.prototype);
  assert.strictEqual({}.polluted, undefined);
  assert.deepStrictEqual(Object.keys(o), ["__proto__", "x"]);
  assert.deepStrictEqual(Object.keys(JSON.parse('{"__proto__": {"polluted": true}, "x": 1}')), ["__proto__", "x"]);
});

test("a byte-order mark is tolerated", () => {
  assert.deepStrictEqual(parse("﻿[1]"), [1]);
});

test("errors carry offset, line and column", () => {
  try {
    parse('{\n  "a": 1,\n  "b": ]\n}');
    assert.fail("should have thrown");
  } catch (e) {
    assert.ok(e instanceof JsonParseError);
    assert.strictEqual(e.line, 3);
    assert.strictEqual(e.column, 8);
    assert.strictEqual(e.offset, 19);
    assert.match(e.message, /unexpected "\]" at line 3, column 8/);
  }
  // CRLF counts as one line break, lone CR as one too.
  try {
    parse("[1,\r\n\r\nx]");
  } catch (e) {
    assert.deepStrictEqual([e.line, e.column], [3, 1]);
  }
  try {
    parse("[1,\rx]");
  } catch (e) {
    assert.deepStrictEqual([e.line, e.column], [2, 1]);
  }
});

test("bad numbers", () => {
  for (const s of ["01", "-01", "00", "1.", ".5", "-", "+1", "1e", "1e+", "1.e3", "0x10", "1_000", "--1", "Infinity", "NaN", "-Infinity"]) bad(s);
  bad("01", /leading zeros/);
  bad("1.", /decimal point/);
  bad("1e5e", /./);
});

test("bad literals and structure", () => {
  for (const s of ["", "  ", "tru", "True", "nul", "nulll", "truex", "undefined", "[", "]", "{", "}", "[1,]", "[,1]", "[1 2]", "[1,,2]",
    '{"a"}', '{"a":}', '{"a":1,}', '{,}', '{a:1}', "{'a':1}", '{"a" 1}', '{"a":1 "b":2}', "1 2", "[] []", "{} x", "'a'"]) bad(s);
  bad("[1,]", /trailing comma/);
  bad('{"a":1,}', /trailing comma/);
  bad("{a:1}", /string key/);
  bad("[1 2]", /expected , or \]/);
  bad("", /end of input/);
});

test("bad strings", () => {
  for (const s of ['"abc', '"a\nb"', '"a\tb"', '"\\x41"', '"\\u12"', '"\\u12G4"', '"\\', '"\\a"', '"\u0001"']) bad(s);
  bad('"abc', /unterminated/);
  bad('"a\nb"', /control character/);
  bad('"\\q"', /invalid escape/);
  bad('"\\u12G4"', /\\u escape/);
});

test("comments are errors by default and allowed with the option", () => {
  bad("// hi\n1");
  bad("/* hi */ 1");
  assert.strictEqual(parse("// one\n1 // two", { comments: true }), 1);
  assert.deepStrictEqual(parse('[1, /* mid */ 2, // tail\n 3]', { comments: true }), [1, 2, 3]);
  assert.strictEqual(parse('"// not a comment"', { comments: true }), "// not a comment");
  bad("/* never closed", /unterminated comment/, { comments: true });
  bad("/ 1", null, { comments: true });
  bad("[1 /]", null, { comments: true });
});

test("trailing commas only with the option", () => {
  assert.deepStrictEqual(parse("[1,2,]", { trailingCommas: true }), [1, 2]);
  assert.deepStrictEqual(parse('{"a":1,}', { trailingCommas: true }), { a: 1 });
  bad("[,]", null, { trailingCommas: true });
  bad("[1,,]", null, { trailingCommas: true });
  bad('{,}', null, { trailingCommas: true });
});

test("nesting limit protects the stack", () => {
  const deep = (n) => "[".repeat(n) + "]".repeat(n);
  assert.doesNotThrow(() => parse(deep(512)));
  bad(deep(513), /nesting deeper than 512/);
  bad(deep(200000), /nesting/);
  bad('{"a":'.repeat(600) + "1" + "}".repeat(600), /nesting/);
  assert.doesNotThrow(() => parse(deep(10), { maxDepth: 10 }));
  bad(deep(11), /nesting deeper than 10/, { maxDepth: 10 });
});

test("a large document parses", () => {
  const items = [];
  for (let i = 0; i < 20000; i++) items.push({ id: i, name: `item ${i}`, tags: ["a", "b"], ok: i % 2 === 0, v: i / 7 });
  const text = JSON.stringify(items);
  assert.deepStrictEqual(parse(text), items);
});

test("reviver matches JSON.parse", () => {
  const text = '{"a":1,"b":[1,2,{"c":3}],"d":"x","e":null}';
  const fn = function (k, v) {
    return typeof v === "number" ? v * 10 : v;
  };
  assert.deepStrictEqual(parse(text, { reviver: fn }), JSON.parse(text, fn));
  const drop = (k, v) => (k === "b" ? undefined : v);
  assert.deepStrictEqual(parse(text, { reviver: drop }), JSON.parse(text, drop));
  const order = [];
  parse('{"a":[1,2],"b":3}', { reviver: (k, v) => (order.push(k), v) });
  const expected = [];
  JSON.parse('{"a":[1,2],"b":3}', (k, v) => (expected.push(k), v));
  assert.deepStrictEqual(order, expected);
  assert.throws(() => parse("1", { reviver: 5 }), TypeError);
  assert.throws(() => parse(5), TypeError);
});

test("agrees with JSON.parse on round-tripped random values", () => {
  const rand = rng(7);
  const alphabet = ['a', ' ', '"', "\\", "\n", "\t", "é", " ", "\u{1F600}", "\u0000", "/", "z"];
  function gen(depth) {
    const k = rand(depth > 3 ? 5 : 7);
    if (k === 0) return null;
    if (k === 1) return rand(2) === 0;
    if (k === 2) return [0, -0, 1, -1, 0.1, 1e21, 1e-7, 123456789.123, Number.MAX_VALUE, Number.MIN_VALUE, 5e-324][rand(11)] * (rand(3) ? 1 : -1);
    if (k === 3 || k === 4) {
      let s = "";
      for (let i = rand(8); i > 0; i--) s += alphabet[rand(alphabet.length)];
      return s;
    }
    if (k === 5) return Array.from({ length: rand(4) }, () => gen(depth + 1));
    const o = {};
    for (let i = rand(4); i > 0; i--) o[`k${rand(5)}`] = gen(depth + 1);
    return o;
  }
  for (let i = 0; i < 3000; i++) {
    const v = gen(0);
    for (const text of [JSON.stringify(v), JSON.stringify(v, null, 2), JSON.stringify(v, null, "\t")]) {
      if (text === undefined) continue;
      assert.deepStrictEqual(parse(text), JSON.parse(text), text);
    }
  }
});

test("accepts and rejects exactly what JSON.parse does on random mutations", () => {
  const rand = rng(11);
  const seeds = ['{"a":[1,2.5e3,-0,"x\\u00e9\\n",true,false,null],"b":{"c":{}}}', "[1, 2, [3, [4]], {\"k\": \"v\"}]", '"str\\"ing"', "-12.50E-3", "{}", "[[],[[]]]"];
  const junk = ['', ' ', ',', ':', '{', '}', '[', ']', '"', '\\', '0', '-', '.', 'e', 'E', '+', 'n', 't', 'x', '\n', ' ', '﻿', "'", "/", "*"];
  let accepted = 0;
  let rejected = 0;
  for (let i = 0; i < 30000; i++) {
    let s = seeds[rand(seeds.length)];
    for (let m = 1 + rand(3); m > 0; m--) {
      const at = rand(s.length + 1);
      const op = rand(3);
      if (op === 0) s = s.slice(0, at) + junk[rand(junk.length)] + s.slice(at);
      else if (op === 1) s = s.slice(0, at) + s.slice(at + 1);
      else s = s.slice(0, at) + junk[rand(junk.length)] + s.slice(at + 1);
    }
    let expected;
    try {
      expected = { ok: JSON.parse(s) };
    } catch {
      expected = null;
    }
    let got;
    try {
      got = { ok: parse(s) };
    } catch (e) {
      assert.ok(e instanceof JsonParseError, `${JSON.stringify(s)} threw ${e}`);
      assert.ok(Number.isInteger(e.line) && e.line >= 1 && e.column >= 1 && e.offset >= 0 && e.offset <= s.length, JSON.stringify(s));
      got = null;
    }
    // A leading byte-order mark is the one place JSON.parse is stricter.
    if (s.charCodeAt(0) === 0xfeff) continue;
    assert.strictEqual(got === null, expected === null, `disagree on ${JSON.stringify(s)}`);
    if (got) {
      assert.deepStrictEqual(got.ok, expected.ok, JSON.stringify(s));
      accepted++;
    } else rejected++;
  }
  assert.ok(accepted > 500 && rejected > 500, `accepted ${accepted}, rejected ${rejected}`);
});

test("CLI: valid input prints compact JSON", () => {
  const r = run([], '{ "a" : [1, 2 ,3] }');
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.out, '{"a":[1,2,3]}\n');
});

test("CLI: invalid input exits 1 with a position", () => {
  const r = run([], '{\n  "a": 1,\n}');
  assert.strictEqual(r.code, 1);
  assert.match(r.err, /trailing comma at line 3, column 1/);
  assert.strictEqual(r.out, "");
});

test("CLI: relaxed flags, files, and usage errors", () => {
  assert.strictEqual(run([], "[1,]").code, 1);
  assert.strictEqual(run(["--trailing-commas"], "[1,]").out, "[1]\n");
  assert.strictEqual(run(["--comments"], "// c\n[1]").out, "[1]\n");
  assert.strictEqual(run(["--relaxed"], "/* c */ [1,] // t").out, "[1]\n");
  const fs = require("node:fs");
  const os = require("node:os");
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "jp-")), "x.json");
  fs.writeFileSync(f, "﻿[true]");
  assert.strictEqual(run([f]).out, "[true]\n");
  const missing = run([f + ".nope"]);
  assert.strictEqual(missing.code, 2);
  assert.match(missing.err, /no such file/);
  assert.strictEqual(run(["--wat"]).code, 2);
  assert.strictEqual(run(["a", "b"]).code, 2);
  assert.strictEqual(run(["--help"]).code, 0);
});
