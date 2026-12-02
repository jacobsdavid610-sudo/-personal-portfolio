#!/usr/bin/env node
"use strict";
// Exact rational numbers on BigInt. Always stored in lowest terms with a
// positive denominator. Parses fractions, decimals and exponents, prints
// repeating decimals like 0.1(6), and has continued fractions plus
// limitDenominator. The CLI evaluates + - * / ^ expressions exactly.
// No dependencies.

const USAGE = `usage: rational.js [--digits N] EXPRESSION

Evaluates an exact expression with + - * / ^ (integer exponents) and
parentheses over integers, decimals (1.25, 1e-3) and fractions written with
division, e.g. "1/3 + 1/6". Prints the fraction and its decimal expansion.
  --digits N  cap on decimal digits shown (default 30)
Exit 0 on success, 1 for a bad expression or division by zero, 2 for a usage error.`;

class RationalError extends Error {}

const big = (n) => BigInt(n);
const babs = (n) => (n < 0n ? -n : n);

function gcd(a, b) {
  a = babs(a);
  b = babs(b);
  while (b) [a, b] = [b, a % b];
  return a;
}

// Floor division, since BigInt `/` truncates toward zero.
function floorDiv(a, b) {
  const q = a / b;
  return a % b !== 0n && a < 0n !== b < 0n ? q - 1n : q;
}

class Rational {
  constructor(num, den = 1n) {
    num = big(num);
    den = big(den);
    if (den === 0n) throw new RationalError("division by zero");
    if (den < 0n) {
      num = -num;
      den = -den;
    }
    const g = gcd(num, den) || 1n;
    this.num = num / g;
    this.den = den / g;
    Object.freeze(this);
  }

  static from(v) {
    if (v instanceof Rational) return v;
    if (typeof v === "bigint") return new Rational(v, 1n);
    if (typeof v === "number") return Rational.fromNumber(v);
    if (typeof v === "string") return Rational.parse(v);
    throw new TypeError(`cannot make a Rational from ${typeof v}`);
  }

  // The exact value of a double (so 0.1 is not 1/10).
  static fromNumber(x) {
    if (!Number.isFinite(x)) throw new RationalError(`not finite: ${x}`);
    if (Number.isInteger(x)) return new Rational(BigInt(x), 1n);
    let den = 1n;
    while (!Number.isInteger(x)) {
      x *= 2;
      den *= 2n;
    }
    return new Rational(BigInt(x), den);
  }

  // "3/4", "-7", "1.25", ".5", "1e-3", "2.5e2/7".
  static parse(text) {
    const s = String(text).trim();
    const m = /^([+-]?)(\d*\.?\d*(?:[eE][+-]?\d+)?)(?:\s*\/\s*(\d+))?$/.exec(s);
    if (!m || !/\d/.test(m[2].replace(/[eE].*$/, ""))) throw new RationalError(`not a number: ${JSON.stringify(s)}`);
    const [, sign, body, d] = m;
    const [mant, exp = "0"] = body.split(/[eE]/);
    const [ip, fp = ""] = mant.split(".");
    let num = BigInt((ip || "0") + fp);
    let den = 10n ** BigInt(fp.length);
    const e = Number(exp);
    if (!Number.isSafeInteger(e) || Math.abs(e) > 100000) throw new RationalError("exponent too large");
    if (e >= 0) num *= 10n ** BigInt(e);
    else den *= 10n ** BigInt(-e);
    if (d !== undefined) den *= BigInt(d);
    return new Rational(sign === "-" ? -num : num, den);
  }

