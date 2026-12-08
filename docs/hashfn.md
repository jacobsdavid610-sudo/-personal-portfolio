# hashfn.js

MD5, SHA-1, SHA-384 and SHA-512 written from the specs, plus HMAC and PBKDF2.
Streaming or one-shot, no dependencies. Node's `crypto` is used only in the tests.

## Why

I wanted to see what a hash function actually does with a message: pad it, cut
it into blocks, fold each block into a small state. Writing four of them side by
side shows how much they share (the padding and block loop are one class) and
how little (the compression functions). I also did not want to paste in the
round constants, since a typo there gives a plausible-looking wrong digest, so
they are computed: MD5's from `sin()`, and SHA-2's from the fractional parts of
square and cube roots of the first primes, using exact BigInt integer roots.

## API

```js
const { createHash, hash, hmac, pbkdf2 } = require("./scripts/hashfn.js");

hash("sha1", "abc").toString("hex");           // a9993e36...
createHash("sha512").update("ab").update("c").digest("hex");
hmac("sha384", "key", "message");               // Buffer
pbkdf2("sha1", "password", "salt", 2, 20);      // Buffer, RFC 6070 vector
```

- Algorithms: `md5`, `sha1`, `sha384`, `sha512` (case-insensitive; `SHA-512` works).
- Data is a string (hashed as UTF-8) or any `Uint8Array`. Anything else throws `TypeError`.
- `createHash(name).update(data).digest([encoding])` returns a `Buffer`, or a string
  if you pass an encoding. After `digest()`, both `update()` and `digest()` throw.
- `hmac(name, key, data)` follows RFC 2104, hashing keys longer than a block first.
- `pbkdf2(name, password, salt, iterations, keyLength)` follows RFC 8018 with
  HMAC as the PRF. Non-positive or non-integer counts throw `RangeError`.
- Unknown algorithm names throw `RangeError` listing the ones available.

## CLI usage

```
hashfn.js [-a md5|sha1|sha384|sha512] [--hmac KEY] FILE...    ('-' reads stdin)
```

The default algorithm is `sha512`. Output is `HEX  NAME`, like `sha256sum`.

## Real example

```
$ printf abc | node scripts/hashfn.js -a sha1 -
a9993e364706816aba3e25717850c26c9cd0d89d  -

$ node scripts/hashfn.js -a md5 notes.txt missing.txt; echo $?
b1946ac92492d2347c6235b4d2611184  notes.txt
hashfn: missing.txt: ENOENT
1
```

Speed, honestly: on this machine MD5 runs at about 18 MB/s, SHA-1 at about 9
MB/s and SHA-512 at about 0.2 MB/s, against well over a hundred MB/s from
Node's native versions. SHA-512 is slow because it works on 64-bit words and
JavaScript only has 32-bit integer operations, so I used `BigInt`. It is fine
for small inputs and for understanding the algorithm, not for hashing
gigabytes.

## Exit codes

- `0` - every file was hashed.
- `1` - at least one file could not be read (the others are still hashed).
- `2` - usage error: no files, a missing option value, or an unknown algorithm.

## Design notes

- **One block loop for all four.** An algorithm is a description: block size,
  digest size, byte order, length-field size, initial state and compression
  function. `Hash` handles buffering, padding and the final serialisation.
- **Padding.** Append `0x80`, then zeros until the length is 8 bytes (16 for
  SHA-384/512) short of a block boundary, then the message length in bits. MD5
  writes the length little-endian, the SHA family big-endian. The number of zero
  bytes is `(block - (fill + 1 + lenBytes) % block) % block`, which is the line I
  would get wrong from memory; the every-length-from-0-to-300 test covers it.
- **Derived constants.** `iroot(n, k)` is Newton's method on BigInt;
  `floor(root(p) * 2^64) mod 2^64` is `iroot(p << (64 * k), k) & (2^64 - 1)`.
- **Length is a BigInt** so that input over 4 GB does not overflow, even though
  nobody will wait for that here.
- **Not for security.** MD5 and SHA-1 have known collisions. This code is not
  constant-time either.

## Running the tests

```
node --test tests/test_hashfn.js
```

16 tests, about 12 s. Digests are compared with `node:crypto` for every message
length from 0 to 300 (all padding cases, for each algorithm), 400 random
messages up to 2,000 bytes, and 300 random chunkings through the streaming
interface. HMAC is compared on 300 random keys (up to 300 bytes, so both sides
of the block-size rule) and PBKDF2 on 40 random parameter sets with multi-block
output. Published vectors are checked as well (FIPS, RFC 2202, 4231 and 6070,
and the million-`a` messages). An avalanche check requires that one flipped
input bit changes 45% to 55% of the output bits. Changing one SHA-512 rotation
amount makes 8 tests fail, and breaking the block-boundary flush makes 11.
One of the published vectors in the first draft of the test was wrong, typed
from memory; the code agreed with Node, and the constant was corrected.
