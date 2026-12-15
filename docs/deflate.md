# deflate.js

A DEFLATE compressor (RFC 1951) with zlib (RFC 1950) and gzip (RFC 1952)
wrappers: LZ77 matching, and stored, fixed-Huffman and dynamic-Huffman blocks.
The other half of `inflate.js`. No dependencies.

## Why

Writing the decoder showed me what the format allows. It did not show me how an
encoder chooses: where to take a match, how to build a Huffman code no longer
than 15 bits, and when not to compress at all.

## API

```js
const { deflate, zlibWrap, gzip, codeLengths } = require("./scripts/deflate.js");

deflate(data);                 // raw DEFLATE   -> Buffer
zlibWrap(data, { level: 9 });  // zlib stream   -> Buffer
gzip(data, { level: 1 });      // gzip file     -> Buffer
codeLengths([5, 1, 1, 2], 15); // optimal code lengths under a limit
```

- Input is a `Buffer` or `Uint8Array`; anything else throws `TypeError`.
- `level` is 0 to 9 (default 6). 0 only stores. Higher levels follow longer
  hash chains. Anything else throws `RangeError`.
- The whole input and output are held in memory; there is no streaming.

## CLI usage

```
deflate.js [--raw|--zlib|--gzip] [-0..-9] [FILE]
```

Writes to stdout; reads stdin without a `FILE` or with `-`. gzip is the default.

## Real example

A generated 993,155 byte access log:

| level | deflate.js | gzip |
|---|---|---|
| 1 | 143,454 | 165,364 |
| 6 | 116,422 | 139,129 |
| 9 | 116,383 | 116,744 |

`gzip -dc` gives the original back, and level 6 takes about 0.4 s. The levels
are not equivalent settings (my level 6 does different work from gzip's), and
this is one very regular file, so it is not a claim of being better than gzip.

## Exit codes

- `0` - compressed.
- `2` - usage error or unreadable file.

## Design notes

- **Hash chains.** Every position is filed under a hash of its next three bytes.
  A search walks back through earlier positions with the same hash, at most as
  many as the level allows, and never further than 32,768 bytes.
- **Lazy matching.** If the match starting one byte later is longer, the current
  byte goes out as a literal.
- **Package-merge for code lengths.** Plain Huffman can produce codes longer
  than the format permits. Package-merge gives the cheapest code under a limit.
- **Three candidates per block.** Each block of 16,384 tokens is costed as
  stored, fixed and dynamic, and the smallest is written. This is why noise
  grows by only a few bytes.

## Running the tests

```
node --test tests/test_deflate.js
```

12 tests. Node's `zlib` is the reference decoder: ten inputs at all ten levels,
both wrappers, 3,000 small random inputs over tiny alphabets, and matches just
inside and just outside the window. Code lengths are compared with an exhaustive
search on 400 small frequency tables. Size, the stored fallback, bad arguments
and the CLI are covered too.

Mutation checks: a wrong merge step in package-merge fails 7 tests. Widening the
window by one byte passed at first, because the block holding the far match was
written as stored and the bad distance never reached the output; a second input
with zeros between the markers now catches it. Turning off lazy matching, or
removing the reused-slot check in the chain walk, fails nothing: the first only
affects size and the second only wasted work.
