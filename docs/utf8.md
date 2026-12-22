# utf8.js

A UTF-8 encoder, streaming decoder and validator written from the byte ranges in
RFC 3629, replacing bad input the same way the WHATWG standard does. No
dependencies.

## Why

`TextDecoder` already does this well. But "decode UTF-8" hides several rules:
overlong forms, surrogates, the U+10FFFF limit, and how many replacement
characters a broken sequence produces. Writing it with `TextDecoder` as the
judge was a way to learn them exactly. It also reports *where* input is invalid.

## API

```js
const { Decoder, decode, encode, firstInvalid, Utf8Error } = require("./scripts/utf8.js");

decode(bytes);                      // string, bad bytes become U+FFFD
decode(bytes, { fatal: true });     // throws Utf8Error with .offset
encode("héllo");                    // Buffer
firstInvalid(bytes);                // offset of the first bad sequence, or -1

const d = new Decoder();
d.write(chunk1) + d.write(chunk2) + d.end();   // characters may span chunks
```

- A leading BOM is removed unless `keepBom: true`.
- `encode` turns a lone surrogate into U+FFFD, like `TextEncoder`.
- Wrong argument types throw `TypeError`.

## CLI usage

```
utf8.js check|fix [FILE]        (stdin without FILE or with '-')
```

`fix` writes the input with bad bytes replaced and keeps a BOM.

## Real example

```
$ printf 'ok\nx\300\257\n' | node scripts/utf8.js check
invalid UTF-8 at byte 4 (line 2): 0xc0
$ echo $?
1
```

Decoding 4.4 MB of mixed text took 49 ms here against 10 ms for `TextDecoder`,
so use the built-in when speed matters.

## Exit codes

- `0` - valid, or fixed.
- `1` - `check` found invalid input.
- `2` - usage error or unreadable file.

## Design notes

- **A range for the next byte.** The decoder keeps `lower` and `upper` bounds.
  Only the first continuation byte has special bounds: `E0` and `F0` rule out
  overlong forms, `ED` rules out surrogates, `F4` caps at U+10FFFF.
- **One U+FFFD per broken prefix.** When a byte is out of range, the partial
  sequence is replaced once and that byte is looked at again, since it may start
  the next character.
- **`C0`, `C1` and `F5`-`FF` are never valid**, so they fail immediately.
- **The offset is the start of the bad sequence**, so everything before it is
  valid on its own.

## Running the tests

```
node --test tests/test_utf8.js
```

10 tests. `TextDecoder` and `TextEncoder` are the references: every 1 and 2 byte
input, 100,000 inputs drawn from the values where rules change, random chunk
splits, every code point, and strings with lone surrogates. Offsets and the CLI
are tested too.

Mutation checks: allowing surrogates, allowing overlong three-byte forms,
accepting `C0`/`C1`, not re-reading the offending byte, and ignoring a sequence
cut off at the end each fail between 3 and 5 tests.