  add(o) {
    o = Rational.from(o);
    return new Rational(this.num * o.den + o.num * this.den, this.den * o.den);
  }
  sub(o) {
    o = Rational.from(o);
    return new Rational(this.num * o.den - o.num * this.den, this.den * o.den);
  }
  mul(o) {
    o = Rational.from(o);
    return new Rational(this.num * o.num, this.den * o.den);
  }
  div(o) {
    o = Rational.from(o);
    if (o.num === 0n) throw new RationalError("division by zero");
    return new Rational(this.num * o.den, this.den * o.num);
  }
  neg() {
    return new Rational(-this.num, this.den);
  }
  abs() {
    return new Rational(babs(this.num), this.den);
  }
  inv() {
    return new Rational(1n, 1n).div(this);
  }
  pow(n) {
    n = big(n);
    if (n < 0n) return this.inv().pow(-n);
    if (n > 100000n) throw new RationalError("exponent too large");
    let result = new Rational(1n, 1n);
    let base = this;
    while (n) {
      if (n & 1n) result = result.mul(base);
      base = base.mul(base);
      n >>= 1n;
    }
    return result;
  }

  cmp(o) {
    o = Rational.from(o);
    const l = this.num * o.den;
    const r = o.num * this.den;
    return l < r ? -1 : l > r ? 1 : 0;
  }
  equals(o) {
    return this.cmp(o) === 0;
  }
  get sign() {
    return this.num < 0n ? -1 : this.num > 0n ? 1 : 0;
  }
  isInteger() {
    return this.den === 1n;
  }

  floor() {
    return floorDiv(this.num, this.den);
  }
  ceil() {
    return -floorDiv(-this.num, this.den);
  }
  // Round half away from zero.
  round() {
    const half = new Rational(1n, 2n);
    return this.sign < 0 ? -this.abs().add(half).floor() : this.add(half).floor();
  }

  // Continued fraction [a0; a1, a2, ...]; always ends with a term > 1 unless it is the only term.
  continuedFraction() {
    const out = [];
    let n = this.num;
    let d = this.den;
    while (d !== 0n) {
      const q = floorDiv(n, d);
      out.push(q);
      [n, d] = [d, n - q * d];
    }
    return out;
  }

  static fromContinuedFraction(terms) {
    if (!terms.length) throw new RationalError("empty continued fraction");
    let acc = Rational.from(terms[terms.length - 1]);
    for (let i = terms.length - 2; i >= 0; i--) acc = Rational.from(terms[i]).add(acc.inv());
    return acc;
  }

  // The closest fraction to this one whose denominator is at most maxDen
  // (same idea as Python's Fraction.limit_denominator).
  limitDenominator(maxDen) {
    maxDen = big(maxDen);
    if (maxDen < 1n) throw new RationalError("max denominator must be at least 1");
    if (this.den <= maxDen) return this;
    let [p0, q0, p1, q1] = [0n, 1n, 1n, 0n];
    let n = this.num;
    let d = this.den;
    for (;;) {
      const a = floorDiv(n, d);
      const q2 = q0 + a * q1;
      if (q2 > maxDen) break;
      [p0, q0, p1, q1] = [p1, q1, p0 + a * p1, q2];
      [n, d] = [d, n - a * d];
    }
    const k = floorDiv(maxDen - q0, q1);
    const b1 = new Rational(p0 + k * p1, q0 + k * q1);
    const b2 = new Rational(p1, q1);
    return b2.sub(this).abs().cmp(b1.sub(this).abs()) <= 0 ? b2 : b1;
  }

  toString() {
    return this.den === 1n ? `${this.num}` : `${this.num}/${this.den}`;
  }

  // Decimal expansion with a repeating block in parentheses, e.g. 1/6 -> "0.1(6)".
  // If more than maxDigits digits are needed, the result is cut and ends with "...".
  toDecimal(maxDigits = 30) {
    maxDigits = Math.max(1, maxDigits);
    const neg = this.num < 0n;
    let rem = babs(this.num);
    const den = this.den;
    const intPart = rem / den;
    rem %= den;
    const digits = [];
    const seen = new Map();
    let repeatAt = -1;
    while (rem !== 0n) {
      if (seen.has(rem)) {
        repeatAt = seen.get(rem);
        break;
      }
      if (digits.length >= maxDigits) return `${neg ? "-" : ""}${intPart}.${digits.join("")}...`;
      seen.set(rem, digits.length);
      rem *= 10n;
      digits.push(String(rem / den));
      rem %= den;
    }
    let frac = digits.join("");
    if (repeatAt >= 0) frac = `${frac.slice(0, repeatAt)}(${frac.slice(repeatAt)})`;
    return `${neg ? "-" : ""}${intPart}${frac ? "." + frac : ""}`;
  }
}

