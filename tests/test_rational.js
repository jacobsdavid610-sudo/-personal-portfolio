const test = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { Rational, RationalError, evaluate } = require("../scripts/rational.js");

const CLI = path.join(__dirname, "..", "scripts", "rational.js");

function run(args) {
  const r = spawnSync(process.execPath, [CLI, ...args]);
  return { code: r.status, out: r.stdout.toString().replace(/\r\n/g, "\n"), err: r.stderr.toString() };
}

const R = (n, d = 1) => new Rational(BigInt(n), BigInt(d));
const str = (x) => x.toString();

// Small deterministic generator.
function rng(seed) {
  let s = seed;
  return (n) => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return s % n;
  };
}
const randRat = (r) => R(r(41) - 20, r(12) + 1);

test("normalises: lowest terms, positive denominator, zero is 0/1", () => {
  assert.strictEqual(str(R(6, 8)), "3/4");
  assert.strictEqual(str(R(3, -6)), "-1/2");
  assert.strictEqual(str(R(-3, -6)), "1/2");
  assert.strictEqual(str(R(0, -5)), "0");
  assert.strictEqual(R(0, 7).den, 1n);
  assert.strictEqual(str(R(10, 5)), "2");
});

test("zero denominator is an error", () => {
  assert.throws(() => R(1, 0), RationalError);
  assert.throws(() => R(1).div(R(0)), /division by zero/);
  assert.throws(() => R(0).inv(), RationalError);
  assert.throws(() => R(0).pow(-1), RationalError);
});

test("instances are frozen", () => {
  assert.ok(Object.isFrozen(R(1, 2)));
});

test("parse: fractions, decimals, exponents, signs, spaces", () => {
  const cases = {
    "3/4": "3/4",
    "-3/4": "-3/4",
    "+7": "7",
    "1.25": "5/4",
    "-0.5": "-1/2",
    ".5": "1/2",
    "5.": "5",
    "1e3": "1000",
    "1e-3": "1/1000",
    "1.5E2": "150",
    "2.5e2/7": "250/7",
    "  6 / 8 ": "3/4",
    "0.10": "1/10",
    "007": "7",
  };
  for (const [input, want] of Object.entries(cases)) assert.strictEqual(str(Rational.parse(input)), want, input);
});

test("parse rejects junk", () => {
  for (const bad of ["", " ", ".", "e5", "1/0", "1/", "/2", "1//2", "1.2.3", "abc", "1e", "1/2/3", "--1", "1/-2", "1e99999999"]) {
    assert.throws(() => Rational.parse(bad), RationalError, JSON.stringify(bad));
  }
});

test("fromNumber is the exact double, not the decimal you typed", () => {
  assert.strictEqual(str(Rational.fromNumber(0.5)), "1/2");
  assert.strictEqual(str(Rational.fromNumber(-3)), "-3");
  const tenth = Rational.fromNumber(0.1);
  assert.strictEqual(str(tenth), "3602879701896397/36028797018963968");
  assert.ok(!tenth.equals(R(1, 10)));
  assert.strictEqual(Number(tenth.num) / Number(tenth.den), 0.1);
  assert.throws(() => Rational.fromNumber(NaN), RationalError);
  assert.throws(() => Rational.fromNumber(Infinity), RationalError);
});

test("from() accepts numbers, bigints, strings and rationals", () => {
  assert.strictEqual(str(Rational.from(7n)), "7");
  assert.strictEqual(str(Rational.from("1/4")), "1/4");
  assert.strictEqual(str(Rational.from(0.25)), "1/4");
  const x = R(1, 3);
  assert.strictEqual(Rational.from(x), x);
  assert.throws(() => Rational.from({}), TypeError);
});

test("0.1 + 0.2 is exactly 0.3 when parsed as decimals", () => {
  assert.ok(Rational.parse("0.1").add("0.2").equals("0.3"));
  assert.notStrictEqual(0.1 + 0.2, 0.3); // the float problem this avoids
});

test("arithmetic examples", () => {
  assert.strictEqual(str(R(1, 3).add(R(1, 6))), "1/2");
  assert.strictEqual(str(R(1, 2).sub(R(3, 4))), "-1/4");
  assert.strictEqual(str(R(2, 3).mul(R(9, 4))), "3/2");
  assert.strictEqual(str(R(2, 3).div(R(4, 9))), "3/2");
  assert.strictEqual(str(R(-2, 3).inv()), "-3/2");
  assert.strictEqual(str(R(-2, 3).abs()), "2/3");
  assert.strictEqual(str(R(2, 3).pow(3)), "8/27");
  assert.strictEqual(str(R(2, 3).pow(-2)), "9/4");
  assert.strictEqual(str(R(5, 7).pow(0)), "1");
  assert.strictEqual(str(R(0).pow(0)), "1");
  assert.throws(() => R(2).pow(1000000), RationalError);
});

