# aesgcm.js

AES with 128, 192 and 256 bit keys, CTR mode, and AES-GCM authenticated
encryption (NIST SP 800-38D). The only thing taken from `node:crypto` is a
constant-time tag comparison.

## Why

After ChaCha20-Poly1305 I wanted the other AEAD that most of the internet runs
on. The S-box is not typed in: it is built from the multiplicative inverse in
GF(2^8) followed by the affine map, so there is no table to mistype. GCM's
authentication is a multiplication in GF(2^128), done here one bit at a time.

For real use, `node:crypto`. Table lookups and BigInt are not constant-time.

## API

```js
const { seal, open, encrypt, decrypt, ctr, AuthenticationError } = require("./aesgcm.js");

seal(key, nonce, plaintext, aad);   // ciphertext followed by the 16 byte tag
open(key, nonce, sealed, aad);      // plaintext, or throws AuthenticationError
encrypt(key, block16);              // one raw block (ECB, for testing)
decrypt(key, block16);
ctr(key, counterBlock16, data);     // plain CTR with a full 128 bit counter
```

Keys are 16, 24 or 32 bytes. Nonces may be any non-empty length; 12 bytes is the
fast path and the one to use, other lengths go through GHASH as the spec says.
All inputs are `Uint8Array`s, strings are rejected. Reusing a nonce with the same
key breaks GCM completely, and nothing here can stop that.

## Command line

```
aesgcm.js seal KEY_HEX NONCE_HEX [--aad HEX] [FILE]
aesgcm.js open KEY_HEX NONCE_HEX [--aad HEX] [FILE]
```

`seal` prints ciphertext and tag as hex. `open` reads that hex and prints the
plaintext. Exit codes: 0 ok, 1 authentication failed (nothing printed), 2 usage.

## How it is tested

`node --test tests/test_aesgcm.js` (11 tests):

- FIPS 197 appendix C for all three key sizes, and the S-box at known points.
- 150 random keys and blocks against `node:crypto` AES-ECB, both directions.
- CTR against Node for counters that carry across one to eight bytes.
- GCM test cases 1, 2 and 4 from the specification.
- Sealed output identical to Node for 3 key sizes x 10 lengths x 6 AAD lengths,
  and for nonces of 1, 8, 11, 13, 16, 17 and 60 bytes.
- Every single-bit change to message, tag, AAD, key and nonce is rejected, and so
  is every truncation.

Mutation check: 25 mutants of the script, 23 caught. The two survivors cannot be
seen by a test: `nk > 7` instead of `nk > 6` is the same for the only key sizes
that exist (4, 6 and 8 words), and a 24-bit counter carry in GCM needs 2^16
blocks of data under a counter that starts just below a byte boundary, which I
cannot arrange for a random nonce.
