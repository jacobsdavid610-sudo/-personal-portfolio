# sha3.js

SHA-3 (224, 256, 384, 512) and the SHAKE128/SHAKE256 extendable-output
functions from FIPS 202, built on a plain Keccak sponge. No dependencies.

## Why

`hashfn.js` covers MD5, SHA-1 and SHA-2, which are all the same shape: chop,
pad, mix into a small state. SHA-3 is a different idea, a large state that you
XOR input into and read output from, and SHAKE falls out of it for free.

Use `node:crypto` for real work. It is about 50 times faster (10 MiB took 1.7 s
here against 35 ms), and nothing in this file tries to be constant-time.

## API

```js
const { hash, Sha3 } = require("./sha3.js");

hash("sha3-256", "abc");            // Buffer of 32 bytes
hash("shake128", "abc", 100);       // SHAKE needs a length

const h = new Sha3("sha3-512");
h.update("ab").update("c");
h.digest();                         // does not change h, so you can go on updating

const x = new Sha3("shake256").update("seed");
x.squeeze(16);                      // first 16 bytes of the stream
x.squeeze(16);                      // the next 16; update() now throws
```

Strings are hashed as UTF-8.

## Command line

```
node scripts/sha3.js sha3-256 file.bin
echo -n abc | node scripts/sha3.js shake128 --length 16
```

SHAKE defaults to 32 bytes for `shake128` and 64 for `shake256`. Exit code 0 on
success, 2 for bad usage or an unreadable file. The whole input is read into
memory.

## How it was checked

Against `node:crypto`: every input length up to three blocks for the four fixed
hashes, input and output lengths either side of the block size for SHAKE, and
300 runs with the input and output split at random.

I broke the code on purpose to see the tests fail: the LFSR tap, the round
count, the rotation formula, the shift-by-zero branch, theta, the domain suffix,
the closing pad bit, the squeeze loop, `clone` and the use-after-squeeze guard
were all caught. One change survived, turning `n >= 32` into `n > 32`, because no
lane is ever rotated by exactly 32, so it is the same program.
