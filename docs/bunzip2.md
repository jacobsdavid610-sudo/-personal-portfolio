# bunzip2.js

A bzip2 decompressor: Huffman decoding, move-to-front, the inverse
Burrows-Wheeler transform and both run-length stages, with the block and stream
CRCs checked. No dependencies.

## Why

`inflate.js` and `deflate.js` cover the LZ77 family. bzip2 works on a completely
different idea: sort all rotations of a block so equal contexts sit together,
then compress what is easy. Decoding it means undoing that sort, which takes only
a counting pass and a walk through a linked list.

## API

```js
const { decompress, BzipError } = require("./bunzip2.js");

decompress(fs.readFileSync("notes.txt.bz2"));  // Buffer
```

Streams that follow each other are joined, like `bzip2 -d` does. Anything invalid
throws `BzipError`: a bad header, a Huffman code that is not in the table, a CRC
mismatch, a stream that stops early, or bytes after the last stream that are not
another stream.

**Not supported:** the "randomised" blocks that bzip2 0.9.0 could write. They need
a table of 512 numbers that I could not reproduce from memory, and I did not
want to guess. They are refused with a clear message. Nothing written in the last
twenty years uses them.

## Command line

```
node scripts/bunzip2.js file.bz2 > file
cat file.bz2 | node scripts/bunzip2.js
```

Exit code 0 on success, 1 for invalid data (nothing is written), 2 for bad usage
or an unreadable file. Everything is held in memory. 6.7 MB of text took about
0.46 s, about half the speed of the C library behind Python's `bz2`.

## How it was checked

`tests/bzcases.py` makes the cases with Python's `bz2` module and records what
Python does with each: 3000 streams of random bytes, runs of one byte (including
lengths around the four-byte limit of the first stage), text, two-letter text and
repeated blocks, at every compression level, one in eleven followed by a second
stream, and half of them damaged by a flipped bit, a changed byte, an inserted
byte, extra bytes at the end or a cut. The decoder has to produce exactly the same
bytes, or refuse exactly when Python refuses. There is also a stream of about
520,000 bytes that needs several blocks, and a test that every truncation of a
small stream is refused.

The only disagreement in the first run was a flipped bit that turned a block into
a randomised one, which Python decodes. The test accepts that, and expects fewer
than 30 such cases in 3000.

Some tests hand-edit one header field of a real stream (block size, start position,
symbol map, number of tables, number of selectors, code length) and check that each
is refused with the right message, because the CRC would otherwise hide a missing
check.

## Mutation checks

Thirty-two deliberate changes were made to the decoder. All but five are caught
(the CRC polynomial and bit order, combined CRC, run digits, move-to-front, selectors, code lengths, run-length
count and trigger, block start, Huffman decoding, alignment, several streams, the symbol map). The five that
survive:

- Changing `i` to `i + 0 * 1` in the sorting loop: not a real change.
- The reset of `previous` after a run-length count: harmless, because the counter is
  also reset.
- `level * 100000` to `level * 100001` and removing the early "run is too long"
  check: the block size limit is still enforced by the next line, only the
  message differs.
- A code length of `0` accepted at the start: the first table still fails on the
  next symbol with the same message.
