# inflate.js

A DEFLATE decoder (RFC 1951) with zlib (RFC 1950) and gzip (RFC 1952) wrappers.
Stored, fixed-Huffman and dynamic-Huffman blocks, checksum verification, and a
cap on output size. No dependencies.

## Why

Node ships `zlib`, so this is not about replacing it. DEFLATE is the format
inside gzip, zlib, PNG, ZIP and HTTP compression, and I only half understood
how the pieces fit: how a Huffman code can be rebuilt from nothing but its code
lengths, how a "match" reaches back into output already produced, why the
window is 32 KB. Writing the decoder and checking it against `zlib` on every
level and strategy is a good way to make that stick.

## API

```js
const { inflate, unzlib, gunzip, InflateError } = require("./scripts/inflate.js");
const zlib = require("node:zlib");

inflate(zlib.deflateRawSync(data));     // raw DEFLATE   -> Buffer
unzlib(zlib.deflateSync(data));         // zlib stream   -> Buffer, Adler-32 checked
gunzip(zlib.gzipSync(data));            // gzip file     -> Buffer, CRC-32 and size checked

gunzip(file, { maxOutput: 10 * 1024 * 1024 });   // refuse to produce more than 10 MiB
```

- Input is a `Buffer` or `Uint8Array`; anything else throws `TypeError`.
- Corrupt, truncated or malformed input throws `InflateError` and nothing else.
- `gunzip` handles several members back to back (what `cat a.gz b.gz` makes) and
  skips the optional extra field, file name, comment and header CRC.
- `maxOutput` (default 256 MiB) applies to the whole result, shared across gzip
  members. A 100 MB file of zeros compresses to about 100 KB, so an upload limit
  alone is not protection.
- Not supported: zlib preset dictionaries (rejected with an error) and
  streaming; the whole input and output are held in memory.
- `crc32` and `adler32` are exported too.

## CLI usage

```
inflate.js [--raw|--zlib|--gzip] [FILE]
```

Writes the decompressed bytes of `FILE` (or stdin) to stdout. The format is
detected from the first bytes unless you name it.

## Real example

```
$ node scripts/inflate.js hello.gz
hello, hello, hello world

$ head -c 30 hello.gz | node scripts/inflate.js
inflate: missing gzip trailer
$ echo $?
1
```

Decoding an 869 KB log that deflates to 105 KB takes about 50 ms here, against
about 8 ms for the native `zlib`. Slower, as expected from JavaScript that
reads one bit at a time, and fine for learning and for modest files.

## Exit codes

- `0` - decompressed.
- `1` - corrupt or truncated data, or a failed checksum.
- `2` - usage error or unreadable file.

## Design notes

- **Canonical Huffman from lengths.** A block only transmits how long each
  symbol's code is. Codes of one length are numbered consecutively, shorter
  codes come first, so `buildTable` needs only a count per length and the
  symbols sorted by (length, value). Decoding walks the lengths one bit at a
  time, in the style of zlib's `puff.c`.
- **Over-subscribed codes are rejected; incomplete ones only when they must
  be.** The Kraft sum is tracked while counting. A single-code distance table is
  legal (a block of only literals may define one), anything else incomplete is
  an error.
- **The dynamic header is itself Huffman coded.** Code lengths for the real
  tables are compressed with a small third table, including run-length symbols
  16, 17 and 18. Repeats that overflow the declared count, or "repeat the
  previous length" with no previous length, are errors.
- **Back-references copy byte by byte.** A match may overlap its own output
  (distance 1, length 258 repeats one byte 258 times), so a block copy would be
  wrong; the loop reads bytes it has just written.
- **The output buffer grows by doubling and is capped.** `reserve` is the one
  place that checks `maxOutput`, so literals, stored blocks and matches are all
  covered.
- **Wrapper checks.** The zlib header has a modulo-31 check, the trailer an
  Adler-32; gzip has a CRC-32 and the length modulo 2^32, optionally a header
  CRC. Trailing garbage after a zlib stream is an error; after a gzip member it
  must start another member.

## Running the tests

```
node --test tests/test_inflate.js
```

19 tests, about 25 s (most of that is starting `node` for the CLI cases). Round
trips against `zlib` for nine inputs (empty, one byte, zeros, repeating text,
text, noise, mixed) at five levels, every strategy (default, filtered,
Huffman-only, RLE, fixed) with several window sizes and memory levels, zlib and
gzip wrappers, multi-member gzip, and each optional gzip header field including
the header CRC. Hand-built stored and fixed blocks, a hand-built back-reference
before the start of the output, and a list of malformed streams. Robustness:
every truncation of a valid stream must be an `InflateError`, 3,000
single-bit-corrupted streams must either be rejected or decode to the same bytes
as `zlib`, 1,500 corrupted gzip files must never decode to wrong data without
the CRC noticing, and 5,000 random buffers through all three decoders must only
ever throw `InflateError`. A 50 MB bomb is stopped by `maxOutput`, a 3.5 MB
stream decodes, and the CLI is tested including output larger than a pipe
buffer. Corrupting one entry of the distance table makes 7 tests fail.
