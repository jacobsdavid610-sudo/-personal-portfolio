# base85.js

Base85 encoding in three flavours: Ascii85 (the Adobe/btoa one, with optional
`<~ ~>` framing), RFC 1924 and Z85. Strict decoding. No dependencies.

## Why

Base64 spends four characters on three bytes; Base85 spends five on four, so the
output is about 25 % long instead of 33 %. I wanted to see how a 32-bit group
becomes five digits, why the short last group works, and how little separates
the three variants (they differ in alphabet, and Ascii85 adds `z` and framing).

## API

```js
const { encode, decode, Base85Error } = require("./scripts/base85.js");

encode(Buffer.from("Man "));                      // "9jqo^"
encode(bytes, { adobe: true, wrap: 75 });         // "<~...~>" with 75 column lines
encode(bytes, { variant: "rfc1924" });            // or "z85"
decode("9jqo^");                                  // Buffer
decode("<~9jqo^~>", { adobe: true });
```

- `variant` is `"ascii85"` (default), `"rfc1924"` or `"z85"`; anything else is a
  `RangeError`. Wrong argument types throw `TypeError`.
- Ascii85 writes four zero bytes as `z`; decoding ignores whitespace.
- Z85 only works on whole 4-byte groups, as its specification requires.
- Malformed input throws `Base85Error`: a character outside the alphabet, `z`
  inside a group, a group above 2^32 - 1, a single leftover digit, missing
  markers, and a final short group that is not the one the encoder would write.
- The `y` shortcut for four spaces is not supported.

## CLI usage

```
base85.js [-d] [--adobe|--rfc1924|--z85] [FILE]
```

Ascii85 output is wrapped at 75 columns.

## Real example

```
$ printf 'Man is distinguished' | node scripts/base85.js
9jqo^BlbD-BleB1DJ+*+F(f,q
$ printf 'Man is distinguished' | node scripts/base85.js --adobe | node scripts/base85.js -d --adobe
Man is distinguished
```

One megabyte of random bytes encodes in about 240 ms and decodes in about 130 ms
here, 1,250,000 characters out.

## Exit codes

- `0` - done.
- `1` - the input could not be decoded.
- `2` - usage error or unreadable file.

## Design notes

- **Digits from the low end.** A 32-bit value is divided by 85 five times; the
  remainders, reversed, are the digits. Doing this on a JavaScript number is
  safe because 2^32 is well below 2^53.
- **Short groups.** `n` leftover bytes are padded with zeros and give `n + 1`
  digits. Decoding pads the digits with the largest value (84) and keeps `n - 1`
  bytes, which is the form that rounds back correctly.
- **Canonical tail.** Many different last groups decode to the same bytes. I
  re-encode what was decoded and demand the same digits, so each byte string
  has exactly one accepted spelling. Python's decoder does not insist on this.
- **Z85 is RFC 1924's digits in a different alphabet**, chosen to avoid quotes
  and backslashes, so the tests build it from RFC 1924 output.

## Running the tests

```
node --test tests/test_base85.js
```

8 tests. Python's `base64` module is the reference for Ascii85, Adobe framing and
the RFC 1924 alphabet: about 1,500 inputs that are rich in zero and 0xff bytes
(to hit `z` and the 32-bit limit) must encode identically and decode back. Z85
is checked against RFC 1924 under an alphabet swap and against the vector in the
ZeroMQ specification (`HelloWorld`). Also malformed inputs, non-canonical final
groups, wrapping, whitespace, argument errors and the CLI.

Mutation checks: dropping the `z` shortcut fails 2 tests; skipping the 2^32
check, the canonical-tail check, keeping one byte too many, or padding with 0
instead of 84 fail 1 to 2 each. Removing the `z`-inside-a-group check passed at
first, because the later checks happened to reject my example anyway; a case
where `z` sits in the middle of a group that would otherwise decode now catches it.