// --- expression evaluator ---------------------------------------------------

function evaluate(text) {
  const tokens = [];
  const re = /\s*(?:(\d*\.?\d+(?:[eE][+-]?\d+)?|\d+\.)|([-+*/^()]))/y;
  let pos = 0;
  const src = text.trimEnd();
  while (pos < src.length) {
    re.lastIndex = pos;
    const m = re.exec(src);
    if (!m) throw new RationalError(`unexpected character at ${pos + 1}: ${JSON.stringify(src[pos])}`);
    tokens.push(m[1] !== undefined ? { num: m[1] } : { op: m[2] });
    pos = re.lastIndex;
  }
  if (!tokens.length) throw new RationalError("empty expression");
  let i = 0;
  const peek = () => tokens[i];
  const isOp = (o) => peek() && peek().op === o;

  function primary() {
    const t = tokens[i++];
    if (!t) throw new RationalError("unexpected end of expression");
    if (t.num !== undefined) return Rational.parse(t.num);
    if (t.op === "(") {
      const v = sum();
      if (!isOp(")")) throw new RationalError("missing )");
      i++;
      return v;
    }
    throw new RationalError(`unexpected ${JSON.stringify(t.op)}`);
  }
  // Unary minus binds looser than ^, so -2^2 is -4, and 2^-1 is still allowed.
  function unary() {
    if (isOp("-")) {
      i++;
      return unary().neg();
    }
    if (isOp("+")) {
      i++;
      return unary();
    }
    return power();
  }
  function power() {
    const base = primary();
    if (isOp("^")) {
      i++;
      const e = unary(); // right associative: 2^3^2 = 2^(3^2)
      if (!e.isInteger()) throw new RationalError("exponent must be an integer");
      return base.pow(e.num);
    }
    return base;
  }
  function product() {
    let v = unary();
    while (isOp("*") || isOp("/")) {
      const op = tokens[i++].op;
      v = op === "*" ? v.mul(unary()) : v.div(unary());
    }
    return v;
  }
  function sum() {
    let v = product();
    while (isOp("+") || isOp("-")) {
      const op = tokens[i++].op;
      v = op === "+" ? v.add(product()) : v.sub(product());
    }
    return v;
  }
  const result = sum();
  if (i < tokens.length) throw new RationalError(`unexpected ${JSON.stringify(tokens[i].op ?? tokens[i].num)}`);
  return result;
}

function main(argv) {
  let digits = 30;
  const rest = [];
  for (let k = 0; k < argv.length; k++) {
    if (argv[k] === "--digits") {
      const n = Number(argv[++k]);
      if (!Number.isInteger(n) || n < 0) {
        console.error("rational: --digits needs a non-negative integer\n" + USAGE);
        return 2;
      }
      digits = n;
    } else if (argv[k] === "-h" || argv[k] === "--help") {
      console.log(USAGE);
      return 0;
    } else rest.push(argv[k]);
  }
  if (rest.length === 0) {
    console.error(USAGE);
    return 2;
  }
  try {
    const v = evaluate(rest.join(" "));
    console.log(v.toString());
    if (!v.isInteger()) console.log(`= ${v.toDecimal(digits)}`);
    return 0;
  } catch (err) {
    if (!(err instanceof RationalError)) throw err;
    console.error(`rational: ${err.message}`);
    return 1;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { Rational, RationalError, evaluate };
