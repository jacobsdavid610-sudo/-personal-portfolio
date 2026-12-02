# rational.js

Exact rational numbers on `BigInt`. Parses fractions, decimals and exponents,
does arithmetic without rounding, prints repeating decimals like `0.1(6)`, and
has continued fractions plus `limitDenominator`. The CLI is an exact
calculator. No dependencies.

## Why

`0.1 + 0.2` is not `0.3` in floating point, and "how much is 1/3 + 1/6" should
have a real answer, not `0.5000000000000001`. Fractions on `BigInt` fix both,
and the number theory around them (lowest terms, floor division with negative
numbers, continued fractions) is a nice thing to get right once.

## API

```js
const { Rational, evaluate } = require("./scripts/rational.js");

const a = Rational.parse("0.1").add("0.2");   // 3/10, exactly
a.toString();                                  // "3/10"
Rational.parse("1/6").toDecimal();             // "0.1(6)"
new Rational(355n, 113n).continuedFraction();  // [3n, 7n, 16n]
Rational.fromNumber(Math.PI).limitDenominator(1000)  // 355/113
evaluate("(1 + 2) * 3 / 4");                   // 9/4
```

- Construct with `new Rational(num, den)` (BigInt or integer). The result is
  always in lowest terms with a positive denominator, and instances are frozen.
- `Rational.parse(text)` accepts `3/4`, `-7`, `1.25`, `.5`, `5.`, `1e-3`,
  `2.5e2/7`. `Rational.from(v)` also takes bigints, numbers and rationals.
- `Rational.fromNumber(x)` is the exact value of a double, so `0.1` becomes
  `3602879701896397/36028797018963968`, not `1/10`. Parse the string if you
  mean one tenth.
- `add sub mul div neg abs inv pow cmp equals`, `floor ceil round`, and `sign`
  and `isInteger()`. Arithmetic methods take anything `from` accepts.
- `round` rounds halves away from zero.
- `continuedFraction()` gives `[a0, a1, ...]` as BigInts;
  `Rational.fromContinuedFraction(terms)` is the inverse.
- `limitDenominator(max)` is the closest fraction with denominator `<= max`.
- `toDecimal(maxDigits = 30)` shows a repeating block in parentheses, and ends
  in `...` if it needs more than `maxDigits` digits to finish or repeat.
- Division by zero, bad text and absurd exponents throw `RationalError`.

## CLI usage

```
rational.js [--digits N] EXPRESSION
```

Evaluates `+ - * / ^` (integer exponents) with parentheses over integers,
decimals and exponents. The expression can be split across arguments, so
quoting is only needed when the shell would treat a character specially, such
as `*` or `^` or parentheses.

## Real example

```
$ node scripts/rational.js "22/7 - 3.14"
1/350
= 0.00(285714)

$ node scripts/rational.js --digits 12 "1/97"
1/97
= 0.010309278350...

$ node scripts/rational.js "1/(2-2)"; echo "exit $?"
rational: division by zero
exit 1
```

## Exit codes

- `0` - success.
- `1` - a bad expression or division by zero.
- `2` - usage error.

## Design notes

- **Normalise in the constructor.** Dividing by the gcd and moving the sign to
  the numerator means equality, hashing-style comparisons and printing never
  need to think about `2/4` versus `1/2`.
- **Floor division.** BigInt `/` truncates toward zero, which is wrong for
  `floor` of a negative fraction. A small `floorDiv` fixes it, and `ceil` is
  `-floor(-x)`. The tests walk both sides of zero.
- **Comparison by cross-multiplication.** `a/b < c/d` is `a*d < c*b` because
  both denominators are positive. No division, no rounding.
- **Repeating decimals by remainder tracking.** Long division produces one
  digit per step; remembering the position of each remainder tells you exactly
  where the cycle starts. The tests rebuild the value from the printed digits
  (`0.ab(cd)` = `0.ab + cd / (10^len(ab) * (10^len(cd) - 1))`) for 400 random
  values.
- **Continued fractions and the best approximation.** The Euclidean algorithm
  gives the terms. `limitDenominator` walks the convergents until the
  denominator would pass the limit, then compares the last convergent with the
  best semiconvergent, the same way Python's `Fraction.limit_denominator` does.
- **Unary minus binds looser than `^`.** `-2^2` is `-4`, `2^-1` is `1/2`, and
  `^` is right associative (`2^3^2` is `512`). Non-integer exponents are
  refused rather than approximated.
- **Exponent cap.** A power above 100,000 is refused, and so is a decimal
  exponent such as `1e99999999`, so a typo can't eat all memory.

## Running the tests

```
node --test tests/test_rational.js
```

25 tests: normalisation, parsing (good and bad), exact doubles, arithmetic
examples, field laws on 1,000 random triples, comparison, floor/ceil/round on
both sides of zero, decimal expansions including a 96-digit cycle and a
round-trip check, continued fractions with a 500-value round trip,
`limitDenominator` checked against a brute-force search, big values, the
expression grammar and its errors, and the CLI.
