# chacha20poly1305.js

ChaCha20, Poly1305 and the ChaCha20-Poly1305 authenticated encryption of RFC
8439, with no dependencies beyond `node:crypto` for a constant-time comparison.

## Why

AES-GCM needs hardware or a lot of care to be fast and safe. ChaCha20 is just
adds, rotations and XORs on 32-bit words, and Poly1305 is a polynomial mod
2^130 - 5, which `BigInt` makes a handful of lines. I wanted to see a whole
AEAD fit in one file, and compare it byte for byte with Node.

For real use, `node:crypto`. The Poly1305 arithmetic here is not constant-time.

## API

```js
const { seal, open, chacha20, poly1305, AuthenticationError } = require("./chacha20poly1305.js");

const sealed = seal(key, nonce, plaintext, aad);   // ciphertext followed by 16 byte tag
open(key, nonce, sealed, aad);                      // plaintext, or throws AuthenticationError
chacha20(key, nonce, counter, data);                // the bare cipher
poly1305(oneTimeKey, data);                         // the bare 16 byte tag
```

Keys are 32 bytes, nonces 12 bytes (the IETF variant), all `Uint8Array`s; strings
are not accepted. `open` checks the tag before it decrypts anything. Never use one
nonce twice with the same key: that breaks both secrecy and authenticity, and
nothing here can stop you.

`chacha20` throws if the 32-bit block counter would wrap.

## Command line

```
node scripts/chacha20poly1305.js seal KEY_HEX NONCE_HEX [--aad HEX] [FILE]   # prints hex
node scripts/chacha20poly1305.js open KEY_HEX NONCE_HEX [--aad HEX] [FILE]   # FILE holds that hex
```

Exit code 0 on success, 1 when authentication fails (nothing is printed), 2 for bad
usage or an unreadable file.

## How it was checked

- The three worked examples in RFC 8439 (Poly1305, ChaCha20, the AEAD).
- The key stream against Node's `chacha20` at every length from 0 to 200 and four
  starting counters, including one near the wrap.
- Sealed messages byte-identical to Node's `chacha20-poly1305` for 15 plaintext
  lengths by 6 AAD lengths, all around the 16 and 64 byte boundaries.
- Every single-bit change to the sealed message (ciphertext and tag), the AAD, the
  key and the nonce is rejected, and so is every truncation and an extra byte.
- Poly1305 against a second way of evaluating the same polynomial, on all-ones
  blocks and 200 random inputs, because the one-shot tag inside the AEAD cannot show a
  reduction error that happens to cancel.

## Mutation checks

Twenty-one deliberate changes: twenty are caught, covering every rotation,
the constants, the round count, the diagonal rounds, the clamp, the padding bit,
the prime, the final key addition, the layout of the authenticated data, both
counters and both authentication checks. The survivor was my own error: the
change I wrote for the counter slot did nothing.