test("field laws hold on 1,000 random triples", () => {
  const r = rng(7);
  for (let k = 0; k < 1000; k++) {
    const a = randRat(r);
    const b = randRat(r);
    const c = randRat(r);
    assert.ok(a.add(b).equals(b.add(a)));
    assert.ok(a.mul(b).equals(b.mul(a)));
    assert.ok(a.add(b).add(c).equals(a.add(b.add(c))));
    assert.ok(a.mul(b.add(c)).equals(a.mul(b).add(a.mul(c))));
    assert.ok(a.sub(b).add(b).equals(a));
    if (b.sign !== 0) assert.ok(a.div(b).mul(b).equals(a));
    assert.ok(a.add(a.neg()).equals(0));
    assert.ok(a.pow(3).equals(a.mul(a).mul(a)));
  }
});

test("comparison is exact and agrees with cross-multiplication", () => {
  assert.strictEqual(R(1, 3).cmp(R(333333, 1000000)), 1);
  assert.strictEqual(R(-1, 2).cmp(R(-1, 3)), -1);
  assert.strictEqual(R(2, 4).cmp(R(1, 2)), 0);
  const r = rng(8);
  for (let k = 0; k < 500; k++) {
    const a = randRat(r);
    const b = randRat(r);
    const want = Math.sign(Number(a.num * b.den - b.num * a.den));
    assert.strictEqual(a.cmp(b), want);
    assert.strictEqual(a.cmp(b) + b.cmp(a), 0);
  }
});

test("floor, ceil and round on both sides of zero", () => {
  const table = [
    ["7/2", 3n, 4n, 4n],
    ["-7/2", -4n, -3n, -4n],
    ["5/3", 1n, 2n, 2n],
    ["-5/3", -2n, -1n, -2n],
    ["1/3", 0n, 1n, 0n],
    ["-1/3", -1n, 0n, 0n],
    ["4", 4n, 4n, 4n],
    ["-4", -4n, -4n, -4n],
    ["0", 0n, 0n, 0n],
    ["1/2", 0n, 1n, 1n],
    ["-1/2", -1n, 0n, -1n],
  ];
  for (const [x, fl, ce, ro] of table) {
    const v = Rational.parse(x);
    assert.deepStrictEqual([v.floor(), v.ceil(), v.round()], [fl, ce, ro], x);
  }
});

test("toDecimal: terminating, repeating, negative, integer", () => {
  const table = {
    "1/2": "0.5",
    "1/3": "0.(3)",
    "1/6": "0.1(6)",
    "-1/6": "-0.1(6)",
    "1/7": "0.(142857)",
    "22/7": "3.(142857)",
    "1/8": "0.125",
    "5": "5",
    "-5/4": "-1.25",
    "1/12": "0.08(3)",
    "1/97": "0.(010309278350515463917525773195876288659793814432989690721649484536082474226804123711340206185567)",
  };
  for (const [x, want] of Object.entries(table)) assert.strictEqual(Rational.parse(x).toDecimal(200), want, x);
});

test("toDecimal cuts long expansions with ...", () => {
  assert.strictEqual(R(1, 97).toDecimal(5), "0.01030...");
  assert.strictEqual(R(1, 3).toDecimal(0), "0.(3)"); // at least one digit is always computed
});

test("toDecimal round trips: rebuilding the value from the digits", () => {
  const r = rng(9);
  for (let k = 0; k < 400; k++) {
    const x = R(r(2001) - 1000, r(300) + 1);
    const text = x.toDecimal(1000);
    assert.ok(!text.endsWith("..."), text);
    const m = /^(-?)(\d+)(?:\.(\d*)(?:\((\d+)\))?)?$/.exec(text);
    assert.ok(m, text);
    const [, sign, ip, nonRep = "", rep = ""] = m;
    let v = R(BigInt(ip));
    if (nonRep) v = v.add(R(BigInt(nonRep), 10n ** BigInt(nonRep.length)));
    if (rep) {
      // 0.ab(cd) = 0.ab + cd / (10^len(ab) * (10^len(cd) - 1))
      v = v.add(R(BigInt(rep), 10n ** BigInt(nonRep.length) * (10n ** BigInt(rep.length) - 1n)));
    }
    if (sign) v = v.neg();
    assert.ok(v.equals(x), `${x} -> ${text}`);
  }
});

test("continued fractions", () => {
  assert.deepStrictEqual(R(355, 113).continuedFraction(), [3n, 7n, 16n]);
  assert.deepStrictEqual(R(-7, 3).continuedFraction(), [-3n, 1n, 2n]);
  assert.deepStrictEqual(R(5).continuedFraction(), [5n]);
  assert.deepStrictEqual(R(1, 2).continuedFraction(), [0n, 2n]);
  assert.strictEqual(str(Rational.fromContinuedFraction([3, 7, 16])), "355/113");
  assert.throws(() => Rational.fromContinuedFraction([]), RationalError);
});

test("continued fraction round trip on 500 random values", () => {
  const r = rng(10);
  for (let k = 0; k < 500; k++) {
    const x = R(r(100001) - 50000, r(5000) + 1);
    const cf = x.continuedFraction();
    assert.ok(Rational.fromContinuedFraction(cf).equals(x), String(x));
    for (const t of cf.slice(1)) assert.ok(t >= 1n);
  }
});

test("limitDenominator picks the closest fraction", () => {
  assert.strictEqual(str(Rational.parse("3.14159265358979").limitDenominator(100)), "311/99");
  assert.strictEqual(str(Rational.fromNumber(Math.PI).limitDenominator(1000)), "355/113");
  assert.strictEqual(str(Rational.fromNumber(Math.PI).limitDenominator(10)), "22/7");
  assert.strictEqual(str(Rational.fromNumber(Math.PI).limitDenominator(1)), "3");
  assert.strictEqual(str(R(1, 3).limitDenominator(10)), "1/3"); // already small enough
  assert.throws(() => R(1, 3).limitDenominator(0), RationalError);
});

test("limitDenominator matches a brute-force search", () => {
  const r = rng(11);
  for (let k = 0; k < 150; k++) {
    const x = R(r(2001) - 1000, r(400) + 1 + 50);
    const maxDen = r(40) + 1;
    const got = x.limitDenominator(maxDen);
    assert.ok(got.den <= BigInt(maxDen));
    let bestDist = null;
    for (let d = 1; d <= maxDen; d++) {
      // The best numerator for denominator d is one of the two nearest integers to x*d.
      const base = x.mul(R(d)).floor();
      for (const n of [base, base + 1n]) {
        const dist = R(n, d).sub(x).abs();
        if (bestDist === null || dist.cmp(bestDist) < 0) bestDist = dist;
      }
    }
    assert.ok(got.sub(x).abs().equals(bestDist), `${x} with max ${maxDen}: got ${got}`);
  }
});

test("big numbers stay exact", () => {
  const x = R(1, 3).pow(200);
  assert.strictEqual(x.den, 3n ** 200n);
  assert.ok(x.mul(R(3).pow(200)).equals(1));
  assert.strictEqual(str(Rational.parse("123456789012345678901234567890.5")), "246913578024691357802469135781/2");
});

// --- expressions ---

test("evaluate: precedence, associativity and unary minus", () => {
  const table = {
    "1 + 2 * 3": "7",
    "(1 + 2) * 3": "9",
    "10 - 4 - 3": "3",
    "100 / 10 / 5": "2",
    "2 ^ 3 ^ 2": "512",
    "-2 ^ 2": "-4",
    "(-2) ^ 2": "4",
    "2 ^ -1": "1/2",
    "2 * -3": "-6",
    "- - 3": "3",
    "+5": "5",
    "1/3 + 1/6": "1/2",
    "0.1 + 0.2": "3/10",
    "1e-3 * 1000": "1",
    "(1/2)^10": "1/1024",
    "  7  ": "7",
    "2^0": "1",
  };
  for (const [expr, want] of Object.entries(table)) assert.strictEqual(str(evaluate(expr)), want, expr);
});

test("evaluate: errors", () => {
  const bad = ["", "  ", "1 +", "* 2", "(1", "1)", "1 2", "1 / 0", "2 ^ 0.5", "2 ^ (1/2)", "1 $ 2", "()", "1 ^", "0 ^ -1"];
  for (const expr of bad) assert.throws(() => evaluate(expr), RationalError, JSON.stringify(expr));
});

// --- CLI ---

test("CLI prints the fraction and the decimal", () => {
  assert.deepStrictEqual(run(["1/3", "+", "1/6"]), { code: 0, out: "1/2\n= 0.5\n", err: "" });
  assert.deepStrictEqual(run(["7 / 6"]), { code: 0, out: "7/6\n= 1.1(6)\n", err: "" });
  assert.deepStrictEqual(run(["2", "^", "10"]), { code: 0, out: "1024\n", err: "" });
});

test("CLI --digits caps long expansions", () => {
  const r = run(["--digits", "4", "1/97"]);
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.out, "1/97\n= 0.0103...\n");
});

test("CLI errors", () => {
  let r = run(["1/0"]);
  assert.strictEqual(r.code, 1);
  assert.match(r.err, /rational: division by zero/);
  assert.strictEqual(r.out, "");
  assert.strictEqual(run(["1 +"]).code, 1);
  assert.strictEqual(run([]).code, 2);
  assert.strictEqual(run(["--digits"]).code, 2);
  assert.strictEqual(run(["--digits", "x", "1"]).code, 2);
  assert.strictEqual(run(["--help"]).code, 0);
});
