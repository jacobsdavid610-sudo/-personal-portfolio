# Devlog

Notes on what I actually worked on, in the order I did it. New entries go on top.

## 2026-12-31

Added `scripts/p256.js` - ECDSA on P-256 with RFC 6979 nonces, checked against
`node:crypto`.

Things I want to remember:

- All the tests passed first time and the mutation run still caught only half.
  Passing against Node says little about what should be refused.
- A public key with `x + p` in place of `x` is only testable with a point whose
  `x` is tiny, so the test goes and finds one.
- With the private key in hand you can choose `r` so that verification lands on
  the point at infinity. Without that test a `null` would have thrown.

## 2026-12-30

Added `scripts/x25519.js` - X25519 key agreement on BigInt, compared with
`node:crypto`.

Things I want to remember:

- The whole exchange is one ladder over the x coordinate. There is no point
  addition and no square root anywhere.
- Because clamping clears the low three bits, the final conditional swap never
  fires. It stays, since it is part of the algorithm.
- About half of random 32-byte strings are not on the curve, and Node accepts
  them all the same. Comparing on random points covers the twist for free.
- The mutation run found a missing test for wrong argument counts. Added.

## 2026-12-28

Added `scripts/aesgcm.js` - AES-128/192/256, CTR and AES-GCM, compared byte for
byte with `node:crypto`.

Things I want to remember:

- The S-box is computed (field inverse, then the affine map) so there is no table
  to mistype. Four known values and "all 256 distinct" were enough to trust it.
- GCM with a nonce that is not 12 bytes hashes the nonce through GHASH to get the
  first counter block. Easy to skip, so the tests use seven nonce lengths.
- Flipping every single bit of message, tag, AAD, key and nonce is rejected.
- 23 of 25 mutants caught. The two survivors cannot change an answer for real
  key sizes, or need 64 KiB of data under a lucky counter.

## 2026-12-26

Added `scripts/chacha20poly1305.js` - ChaCha20, Poly1305 and the RFC 8439 AEAD,
compared byte for byte with `node:crypto`.

Things I want to remember:

- Node has no standalone Poly1305, so the only outside check on the tag is the
  whole AEAD. I added a second way of evaluating the polynomial (a sum of powers
  of r instead of repeated multiply and reduce) to check it on its own.
- Flipping every single bit of the sealed message, the AAD, the key and the nonce,
  one at a time, is a cheap test and covers all the places the tag has to depend on.
- The layout of the data the tag covers (padding to 16, then the two lengths) is
  where it is easiest to be wrong. Every mutation of it was caught.
- One mutation survived, and it was a mistake in my mutation: it changed nothing.

## 2026-12-23

Added `scripts/ed25519.js` - Ed25519 signatures on BigInt, with signing checked
against `node:crypto`.

Things I want to remember:

- Ed25519 signatures are deterministic, so "same bytes as Node" is a complete
  test of signing, not just "Node can verify it".
- Node accepts public keys that RFC 8032 says to refuse: a `y` that is not below
  the prime, and `x = 0` with the sign bit set. I wrote that down and made the
  test say which side I follow, instead of bending the code to match.
- My first identity-point test assumed both sides agree. They do not, so the test
  now separates the encodings the RFC forbids from the ones both accept.
- Mutations showed three things nothing could catch; all three cannot change an
  answer, and the doc says why.
- It is about 10 ms per operation. Not for real use.

## 2026-12-22

Added `scripts/bunzip2.js` - a bzip2 decompressor, checked against Python's `bz2`.

Things I want to remember:

- Undoing the Burrows-Wheeler sort is just a counting pass and following a list.
  The fiddly parts are the bit-level headers: how the selectors and code lengths
  are written.
- I made 3000 streams with Python and damaged half of them. The first run
  disagreed once: a flipped bit turned a block into an old "randomised" one,
  which Python decodes. I could not reproduce its 512 number table from memory,
  so it is refused with a clear message instead of guessed.
- A CRC hides missing checks. Mutations that remove a header check still passed,
  because the checksum failed later. A test that edits one header field at a time
  and expects the right message fixed it.
- Three survivors are harmless and two only change the message. Written down in
  the doc.
- 6.7 MB decodes in about 0.46 s, around half the speed of the C library.

## 2026-12-21

Added `scripts/sha3.js` - SHA-3 and SHAKE from the Keccak sponge, checked against
`node:crypto`.

Things I want to remember:

- Generating the rotation offsets and round constants from their definitions is
  less typing than the tables, and a mistake shows up in every digest.
- `x >>> 32` does nothing in JavaScript, so rotating a lane by zero needs its own
  branch. Removing that branch fails the tests.
- When only one byte is free in a block, the domain suffix and the final pad bit
  share it. XOR handles that without a special case.
- The one mutation that survived (`n >= 32` to `n > 32`) is harmless because no
  rotation is exactly 32.
- It is about 50 times slower than the built-in. Fine for learning, not for use.

## 2026-12-19

Added `scripts/tomlparse.js` - a TOML 1.0 parser (no dates or times), with
Python's `tomllib` as the judge.

Things I want to remember:

- The first run of 40,000 mutated documents found real differences straight
  away. `tomllib` accepts integers that do not fit in 64 bits, which the spec
  forbids, and a mutation that cut an emoji in half left a lone surrogate that
  my parser accepted and Python rejected. The second one was my bug.
- The rules about reopening tables are easier than they look once you keep two
  flags (made by a header, sealed by being inline) and apply dotted-key flags
  only when the section ends.
- Three of my own tests were wrong, not the parser: a backslash line ending
  inside a one-line string, an `instanceof Object` on a null-prototype table, and
  a "bad" document that `tomllib` actually accepts.
- A mutation that looked like it should fail did not, because the regex
  alternation had already taken the `0` branch. I replaced it with a mutation that
  really changes behaviour.

## 2026-12-17

Added `scripts/base85.js` - Ascii85, RFC 1924 and Z85, checked against Python's
`base64` module.

Things I want to remember:

- The short last group is the only subtle part: pad the digits with the largest
  digit when decoding, pad the bytes with zeros when encoding.
- Many different final groups decode to the same bytes. I made the decoder
  re-encode and compare, so there is one accepted spelling per byte string.
  Python is more lenient, so that check is only tested on input Python accepts.
- A mutation that removed the `z`-in-the-middle check passed, because my example
  was rejected by a later check anyway. Writing a case that would otherwise
  decode cleanly fixed it. The Z85 vector I typed from memory was right.

## 2026-12-16

Added `scripts/utf8.js` - UTF-8 encoder, streaming decoder and validator, with
`TextDecoder` as the judge.

Things I want to remember:

- All the awkward rules (overlong, surrogates, the upper limit) come down to
  narrowing the range allowed for one continuation byte.
- When a byte breaks a sequence it must be read again. Skipping that eats the
  next good character, and 3 tests catch it.
- It is about five times slower than the built-in, which is expected and fine.

## 2026-12-15

Added `scripts/ziparchive.js` - a ZIP reader and writer on top of my own
`inflate.js` and `deflate.js`. Python's `zipfile` is the reference in both
directions.

Things I want to remember:

- The directory is at the end of the file, so reading starts by scanning
  backwards for the end record. Requiring its comment length to reach exactly
  the end of the file stops a fake signature inside a comment from winning.
- I put two guards against zip-slip in (check the name, then check the resolved
  path). Disabling either one alone failed no test, which is the point of
  having two, but it meant the mutation check had to turn both off.
- The inflate output cap and the "no overwrite" flag are not proven by any
  mutation I ran; I wrote that down in the doc instead of claiming them.
- The first full run of the tests passed on the first try. That made me run
  the mutations before trusting it.

## 2026-12-14

Added `scripts/deflate.js` - a DEFLATE compressor with zlib and gzip wrappers,
to go with the decoder in `inflate.js`. Node's `zlib` decodes everything it
writes.

Things I want to remember:

- A mutation that widened the 32 KB window by one byte passed the whole suite,
  even though there was a window-edge test. The filler between the two copies
  was noise, so the block came out stored and the illegal distance was thrown
  away. Zeros as filler fixed the test.
- Package-merge is short once you see it: pair up the cheapest items, merge the
  pairs back in with the leaves, repeat, and count how often each symbol shows
  up in the cheapest 2n-2.
- Choosing stored, fixed or dynamic per block by actual bit cost is simple and
  means I never have to guess whether data is compressible.

## 2026-12-08

Added `scripts/hashfn.js` - MD5, SHA-1, SHA-384 and SHA-512 from the specs, with
HMAC and PBKDF2 on top. Node's `crypto` is the reference for everything.

Things I want to remember:

- I did not paste any round constants. MD5's table is `floor(abs(sin(i+1)) * 2^32)`
  and the SHA-2 ones are the fractional bits of square and cube roots of primes,
  which I get from an exact integer root on BigInt. If the constants were wrong,
  every digest would be wrong, and the all-lengths test would have said so.
- The padding is the only fiddly part: `0x80`, zeros, then the bit length, with
  MD5 little-endian and the rest big-endian. Testing every message length from
  0 to 300 hits every case, including the one where the length field no longer
  fits in the last block.
- One test failed on the first run, and it was my test, not the code: I had typed
  the SHA-512 digest of the quick-brown-fox sentence from memory and got it
  wrong. Node and my code agreed with each other and with the value in the
  FIPS-style references, so I fixed the constant. Vectors from memory are worth
  checking against a second implementation before trusting them.
- Speed is what you would expect: MD5 about 18 MB/s, SHA-512 about 0.2 MB/s,
  because 64-bit words mean BigInt in JavaScript. Fine for learning.
- Mutation checks: one changed rotation amount in SHA-512 fails 8 tests, a broken
  block flush fails 11.

## 2026-12-07

Added `scripts/ipv6.js` - IPv6 parsing, RFC 5952 formatting and prefix
arithmetic on `BigInt`. Node gave me two references to test against:
`net.isIPv6` for what is valid and the URL parser's serialiser for the
canonical form.

Things I want to remember:

- The validity fuzz (40,000 strings glued together from `::`, hex groups, dotted
  quads, zones and junk) found a real bug in about a second: I accepted
  `1.2.3.4::`. My side-parser allowed a dotted tail at the end of either half
  of a `::` address, but it can only close the whole address. The hand-written
  bad-input list had `1.2.3.4::` in it, so I had *thought* of it and still
  shipped the bug, which says something about how little a list of cases covers.
- Canonical form: longest run of two or more zero groups, first on a tie, never
  a single zero group. The URL serialiser agrees on 5,000 random addresses, so
  that is the rule. Printing `::ffff:1.2.3.4` with dots is not canonical; it is
  an opt-in `"mixed"` style.
- Random 16-bit groups almost never contain zeros, so the generator mixes dense
  groups, zeros, tiny values and `ffff`. Otherwise the interesting compression
  cases never come up.
- Making the longest-run search pick the *last* of equal runs (`>=` for `>`)
  breaks two tests. Worth knowing that the tie rule is actually checked.
- A frozen object does not throw on assignment in sloppy mode, which is what
  Node's test files are. My first test expected a `TypeError`; it now checks the
  value did not change.
- `/32` into `/64` is four billion subnets, so `subnets()` has a limit and throws
  instead of building a list until memory runs out.

## 2026-12-06

Added `scripts/inflate.js` - a DEFLATE decoder with zlib and gzip wrappers,
checked against Node's own `zlib` at every level and strategy. It was worth
doing just to see how little a Huffman block actually transmits.

Things I want to remember:

- A block only sends code *lengths*. Codes of the same length are numbered in
  symbol order and shorter codes come first, so a table is rebuilt from a count
  per length. That one fact is most of the format.
- The dynamic block header is compressed with its own Huffman table (symbols
  16, 17, 18 are run lengths). Easy to get wrong: "repeat the previous length"
  with nothing before it, and repeats that run past the declared total.
- Matches can overlap their own output (distance 1, length 258), so the copy
  has to go byte by byte. A block copy would be quietly wrong.
- Every truncation of a valid stream must fail, and a flipped bit must either
  fail or give exactly what `zlib` gives. gzip additionally must never return
  wrong data, which is what the CRC is for. That test found nothing, which is
  reassuring but not proof; I corrupted one entry of the distance-base table
  and seven tests failed.
- The one failure today was my test: to set the zlib FDICT bit I bumped the
  check byte in a loop, and the increment carried into the very bit I had just
  set. Compute the check bits, don't search for them.
- `maxOutput` matters: 100 MB of zeros gzips to about 100 KB. The limit is
  shared across gzip members, otherwise concatenating members would bypass it.
- Writing to a pipe with `fs.writeSync` can write part of the buffer or throw
  EAGAIN, so the CLI loops. The 2 MB CLI test is there for that.
- About 6x slower than native zlib (52 ms vs 8 ms on 870 KB). Expected, and not
  the point.

## 2026-12-04

Added `scripts/jsonparse.js` - a strict JSON parser that reports line, column and
offset for every error, with optional comments and trailing commas. `JSON.parse`
is the reference it is tested against.

Things I want to remember:

- Track only an offset while parsing and work out line and column when an error
  is raised. Good messages then cost nothing on valid input.
- One sticky regex matches the number, and what follows it decides the message:
  `01` is "leading zeros", `1.` is "expected a digit after the decimal point".
  Same trick rejects `0x10` and `1_000` without special cases.
- The fuzz test mutates valid documents (insert, delete, replace a character)
  and requires the parser to accept or reject exactly what `JSON.parse` does.
  It agreed on all 30,000, which was a nice surprise; I expected to find a gap
  around ` ` or lone surrogates.
- The only mistake the tests found was mine: I had counted an offset by hand
  and got 20 instead of 19.
- A depth limit matters more than it looks. `[` repeated 200,000 times would
  blow the stack in a recursive parser; now it is a normal error.
- `obj["__proto__"] = x` changes the prototype, so keys are set with
  `defineProperty`. The test checks nothing leaks onto `{}`.

## 2026-12-03

Added `scripts/nfaregex.js` - a small regex engine that runs a Thompson NFA, so
matching is O(text * pattern) and patterns like `(a*)*b` can't blow up. The
built-in `RegExp` is the reference it is tested against.

Things I want to remember:

- Compile with a "what comes next" continuation: concatenation builds from the
  back, alternation is a split, `*` is a split that loops, and `{m,n}` is m
  copies plus n-m nested optional ones. A state cap stops `{1000}` nested in
  `{1000}` from eating memory.
- Anchors are checked while following free moves, per position. That is also
  why `^` in the middle of a pattern can simply never match.
- The random comparison with `RegExp` found two real bugs the hand-written cases
  missed. My `\s` was a short list, not JavaScript's set (the all-BMP check
  caught that). And under ignore-case, `[^a]` accepted `A`: you have to fold
  case first and negate afterwards.
- Even then a rule I'd forgotten: JavaScript never folds a non-ASCII character
  to ASCII, so the Kelvin sign does not match `/k/i`.
- My first expectations for the pathological patterns were wrong: `(a+)+$`
  against "aaa...!" is false, because the text ends in `!`. The engine was
  right and my test was backwards.
- `find` is leftmost-longest, not leftmost-first like JavaScript, so `a|ab` on
  "ab" gives 2 here and 1 there. The test compares match positions, and checks
  the length is never shorter than the built-in's.

## 2026-12-02

Added `scripts/diff3.js` - a three-way line merge in the style of
`git merge-file`: keep every change that doesn't collide, wrap the ones that do
in conflict markers.

Things I want to remember:

- The whole algorithm is: find base lines that both sides kept (the anchors),
  then for each stretch between anchors, if one side is unchanged take the
  other, if both match take either, otherwise it is a conflict.
- Edits on neighbouring lines conflict because no untouched line separates
  them, so they fall in the same stretch. Git agrees; I checked with a real
  `git merge-file` rather than trusting my memory.
- Keep each line's terminator when splitting. It makes CRLF and a missing final
  newline come out right without any special cases, and a conflict on a last
  line with no newline needs one added so the markers start a line.
- The interop test against git failed at first, and not because of a bug: git's
  default "zealous" mode folds conflicts that are only a few lines apart into
  one hunk. I space the test's regions apart and wrote the difference into the
  docs instead of copying git's behaviour.
- Exit codes: 0 clean, 1 conflicts, 2 error. Git exits with the conflict count.
- One test I wrote was vacuous (it asserted `length >= 0`); I replaced it with
  "the merge never invents a line", which can actually fail.

## 2026-11-30

Added `scripts/rational.js` - exact fractions on BigInt, with repeating
decimals, continued fractions, `limitDenominator` and a small exact
calculator CLI. The itch was `0.1 + 0.2`; the interesting part was the number
theory around it.

Things I want to remember:

- BigInt `/` truncates toward zero, so `floor` of a negative fraction needs its
  own floor division. `ceil` is then `-floor(-x)`. I test both sides of zero.
- Normalise in the constructor (lowest terms, sign on the numerator) and
  everything downstream - comparison, printing, equality - gets simpler.
- Repeating decimals: do long division and remember the position at which each
  remainder first appeared. The first repeat of a remainder is exactly where
  the cycle starts. I check it by rebuilding the value from the printed digits.
- `Rational.fromNumber(0.1)` is the exact double, not 1/10. Parsing the string
  "0.1" is how you get one tenth; the docs say so.
- Unary minus has to bind looser than `^`: `-2^2` is `-4`. My first parser had
  it the other way round and gave 4; I caught it by trying it before writing
  the tests.
- `limitDenominator` is checked against a brute-force search over every
  denominator, which is the only way I trust the semiconvergent step.
- Small fix after the tests: `toDecimal(0)` printed four dots. It now always
  computes at least one digit.

## 2026-11-27

Added `scripts/jsonpatch.js` - JSON Pointer and JSON Patch, plus a `diff` that
builds a patch from two documents. I wanted the exact RFC behaviour in
something short, and a diff so the two halves can check each other.

Things I want to remember:

- Pointer escapes decode `~1` first and `~0` second, so `~01` is the literal
  text `~1`. Doing it the other way round turns it into `/`.
- Array indices are strict: no leading zeros, no `-1`, and `-` only when
  adding. An index past the end is an error instead of being quietly clamped.
- `move` removes before it adds, so moving index 0 to index 2 of `[1,2,3,4]`
  gives `[2,3,1,4]`. Moving a value into its own child has to be refused.
- Lookups only see own properties, otherwise `/constructor` finds a function.
  Writes go through `Object.defineProperty` so a `__proto__` key is data.
- `apply` works on a clone and throws on the first failure, so a patch is
  all-or-nothing. The error says which operation failed.
- The fuzz is the check I trust: 2,000 random pairs, and `apply(a, diff(a, b))`
  must equal `b` with `a` untouched. Remove array tails from the end first or
  the later indices point at the wrong elements.

## 2026-11-26

Added `scripts/mdhtml.js` - a Markdown-to-HTML converter for the subset that
notes and READMEs actually use. The point was to make it small enough that
"can the output ever contain a live tag?" has a short, testable answer.

Things I want to remember:

- Escape everything and allow nothing: all text goes through one escape
  function, and the only tags in the output are ones the converter writes.
- Link targets get a scheme allow-list (relative, http, https, mailto, ftp,
  tel). Strip whitespace and control characters before checking, because
  browsers ignore them inside a scheme, so `java<TAB>script:` still runs.
- The word after a code fence ends up in a `class` attribute, so it is cut
  down to word characters; otherwise it can carry a quote out of the attribute.
- Parse inline in one left-to-right pass and recognise code spans and escapes
  first, so a `**` inside backticks never opens emphasis. Underscores only
  count at word edges, which keeps `snake_case_name` plain.
- Real bug from the tests: image alt text was escaped twice (`&amp;quot;`).
  The label is already escaped when I strip its tags, so it only needs doing
  once.
- The fuzz test is the one I trust most: 1,500 random strings of Markdown
  punctuation, and every tag in the output must be on the converter's own list.
  I wrote the loose-list expectations wrong first; it was the tests, not the
  code.

## 2026-11-25

Added `scripts/tarlite.js` - a small tar writer and reader, with an extractor
that refuses names that could escape the target directory. tar is what
everything else gets wrapped in, and "unpack an archive someone else made" is
exactly where path traversal bugs live.

Things I want to remember:

- The header checksum includes itself: sum the block with the checksum field
  counted as eight spaces, then write it as six octal digits, a NUL and a space.
  Some old tars summed signed bytes, so the reader accepts both.
- Name limits are in bytes, not characters. A 51-character name of `é` is 102
  bytes and doesn't fit in the 100-byte field.
- Long names come three ways: ustar's prefix field (written by tarlite), GNU
  `L` entries and pax `path` records. The pax size and path apply to the next
  entry only; I first wrote the size handling against the wrong header and had
  to move it.
- Validate every name before writing the first file, so a bad archive leaves
  nothing behind, and never create links: that closes the symlink-then-write
  trick.
- Interop is the test that matters most. Running GNU tar on tarlite's output
  and tarlite on GNU tar's four formats found one problem, and it was in the
  test: Windows paths like `C:\...` after `-C` are read by GNU tar as a remote
  host.

## 2026-11-24

Added `scripts/msgpack.js` - a MessagePack encoder and strict decoder, with
64-bit integers as `BigInt`, the timestamp extension, and a CLI that goes
between JSON and hex. The spec fits on a page, and every format byte is really
a question about where one size ends and the next begins.

Things I want to remember:

- Always pick the smallest form, so the same value has one encoding. The tests
  sit on each boundary: 127/128, 255/256, 31/32 characters, 15/16 items.
- Only safe integers go out as ints. `2**53` is a float64 on purpose, and `-0`
  stays a float, otherwise it quietly becomes `0`.
- Check a declared length against the bytes left before allocating or looping;
  `dbffffffff` claims a 4 GB string and must fail as truncated, not try.
- Put a nesting limit on both directions. A long run of `0x91` is a one-byte
  array inside a one-byte array, and it blows the stack.
- Build decoded objects with `defineProperty`: a `__proto__` key assigned
  normally changes the prototype.
- Two of my own tests were wrong first, not the code: a vector one byte short
  and a "safe integer" I had mislabelled as a BigInt. Worth reading a failing
  test before touching the code.

## 2026-11-23

Added `scripts/semverrange.js` - npm-style semver ranges (caret, tilde,
x-ranges, hyphen ranges, `||`) with a `satisfies`, `maxSatisfying` and a
`--normalize` flag that shows what a shorthand expands to. `semver.py` already
compares versions; this is the half that dependency files actually use.

Things I want to remember:

- Expand every shorthand into plain `>=`, `<`, `=` comparators and there is
  only one matcher to get right. Caret is the fiddly one: the leftmost non-zero
  part is frozen, so `^0.2.3` stops at `0.3.0` and `^0.0.3` at `0.0.4`.
- Generated upper bounds need to be `<2.0.0-0`, not `<2.0.0`. `2.0.0-alpha`
  sorts below `2.0.0`, so the plain form would let a prerelease of the next
  major into `^1.2.3`.
- The prerelease rule is per `||` branch: a prerelease version only matches a
  set that itself names a prerelease of the same major.minor.patch.
- `>1.2` is `>=1.3.0`, not `>1.2.0`; no version in 1.2.x is greater than
  "1.2". Easy to get wrong, so it has its own test.

## 2026-11-20

Added `scripts/sexpr.js` - an S-expression reader and printer, with errors that
carry a line and column and a pretty printer that lays long lists out Lisp
style. Atoms and lists are about as small as a syntax gets, so it was a good
one to get exactly right.

Things I want to remember:

- Position tracking only stays honest if one function advances the cursor.
  Everything goes through `next()`, which updates line and column, so an error
  for an unclosed `(` can point back at the opening paren rather than at the
  end of the file.
- Deciding number vs symbol is the fiddly part: `+`, `-`, `1+` and `...` have
  to stay symbols. A strict number pattern, and everything else bare is a
  symbol, handles all of it.
- The pretty printer only needs two layouts: head plus arguments lined up under
  the first, or a plain stack when the head is a list. Atoms wider than the
  width can't break, so the width is a target, not a guarantee, and the test
  says so.
- Round-tripping 300 random trees through print and parse caught nothing, but
  it is what makes me trust the string escaping.

## 2026-11-19

Added `scripts/crc.js` - CRCs from the Rocksoft parameter model, with 13
common ones built in. "CRC-32" is a family: polynomial, starting value, bit
reversal of input and output, and a final XOR all vary, and changing any one
gives an unrelated number. I wanted one small engine that covers them all.

Things I want to remember:

- Reflected CRCs shift right through the bit-reversed polynomial; the
  others shift left. The initial value has to be reversed too in the reflected
  case, and if `refin` and `refout` disagree the register is reversed once at
  the end.
- 64-bit polynomials need `BigInt`; plain numbers are several times faster,
  so widths up to 32 use them in the loop. 32-bit XORs go negative in
  JavaScript, but the final `& mask` on a `BigInt` hides it.
- The published check value (the CRC of `123456789`) is a good smoke test
  and a weak one: no catalogued algorithm has an odd width, or `refin !=
  refout`. So the tests carry a bit-at-a-time reference written from the
  definition and compare it with the table engine on 84 random models (widths
  from 8 to 64).
- All 13 check values, `zlib.crc32` and the iSCSI vectors matched first
  time; I'd braced for off-by-one-bit-order bugs and there weren't any.

I broke the script nine ways that ran to completion. Six failed tests
(init not reflected, `refin != refout`, polynomial not reflected, 64-bit
mask, hex padding, a stale chunk length in the file reader). Three are
equivalent mutations: dropping the 32-bit unsigned fix and the output mask
change no result because the `BigInt` `&` hides it, and moving the 32-bit
boundary to 31 only changes speed. The first mutation loop ran into the tool's time limit part way
through, so I stopped it, restored the script from git and re-ran the rest
with a per-run timeout; the polynomial mutant, which was running when it
stalled, then failed one test normally, so I don't know what the stall was.

## 2026-11-18

Added `scripts/lzw.py` - LZW with variable-width codes, the algorithm
behind GIF and `compress`. I wanted to understand why decoders for it are
famously fiddly, so I wrote one that refuses anything the encoder wouldn't
have produced.

Things I want to remember:

- The decoder is one table entry behind the encoder, so both sides take the
  code width from the *encoder's* size; the decoder works it out as its own
  size plus one (except right after CLEAR).
- A code can name the entry being defined right now (`aaaa`): it's the
  previous string plus its own first byte.
- After the final data code the encoder has to count the entry the decoder
  is about to add, before it writes END. Without that, it only breaks when the
  last table size lands exactly on 511, 1023 or 2047, so random round trips
  mostly won't catch it.
- Reset at 4095 entries so no code ever needs 13 bits.
- Reading the stream strictly (padding bits, trailing bytes, missing END)
  gives every stream exactly one meaning.

Mistakes in my own tests: I wrote `random.Random(4).randrange(256)` inside
a generator, which re-seeds every byte and gave 20000 copies of `x`; the
"widths grow" test noticed because the codes were 258, 259, 260 in a row.
Also I guessed 6000 random bytes would fill the table (about 3300 entries,
no) and that source code would compress to a quarter (it's 42% after
resets). A first sweep over every prefix length took 80 seconds, so it now
only visits the prefixes at each width boundary (4 seconds for the file).

The classic Wikipedia code sequence matches once shifted for our numbering.
I broke the script nine ways (width ignores the lag, no size bump before
END, late CLEAR, no unknown-code case, no overflow check, trailing bytes,
padding, CLEAR not resetting, no truncation check); eight failed at once, and
the size bump needed the boundary test above.

## 2026-11-17

Added `scripts/base32.js` - RFC 4648 Base32, both the usual alphabet and
the "extended hex" one. TOTP secrets are written this way and I'd been
treating them as opaque, so I wanted to see how the partial group at the
end really works.

Things I want to remember:

- 5 bytes are exactly 40 bits and 8 characters. A last group of 1, 2, 3
  or 4 bytes is 2, 4, 5 or 7 characters, so a body whose length is 1, 3 or 6
  mod 8 can't be real and the decoder says so.
- The leftover bits in the last character have to be zero. `MY` and `MZ`
  both start with the byte for `f`; accepting both means one value has two
  spellings. After one byte only `A`, `I`, `Q` and `Y` are legal.
- JavaScript's bit operators are 32-bit, so a 40-bit group is a `BigInt`.
- Padding is optional but, if present, has to be the exact count.
- Upper-casing with `toUpperCase()` accepted a Turkish dotless `ı` as `I`.
  Only ASCII `a-z` is folded now, and there's a test for it.

All seven RFC vectors pass in both alphabets, and the output matches the
system `base32` where there is one (not on this machine, so that test skips
here). I broke it six ways (no trailing-bit check, no padding check, no
length check, upper-casing everything, no padding on encode, unanchored
padding regex); each failed 1 to 6 tests.

## 2026-11-13

Added `scripts/punycode.js` - Punycode (RFC 3492) and the `xn--` wrapping
around it, so `münchen.de` and `xn--mnchen-3ya.de` can be compared as the
same name. Node's own `punycode` module is deprecated, and I wanted to see
the algorithm rather than call `url.domainToASCII` blind.

Things I want to remember:

- Only the last `-` is the delimiter. Before it is ASCII copied as-is,
  after it are the digits, and `-abc` has no basic part at all, so the `-`
  is an invalid digit.
- The RFC's sample (I) has one upper-case digit ("mixed-case
  annotation"). My encoder writes lower case and the decoder reads either.
- Decoding re-encodes the result and insists on getting the same label
  back. Otherwise `xn--abc-`, or a non-NFC spelling of `münchen`, is a
  second ASCII name for something, which is how look-alike checks get
  dodged.
- Lengths (63 per label, 253 per name) are checked on the ASCII form; 24
  Korean characters are 73 once encoded.

The tests caught one real bug: `toUnicode("XN--MNCHEN-3YA.de")` gave
`MüNCHEN.de`. The canonical check compared lower-cased labels but decoded
the original, so the upper-case basic part came through. It now lower-cases
first, which is also what `url.domainToUnicode` does. Two other failures
were my own wrong guesses in the tests (which `-` is the delimiter in
`abc-a-b`, and how short 40 copies of `ü` encode).

All 19 RFC samples are in the test, checked row by row against the RFC
text, plus agreement with `url.domainToASCII` on 320 names. I broke the
script six ways (no first-delta damping, no canonical check, lone
surrogates allowed in either direction, no NFC, no lower-casing before
decode); each failed 1 to 11 tests.

## 2026-11-12

Added `scripts/totp.py` - HOTP and TOTP one-time codes, the six digits an
authenticator app shows. It turns out to be an HMAC of a counter, four bytes
picked out of it, and a remainder, and I wanted it small enough to read in
one go.

Things I want to remember:

- The secret never goes on the command line (that ends up in `ps` and shell
  history). It's read from stdin or from an environment variable named by
  `-e`, and error messages never repeat it.
- The truncation offset comes from the low nibble of the *last* HMAC byte.
  Hard-coding byte 19 works for SHA-1 and quietly breaks SHA-256/512.
- Codes are zero-padded strings: counter 2 at 10 digits is `0137359152`.
- `verify` compares every step in the window with `hmac.compare_digest`,
  even after a match, so timing doesn't reveal which step was close.
- Test vectors were taken from the RFC text: all 10 from RFC 4226 and all 18
  from RFC 6238 (three hashes, out to 2603). Everything passed first time,
  so I broke it five ways (offset from byte 19, no top-bit mask, early return
  in verify, no secret clean-up, no zero padding); each failed 1 to 17 tests.

## 2026-11-11

Added `scripts/router.js` - matches URL paths against routes like
`/users/:id` and `/files/*path`, and builds paths back from a pattern and
its parameters. A chain of `if` checks lets the order decide: put
`/users/:id` first and "new" becomes a user id.

Things I want to remember:

- Routes go in a tree and each segment tries static, then `:param`, then
  `*wildcard`, so the order they're added in doesn't matter. A test adds the
  same three routes in three orders.
- When the specific branch leads nowhere it backs out: with `/users/new` and
  `/users/:id/edit`, `/users/new/edit` is an edit of user "new". Backing out
  has to drop the params it collected on the way.
- Clashes fail at `add` time: `/a` vs `/a/`, `/f/*a` vs `/f/*b`, and
  `/u/:id` vs `/u/:name/posts` (one of those names would never be filled).
- Split on `/` first, then percent-decode each segment, so `%2F` stays
  inside its parameter. Bad encoding or `//` is no match, never an
  exception, so a hostile URL is a 404 rather than a 500.
- `build` uses `encodeURIComponent` and a round-trip test checks that
  matching a built path gives the params back.
- All 30 tests passed first time, so I broke the script four ways (no
  dropping of stale params, skipping empty segments, `encodeURI` in
  `build`, no name-clash check); each failed 2 tests.
- Git Bash rewrites `/users/new` into `C:/.../Git/users/new` before node
  sees it. `MSYS_NO_PATHCONV=1` stops that; it's in the docs.

## 2026-11-09

Added `scripts/sparkline.py` - draws numbers as a one-line sparkline
(`▁▅▂█`) or a small horizontal histogram. A column of numbers says little at
a glance; the same numbers as a sparkline show the spike straight away, and
it fits in a status line or a log message.

Things I want to remember:

- Levels are `floor(fraction * 8)` with the maximum clamped into the top
  bar, so all eight bars cover equal slices. Scaling by 7 and rounding gives
  the end bars half-size slices; a test checks the spread is even.
- A flat series is drawn at mid height. Along the bottom it reads as "all
  zero" instead of "nothing changed".
- Gaps (`None`, NaN, `-`, an empty CSV field) stay in place as spaces, so the
  line still lines up with time. Infinity is an error: there's no scale to
  draw it on.
- `squeeze` averages buckets with integer edges, so every value lands in
  exactly one bucket even when the length doesn't divide evenly.
- Histogram bars use eighth blocks, so a count of 3 against a top of 7 looks
  different from 4.
- The first test run had 6 failures, all mine: two wrong expectations
  (2.25 cells is `██▎`, not `██▌`) and four CLI tests that forgot Windows
  writes `\r\n` to stdout. Then I broke the script three ways (flat series at
  the bottom, scaling by 7, rounded bucket edges) and each failed 2 to 6
  tests.

## 2026-11-06

Added `scripts/shellsplit.js` - splits a command line into words the way a
POSIX shell does, and quotes words back into a line that splits to the same
thing. Anything that takes a command as one string needs the first half
(`str.split(" ")` dies on the first quoted space), and anything that builds
a command from other people's words needs the second.

Things I want to remember:

- The property that matters is `split(join(words))` equals `words`. Besides a
  list of awkward words, a test walks every string of up to four characters
  over an alphabet of `a`, space, both quotes, backslash, `$` and newline.
- Single quotes can't contain a single quote, so `quote` closes the quote,
  writes `\'` and reopens it: `it's` becomes `'it'\''s'`.
- Inside double quotes only `\"`, `\\`, `\$`, backtick and backslash-newline
  are escapes; any other backslash stays, so `"C:\dir"` means what it says.
- An empty quote is an empty word. It needs its own flag, because "the word
  has no characters" and "there is no word" are different things.
- Nothing is expanded (no variables, globs, tilde or comments), and an
  unterminated quote or trailing backslash is an error naming the position
  rather than a guess.
- All the tests passed on the first run, which I don't trust, so I broke the
  script twice: dropping `\"` from the double-quote escapes failed 2 tests,
  and dropping the empty-word flag failed 10.

## 2026-11-04

Added `scripts/backoff.js` - exponential backoff with jitter: a `delay()`
function, a `retry()` helper that wraps an async function, and a small CLI
that prints the schedule for a set of parameters. `retry.sh` covers the
shell side; this is the JavaScript one. Retrying instantly hits the same
overloaded service, and if every client backs off by the same amount they
all return together, which is what jitter is for.

Choices I'd defend:

- The delay calculation is its own function, separate from the loop, so the
  maths can be tested exactly. The random source and the sleep are
  parameters, so none of the retry tests wait on a real clock (apart from
  one that checks the default sleep really waits).
- Jitter is applied after the cap. Otherwise a long run of retries clusters
  just under `max`.
- `factor ** attempt` overflows to `Infinity` for big attempt numbers, but
  `Math.min(max, Infinity)` is `max`, so there's nothing to special-case.
- The original error is rethrown, not wrapped, so callers can still check
  `err.code`. `shouldRetry` stops non-transient failures (a 400) at once.
- Aborting works while waiting, not only between attempts: it clears the
  timer, so a cancelled operation doesn't sit out a 30 second wait.
- The CLI prints the worst-case total, which answers "how long before this
  gives up" before I put the numbers in config.

While testing I noticed `-n 1000000000` would try to print a billion lines,
so the CLI now caps retries at 1000 and has a test for it.

Added `tests/test_backoff.js` (`node:test`, 37 tests) and `docs/backoff.md`.

## 2026-11-03

Added `scripts/cidrmerge.py` - merges, subtracts and tests lists of IPv4 and
IPv6 networks. Allow-lists grow by accretion (a /24, then its two /25
halves, then one host inside it) and "everything except our private ranges"
is miserable to work out by hand. `ipcalc.py` describes one subnet; this
works on whole lists.

Choices I'd defend:

- Merge must never add or drop an address, so the test that matters
  compares the complete address set before and after.
- Adjacent isn't always mergeable. `10.0.1.0/24` and `10.0.2.0/24` touch
  but aren't two halves of a /23, so they stay as two lines.
- Subtracting only splits where it has to. Networks nest or don't overlap
  at all, so a hole is outside, covers the whole network, or sits strictly
  inside it. Only the last case needs `address_exclude`.
- `-c ADDRESS` is silent and answers through the exit code, so it works in
  an `if`. It looks at the result after `-x`, so "is this allowed once the
  exceptions are removed" is a single command.
- Bad input prints nothing: the whole list is parsed first, so a typo on
  line 900 can't leave half a list behind.

One of my own tests was wrong first. I wrote a garbled expectation for what
is left of 10.0.0.0/24 after removing the first and last /26; 10.0.0.64-191
isn't aligned to a /25, so two /26s is the right answer. The code was fine.
Fixed the test.

Added `tests/test_cidrmerge.py` (`unittest`, 56 tests) and
`docs/cidrmerge.md`.

## 2026-11-02

Added `scripts/duration.js` - parses `1h30m` into milliseconds and formats
milliseconds back into `1h 30m`. Timeouts and cache lifetimes in config end
up as numbers like `5400000` that nobody can read, and they're easy to get
wrong by a factor of 1000 or 60.

Choices I'd defend:

- A bare number is an error. `90` could be 90 ms or 90 seconds, and
  guessing is exactly how those factor-of-1000 mistakes happen. A unit is
  always required.
- `m` is minutes and `ms` is milliseconds, so the pattern tries `ms` first
  and `1m1ms` comes out as 60001. Units are case sensitive, so `1M` is
  rejected rather than read as minutes or months.
- A repeated unit (`1h1h`) is an error. It's nearly always a typo and
  adding it up would hide that.
- No months or years: they aren't a fixed length, so there's no honest
  number to give them.

Floating point bit me a little: `0.1 * 1000` is `100.00000000000001`, so
the parser sums everything and rounds once at the end. I also had to stop
`-0s` coming back as `-0`, which fails a strict equality check.

Added `tests/test_duration.js` (`node:test`, 36 tests) and
`docs/duration.md`.

## 2026-10-30

Added `scripts/hexdump.py` - a canonical hex dump (offset, hex bytes,
ASCII gutter, repeated lines collapsed to `*`). `hexdump` and `xxd` aren't
on every machine I use, and I wanted the output available from Python so a
test can compare against it.

The interesting part is that it streams. Reading in chunks means a line can
straddle two reads, so a partial line is carried over, and the "same as the
previous line" check has to survive the boundary too. The test I trust most
runs one input at read sizes from 1 to 1000 bytes and demands identical
output each time; that's the bug that would otherwise only show up on a
large file.

Smaller choices: offsets stay true when you skip bytes (`-s 2` starts at
`00000002`), skipping works on a pipe by reading and discarding, and a
short last line is never squeezed.

One of my own tests was wrong first: I expected five output lines and the
right count is four. The code was fine; I'd miscounted. Fixed the test, and
removed another that compared a result to itself.

Added `tests/test_hexdump.py` (`unittest`, 28 tests) and `docs/hexdump.md`.

## 2026-10-29

Added `scripts/jsonflatten.js` - flattens nested JSON into path keys
(`a.b[0]`) and back. I wanted greppable, diffable one-line-per-leaf
output for config and API responses, but mainly I wanted the reverse to
be exact, so a value can be edited and written back out.

The tests caught two real bugs in my first parser. `a..b` was accepted,
because I was tracking "is a key open" with a flag that got confused
around the dot. I rewrote it as a small reader that takes one non-empty
key at a time. And `{"": 1}` flattened to the same path (`""`) as a
bare top-level `1`, so it came back wrong. I couldn't find an encoding
for the empty key that didn't look odd, so `flatten` now throws on it
and the docs say so.

Two choices I'd make again: array indexes are `[n]` so the object
`{"0": "x"}` and the array `["x"]` don't collide, and values are set with
`defineProperty` so a `__proto__` key stays a normal key and can't
change `Object.prototype`.

Added `tests/test_jsonflatten.js` (`node:test`, 21 tests) and
`docs/jsonflatten.md`.

## 2026-10-28

Added `scripts/dotenv.py` - a proper `.env` parser. My three env scripts
treat the file as lines of text, which breaks on `A="x # y"` or a value
that refers to another variable, so I wanted one parser they could share.

The decision that took the longest: what to do with a backslash. In
double quotes `\n` and `\t` are real escapes, but `"C:\Users"` has to
survive, so only the known escapes are translated and any other
backslash is kept. My first comment in the code claimed `"C:\temp"`
would stay as written, which is wrong, since `\t` is a tab; I only
noticed because the test output showed a tab. Fixed the comment, and the
docs now use `\Users` as the example.

Expansion only looks at earlier lines, and a file value beats the process
environment, so the result doesn't depend on what was exported at the
time. Bad lines are errors with a line number rather than being skipped.

Added `tests/test_dotenv.py` (`unittest`, 31 tests) and `docs/dotenv.md`.

## 2026-10-20

Added `scripts/numranges.py` - parses the `1-3,5,8-10` notation that
print dialogs and cron fields use, and formats a list of numbers back
into it. Wanted it as a shared piece instead of re-writing a quick
parser every time a script takes a "which lines" argument.

Decisions worth writing down: `5-3` is an error rather than a silent
reversal, since it's almost always a typo; and `--limit` is checked
against the end of each range *before* expanding, otherwise
`1-999999999` builds a huge set and only then complains. A run of two
formats as `4,5` because `4-5` isn't any shorter.

Added `tests/test_numranges.py` (`unittest`, 18 tests) and
`docs/numranges.md`.

## 2026-10-19

Added `scripts/slugify.js` - turns a title into a slug for a URL or
filename (`Crème Brûlée & Co.` -> `creme-brulee-co`). I keep rewriting
that three-line snippet and getting a different corner wrong each time,
so I wrote it once with tests.

Two things I'd have missed without tests. Stripping accents with NFKD
handles `é` but not `ß` or `ø`, which don't decompose, so `Straße` came
out as `strae` until I added a small table for them. And numbering
duplicates (`-2`, `-3`) has to check against every slug already issued,
otherwise a real title like `a 2` can collide with the generated `a-2`.
It also trims the slug to make room for the suffix when there's a
`--max-length`.

Added `tests/test_slugify.js` (`node:test`, 20 tests) and
`docs/slugify.md`.

## 2026-10-13

Added `scripts/ulid.py` - generates and decodes ULIDs, the 26-character
IDs that start with a millisecond timestamp so they sort by creation
time as plain text. I wanted something for log lines and job IDs where
`sort` alone puts things in order, and where I can paste an ID and see
when it was made (`ulid.py decode`).

The part worth thinking about was what happens inside one millisecond.
Rolling fresh randomness for each ID means two IDs from the same
millisecond sort in random order, which defeats the point. So the
generator remembers the last random value and adds one, and raises if
the 80 bits ever run out instead of wrapping. A clock that steps back
(NTP) is handled the same way: keep the old timestamp and keep
counting, so order holds even if IDs run slightly ahead of the wall
clock.

The tests found a bug in my first version. Crockford says `O` should
read as `0`, and I'd added that, but the "first character must be 0-7"
overflow check ran before the swap, so `OOOO...` was rejected. 26 base32
characters hold 130 bits and a ULID is 128, which is why that cap
exists at all. Moved the swap ahead of the check.

Added `tests/test_ulid.py` (`unittest`, 22 tests): the spec's example ID
against its known timestamp, round-trips, sort order, the alias and
overflow cases above, the generator with a fake clock for same-ms,
backwards-clock and overflow, 2000 real IDs staying unique and sorted,
and the CLI exit codes. All passing.

## 2026-10-07

Added `scripts/globmatch.js` — matches path strings against shell-style
globs (`*`, `?`, `[a-z]`, `[!x]`, `{a,b}`, `**`) by compiling each
pattern to one anchored RegExp. Shell globbing only works on files that
exist on disk; this works on any list of paths, so it can sit after
`git ls-files` or `find` in a pipe. Prints matches, `-v` inverts, and it
exits 1 when nothing matched, same as `grep`.

My first idea was to turn `{a,b}` straight into a regex `(?:a|b)`, but
that gets messy once the dotfile rule is in: whether `*` may match a
leading `.` depends on whether it's at the start of a path segment, and
inside `{.a,b}*` that's awkward to know while walking the pattern. So
braces get expanded up front into plain patterns, each one is compiled,
and the results are joined with `|`. Simpler compiler, but `{a,b}`
repeated 13 times is 8192 patterns, so expansion is capped at 4096 and
throws past that instead of hanging.

`**` only means "any number of directories" when it's a whole segment
(`a/**/b`, trailing `src/**`); `a**b` is just `a*b`. It also refuses to
walk into `.git/` or `.cache/` unless `--dot` is passed, which is the
whole point of having the dot rule - otherwise `**/*.js` pulls in every
hook and tool cache. Bracket classes never match `/` either way.

Added `tests/test_globmatch.js` (`node --test`, no npm install) - 15
tests covering segment boundaries, `**` placement, dotfiles, classes
(including `]` as the first member and `[z-a]` throwing a readable
error), escapes, unclosed `[`/`{` staying literal, nested braces, the
expansion cap, `./` prefixes, and basename mode. All passing. Also ran
it against this repo's `git ls-files` for the examples in the doc.

## 2026-10-06

Added `scripts/runlock.sh` — runs a command while holding a lock so
overlapping runs can't pile up (cron job every 5 minutes, one run
takes 7). The normal answer is `flock -n`, but `which flock` comes up
empty in Git Bash and it's not on macOS either, so this uses a lock
*directory* instead: `mkdir` is atomic, exactly one process wins, and
the winner writes its pid inside.

The pid is there for stale-lock recovery - if the holder got
`kill -9`'d, `kill -0 <pid>` fails and the lock can be reclaimed. The
fiddly part is two processes deciding it's stale at the same moment
and both `rm -rf`-ing the path, possibly after one of them already
recreated it. Went with `mv`-ing the stale dir to a unique name first
(atomic, only one `mv` succeeds), deleting that, then a single `mkdir`
retry, so only one recoverer can come out holding the lock. There's
also a tiny window between someone's `mkdir` and their pid write; a
pid-less lock is treated as held rather than stale, or two processes
would get in right there.

First instinct was to run the command with `&` + `wait` so signals
could be forwarded, but a backgrounded command in a non-interactive
shell gets `/dev/null` as stdin, which would quietly break piping into
it. Running it in the foreground and turning INT/TERM into a plain
`exit` works out better anyway: bash holds the trap until the command
finishes, so the lock stays held exactly as long as the command is
still running, then the EXIT trap releases it. Wrote down the limits
I'm deliberately not solving (pid reuse, `kill -9` of runlock itself,
NFS) in the doc rather than pretending they don't exist.

Exit code `75` when the lock is held - `EX_TEMPFAIL` from
`sysexits.h`, so it can't be confused with whatever the wrapped command
returns for its own failures.

Added `tests/test_runlock.sh` (plain bash assertions, same style as
`test_retry.sh`) — 23 assertions covering pass-through of args/output/
exit codes, release on success and failure, stdin reaching the command,
a concurrent run being refused, `--wait` both succeeding and timing
out, dead-pid recovery, the pid-less case, not deleting someone else's
lock, SIGTERM still releasing, the default lock path, and usage
errors. All passing; it's slow (~25s) on Git Bash because of the
sleeps. Also ran two overlapping invocations by hand to check the
messages and exit codes.

## 2026-10-02

Added `scripts/humanize.py` — byte counts and durations to and from
human-readable strings (`1536 <-> "1.5 KiB"`, `9005 <-> "2h 30m 5s"`).
`dirsize.sh` already has its own little `human()` function and every
time I write something that takes a size limit or timeout I end up
wanting `"500MB"` or `"1h30m"` in the config instead of a raw number,
so this is the one place that does it properly in both directions.
Pure stdlib.

The bug I'd have shipped without thinking about it: 1048575 bytes is
1023.999 KiB, which rounds to "1024.0 KiB" - technically right, looks
broken. Rounding now happens first and if the rounded value has hit
the base it gets promoted to the next unit, so it's "1.0 MiB", with a
test pinning it in both binary and SI mode.

Went with `Decimal` everywhere instead of float. `0.1 * 1000**3` in
float is `100000000.00000001`, and I wanted `parse_bytes` to reject
things that really aren't whole bytes (`"1.5 B"`) - with float that
check would trip on perfectly valid input. Bare `K`/`M`/`G` are treated
as 1024 because that's what `du -h` and `ls -h` print, so their output
can go straight back in; `kB`/`MB` stay SI and `KiB`/`MiB` stay binary.

On the duration side, `max_units` truncates rather than rounds -
`7199s` is "1h 59m", not "2h 0m", since overstating is the wrong
direction for anything like a time-remaining display. And
`parse_duration` walks the string token by token and fails on the
first thing it can't eat, so `"1h banana"` or `"1 hour"` raise instead
of silently becoming 3600. Had to put `ms` ahead of `m` in the regex so
`"5ms"` doesn't get read as five minutes plus a stray `s`.

Added `tests/test_humanize.py` (unittest, stdlib only) — 23 tests
covering both directions for both types, the rounding carry, exact
decimal parsing, round-trips through format -> parse, and a pile of
junk input on each parser. All passing. Ran each CLI subcommand by
hand too, including the exit code on unparseable input.

## 2026-10-01

Added `scripts/uuid.js` — UUID generation and parsing per RFC 9562:
random v4 and time-ordered v7. Node already has `crypto.randomUUID()`
for v4 but nothing for v7, and v7 is the one I'd actually want as a
database primary key: the first 48 bits are a Unix ms timestamp, so ids
sort by creation time and inserts don't scatter across random pages of
a B-tree index the way v4 does. No dependencies beyond `node:crypto`.

The part that took actual thought was ordering *within* a millisecond.
Two v7s from the same ms with fully random tails sort randomly relative
to each other, which quietly breaks the whole point. Used the 12-bit
`rand_a` field as a counter instead (the spec's "method 1"), seeded
from random bits but capped to the lower half of the range so there's
always at least 2048 increments of headroom. When it does overflow, the
timestamp gets bumped forward 1ms rather than wrapping the counter -
same for a clock that jumps backwards (NTP correction): the generator
just keeps going from the last timestamp it issued. The embedded time
can drift a little ahead of real time under load; that's the right
trade versus ever emitting an id smaller than the last one.

Also hit the classic JS 32-bit bitwise trap: current ms timestamps are
around 2^40, so shifting the high bytes out with `>>>` gives garbage.
Split it with `Math.floor(ts / 2 ** 16)` first and wrote a test with a
timestamp above 2^47 specifically to catch that if anyone "simplifies"
it later.

Added `tests/test_uuid.js` (`node --test`) — 13 tests: v4
shape/version/variant over 200 samples and agreement with
`crypto.randomUUID()`, version/variant bits overriding all-`0xff`
random input, v7 timestamp round-trip, >2^32 timestamps, sort order
across ms, 1000 strictly-increasing ids in a single ms, counter
overflow, backwards clock, out-of-range clocks throwing, variant
detection on parse, and malformed strings being rejected. All passing.
Also ran the CLI by hand (`v7 -n 3`, `parse` on a fresh v7, and the
exit codes on bad input) before committing.

## 2026-09-28

Added `scripts/jwtverify.js` — actually verifies a JWT's HMAC signature
(HS256/HS384/HS512) plus its exp/nbf claims, closing the gap
`jwtdecode.js` has said out loud in its own header comment since the
day it was written: "does NOT verify the signature - this is a
debugging tool, not an auth check." No dependencies beyond
`node:crypto`.

`options.algorithms` has no default and is required - that's the one
decision in this script that actually matters for security. The
canonical JWT footgun is a verifier that trusts whatever `alg` the
token's own header claims: an attacker hands you `alg: "none"` (or an
algorithm you never meant to accept) and a verifier that just does
"whatever it says, do that" happily complies. Making the caller state
their allowed algorithms up front means the token's own `alg` field can
only ever fail an allowlist check, never redirect what verification
actually runs. Wrote the `alg: none` case as its own test rather than
trusting the allowlist logic in the abstract.

Comparing the computed signature against the token's own signature
bytes with `crypto.timingSafeEqual` instead of `===` or string
comparison was the other piece worth being deliberate about - a
short-circuiting comparison leaks how many leading bytes of a guessed
signature were already correct, which is the whole class of bug
constant-time comparison exists to close. The one thing that comparison
gets wrong on its own is that it throws instead of returning false on
mismatched lengths, so the length gets checked first - fine to do
because the expected length only depends on the algorithm, never on
anything attacker-supplied, so it isn't leaking anything by checking it
early.

The signature segment is binary, not UTF-8 text, so it can't go through
`jwtdecode.js`'s existing `base64UrlDecode` - that ends in
`.toString("utf8")`, which would silently corrupt arbitrary signature
bytes on the round trip. Rather than re-implement the base64url padding
fixup a second time, pulled that shared step out of `jwtdecode.js` as
`base64UrlToBuffer`, with `base64UrlDecode` now just wrapping it in one
line. Padding logic is exactly the kind of thing not worth having two
copies of that could quietly drift apart. Re-ran `jwtdecode.js`'s
existing test suite unchanged afterward to confirm the refactor didn't
touch any observable behavior before writing a single line of this
script's own tests.

Added `tests/test_jwtverify.js` (`node --test`) — 16 tests covering a
correctly-signed token verifying, wrong secret and tampered-payload
rejection, the `alg: none` case, an algorithm outside the caller's
allowlist being rejected even when it's a real HMAC algorithm, HS384/
HS512 both working when explicitly allowed, a non-HMAC algorithm in the
caller's *own* allowlist failing cleanly instead of crashing, missing
`options.algorithms` throwing, exp/nbf in both directions via the
injected clock, `leewaySec` forgiving a small overshoot, a token with
no exp/nbf at all always being valid, and malformed input being
rejected without throwing versus a non-3-segment token throwing on
purpose. All 16 passing, plus the existing 10 in `test_jwtdecode.js`
still green. Also ran the CLI by hand against a token signed with a
real HMAC secret before committing.

## 2026-09-25

Added `scripts/reservoir.py` — reservoir sampling (Algorithm R): pick
`k` items uniformly at random from a stream of unknown or unbounded
length, in one pass, holding only `k` items in memory the whole time.
Pure stdlib.

The thing that makes this algorithm worth actually sitting with instead
of just copying a snippet: the first `k` items go straight into the
reservoir with nowhere else to go, and every item after that replaces a
uniformly-random existing slot with probability `k/i` where `i` is how
many items have been seen so far (`randint(0, i)` inclusive, landing in
`[0, k)` triggers the replacement). It's not obvious by inspection that
this converges to every item having exactly `k/n` probability by the
end regardless of `n` - the proof is an induction over "probability
this item survives all the way to the end," and getting the `randint`
bound off by one (`i` vs `i - 1`) produces a sampler that still runs,
still looks reasonable, and is quietly biased. That's a bug class a
glance at the output can't catch.

So I tested it two different ways rather than trusting either alone. A
`FakeRng` test double scripts an exact sequence of `randint` return
values against a small hand-worked example, so one test proves the
mechanics are literally correct step by step - this item replaces that
slot, this other one gets discarded - not just "looks plausible."
Separately, a 20,000-trial run against a fixed seed checks the actual
selection frequency lands close to uniform, with a deliberately loose
tolerance so it only fails on a real bias rather than sampling noise -
same style of bound `consistenthash.py`'s remap-fraction test already
uses in this repo. Neither test would have caught everything alone: the
mechanics test can't see a subtly-wrong-but-plausible formula, and the
statistical test wouldn't have told me *why* it was wrong if it failed.

Also reused the injectable-source pattern already established in this
repo - `ratelimiter.py`'s clock, `memoize.js`'s clock - for randomness
instead of time: `rng` defaults to the `random` module but accepts
anything with a `randint(a, b)` method, so a seeded `random.Random`
makes both the statistical test and CLI output reproducible without the
tests depending on real randomness.

Added `tests/test_reservoir.py` (unittest, stdlib only) — 12 tests
across edge cases (negative k, k=0, stream shorter than or equal to k,
empty stream), the FakeRng mechanics tests above, same-seed
reproducibility vs. different-seed divergence, the uniformity check,
and k=1 eventually covering every item given enough draws. All passing.
Also ran the CLI by hand piping a million-line stream through `--k 5`
with a fixed seed twice to confirm reproducibility end to end, and
checked the exit code for a negative `--k`, before committing.

## 2026-09-24

Added `scripts/secretscan.sh` — greps a directory tree for patterns that
look like leaked credentials (AWS access key IDs, PEM private key
blocks, GitHub and Slack tokens, generic api_key/secret/token/password
assignments) and reports `file:line:rule`, with the matched secret
redacted in the output rather than printed in full. `.git/` and
`node_modules/` are always excluded, binary files are skipped via
`grep -I`, and `--ignore GLOB` handles anything else. Exit 1 on any
finding, meant to sit in a pre-commit hook or CI gate. Wraps `grep`, no
other dependencies.

Redaction shows a fixed `…redacted…` placeholder rather than a
length-preserving mask like `****************`, specifically so the
secret's length isn't leaked either - a scanner that reprints what it
found, even partially, into a CI log everyone can read has arguably
just created a second leak of the same secret, often a more durable one
than the original commit.

Found a real bug while testing, not a hypothetical one: the private-key
rule's pattern is `-----BEGIN [A-Z ]*PRIVATE KEY-----`, and the first
version called `grep -InE "$pattern" -- "$file"` - `--` after the
pattern, which is the placement that protects a filename starting with
`-`. But grep only stops treating *all* later arguments as options once
it's seen `--`, so a pattern that itself starts with `-----` got read
as a string of bogus short options instead of a pattern at all. It
errored out on every single call, for every rule, not just the private-
key one - and the `2>/dev/null` on that grep swallowed the error, so
the whole script just quietly reported zero findings everywhere,
looking exactly like a clean scan instead of a broken one. Would have
shipped a scanner that silently scans nothing. Only caught because the
private-key fixture got run for real before committing rather than just
trusting the AWS-key case (which has no leading `-` and worked by
accident the whole time). Fix was moving `--` before the pattern on
both grep calls, and the private-key fixture stayed in the test suite
specifically so this exact failure mode can't come back unnoticed.

Added `tests/test_secretscan.sh` (bash, assertion-based against real
fixture files, matching the `checksum-verify.sh`/`sshconfig-lint.sh`
test style) — 22 assertions: each rule firing on its own fixture, full
secrets never appearing anywhere in the tool's own output, `.git/` and
`node_modules/` genuinely excluded rather than just not crashing, a key
embedded in a binary file never surfacing, correct exit codes for
findings vs. a clean directory, an exact finding count (6, not 5 - one
fixture line legitimately matches two different rules, which is
intentional, not deduplicated), `--ignore` scoping correctly, and both
a bare invocation and a nonexistent path being rejected. All passing.

## 2026-09-23

Added `scripts/memoize.js` — function memoization with optional TTL
expiry, a size cap, and a custom key resolver. Works for sync and async
functions alike, no dependencies.

The part worth writing down is what "memoize an async function" should
even mean for concurrent calls. The obvious version caches the
*resolved* result once the promise settles - which does nothing for
three calls that all land while the first one is still in flight; each
one sees an empty cache and fires its own call, so you get the classic
thundering-herd problem right where memoization was supposed to
prevent it. The fix is caching the promise itself, immediately, before
it's settled - so a concurrent call with the same key just gets handed
that same promise and awaits it like everyone else. No separate
"in-flight" flag or pending-set needed; the cache entry being a pending
promise *is* the in-flight state.

That raised the next question on its own: what happens if that shared
promise rejects? Caching it like a normal success means every caller,
including ones who show up long after the failure, gets handed the
identical stale error for the full `ttl` - even though whatever caused
it might already be fixed. So a rejection evicts its own cache entry
immediately instead of waiting out the ttl. But the eviction handler
can't just delete `cache.get(key)` unconditionally, because by the time
it runs, a different, newer call for the same key might already have
replaced that entry with its own fresh attempt - blindly deleting would
take out someone else's in-progress work, not the failed one. It has to
check the cached value is still *this exact promise* before deleting.
Wrote a test specifically for that race rather than just the simple
"failures don't stick around" case, since that's the version of this
bug that would actually be worth catching.

Went with FIFO eviction for the `maxSize` cap rather than reaching for
`lru_cache.py`'s machinery, which already exists in this repo. A `Map`
gives insertion-order eviction for free; true LRU needs to track access
order too, which is real complexity this script doesn't need - the goal
here is just capping unbounded growth for a large key space, not
optimizing which entry survives under memory pressure.

Added `tests/test_memoize.js` (`node --test`, no npm install) — 12
tests across sync caching, the default resolver's key behavior, ttl
expiry via an injectable clock (so nothing here actually sleeps),
concurrent async dedupe, the rejection-eviction race described above,
FIFO capping, and `clear()`. All passing. Also ran it by hand with a
real `setTimeout`-based ttl and a real concurrent-promise case before
committing, not just the fake-clock version in the tests.

## 2026-09-22

Added `scripts/ringbuffer.py` — fixed-capacity circular buffer: push is
O(1) forever, and once full it silently overwrites the oldest item
instead of growing. Pure stdlib.

The thing it replaces is the "keep the last N" pattern people reach for
by default: a plain list with `append` then `list[-N:]` (or `del
list[0]`) once you're over capacity. That works, but it's O(n) per trim
at capacity, because slicing or deleting off the front re-copies
whatever's left. Fine at N=10, but for something like a rolling window
of request latencies under real throughput, the "keep the last N"
bookkeeping ends up costing more than whatever's actually being
measured. Keeping one fixed-size list and moving a `start` pointer
instead of moving the data makes push O(1) whether the buffer is half
full or has wrapped ten thousand times - proved that last part
specifically with a test that wraps a capacity-3 buffer across 10
pushes, not just once, since a modulo bug that only shows up on the
*second* wrap is exactly the kind of thing a single-wrap test would
miss.

`clear()` was the one part worth being careful about. The obvious
implementation is just resetting `count` and `start` to zero - cheap,
and by every visible behavior (`len()`, iteration, `is_full`) it looks
identical to actually clearing the buffer. But the old items are still
sitting in the underlying list, still reachable through it, so nothing
they're holding onto ever gets garbage collected. `clear()` reassigns
the storage to a fresh list of `None`s instead, and the test checks the
internal `_buf` directly rather than just `len(r) == 0`, so a
regression back to the cheap version would actually get caught.

Added `tests/test_ringbuffer.py` (unittest, stdlib only) — 16 tests
across construction, push (including the multi-wrap case above and a
capacity-1 buffer, which only ever holds the single latest push),
indexing (positive, negative, and one step past both ends of the valid
range), and clear (including the reference-dropping behavior). All
passing. Also ran the CLI by hand - it doubles as a `tail -n`
reimplementation on top of the buffer - over a scratch file, piped
stdin, both default and `--stats` output, and piped `seq 1 100000`
through a capacity-3 buffer to eyeball that memory use doesn't grow
with input size, before committing.

## 2026-09-21

Added `scripts/intervals.py` — interval set arithmetic over half-open
`[start, end)` ranges: add, remove, union, intersection, difference,
gaps within a bound, and total covered length, with the internal list
kept sorted and disjoint at all times. Pure stdlib, just `bisect`.

Picked half-open deliberately rather than out of habit. With closed
intervals, whether `[0, 5]` and `[6, 10]` are adjacent or separated
depends on the step size of whatever type you're holding — integers say
adjacent, floats say there's a gap — so merging needs an epsilon, and
any epsilon you pick is wrong for somebody. Half-open sidesteps it
entirely: `[0, 5)` and `[5, 10)` share no point yet leave nothing
between them, so they merge, and the identical code is correct for
integer timestamps and floats. Confirmed that with a float case in the
tests rather than just asserting it to myself.

The part that actually needed thinking was that `add` and `remove` want
opposite comparisons on the same boundary. When adding, an existing
interval ending exactly at the new `start` should be merged into
(`>=`), because touching means no gap. When removing, an interval
ending exactly at the removed `start` should be left completely alone
(`>`), because touching means no shared point. Same boundary, same two
numbers, opposite answers — easy to write both as `>=`, and the result
would look right on every test that isn't specifically about a shared
edge. Pinned each direction with its own test so it can't quietly
regress.

One small nicety while indexing: `bisect_left(intervals, (start,))`
finds the first interval starting at or after `start` directly on the
tuple list, because a 1-tuple compares as a prefix of `(start, end)`.
That avoids keeping a parallel array of start values purely to have
something to bisect on — which would have been a second structure to
keep in sync with the first, i.e. somewhere for a bug to live.

Added `tests/test_intervals.py` (unittest, stdlib only) — 34 tests
across construction, add, remove, contains, set ops, gaps, total and
the input parser. Beyond the boundary cases above: one range swallowing
three others, removal splitting an interval in two, set ops leaving
both operands unmodified (they build from a copy, but that's the kind
of thing that's true until someone refactors it), gaps clipped to the
requested bounds, total counting overlapping cover once, and the parser
keeping integers as integers so CLI output stays usable as input to the
next thing. All passing. Also ran the CLI by hand over a scratch file
and piped stdin in all four modes and checked the exit codes for
malformed and empty input before committing.

## 2026-09-17

Added `scripts/deepequal.js` — deep structural equality for JS values:
objects (order-independent on keys), arrays (order-sensitive), `Date`,
`RegExp`, `Map`, `Set`, and values with circular references. Primitives
are compared with `Object.is` rather than `===`, so `NaN` equals `NaN`
but `+0` and `-0` don't — the same `SameValue` rule Node's own
`assert.deepStrictEqual` uses. Cycles are handled with a `seen` map of
in-progress `(a, b)` pairs: hitting the same pair again further down the
recursion is assumed equal instead of recursing forever, which also
correctly resolves self-references and objects that reference each
other. `Map`/`Set` comparison matches entries/values by deep equality
with consumption from a working pool, since `Map.get`/`Set.has` only do
reference equality and would miss two differently-referenced-but-equal
object keys/elements. No dependencies.

Added `tests/test_deepequal.js` (Node's built-in `node:test`, no npm
install) — 20 tests covering primitive equality and cross-type
inequality, the `NaN`/`+0`/`-0` edge cases, object key-order
independence, a missing key vs. an explicit `undefined`, deep nested
comparison catching a change three levels down, array order/length
sensitivity, an array never matching a same-shaped plain object,
`Date`/`RegExp` value comparison, `Set`/`Map` equality regardless of
insertion order with object elements matched structurally, and three
circular-reference shapes (self-reference, mutual cross-reference,
nested-in-an-array) all resolving without throwing. All passing. Also
ran the CLI by hand against small file and piped-stdin JSON pairs in
both the equal and not-equal cases, plus a missing-file error, before
committing.
## 2026-09-16

Added `scripts/skiplist.py` — a skip list: an ordered map built from
layered linked lists, where each node is randomly promoted to higher
levels on insert (coin flips with probability `p`, capped at
`max_level`). Search, insert, and delete all walk one pass from the top
level down, which gives O(log n) expected time for all three plus
ordered iteration and range queries, without any tree-rotation logic to
get wrong. Pure stdlib (`random`).

Added `tests/test_skiplist.py` (unittest, stdlib only) — 21 tests
covering constructor validation (`p` outside `(0, 1)`, non-positive
`max_level`), `KeyError` on searching/deleting a missing key, re-inserting
a key overwriting its value without growing `len()`, `__contains__` /
`__getitem__` / `__setitem__` / `__delitem__` matching the underlying
methods, deleting every key returning the list to empty, ascending
iteration regardless of insert order, a 1000-key shuffled
insert/search/iterate pass, inclusive range queries plus `range`
rejecting `start > end`, and two skip lists built from the same seed and
insert order landing on identical top levels and key order. All passing.
Also ran the CLI by hand piping small `key=value` input through stats,
`--search`, `--range`, missing-key, and empty-input modes before
committing.
## 2026-09-18

Added `scripts/sshconfig-lint.sh` — lints an OpenSSH client config file
for footguns `ssh` itself won't error on, it'll just quietly do the
wrong thing: a `Host *` block placed before a specific host (ssh_config
resolves options first-match-wins across matching blocks, top to
bottom, not "most specific wins," so the wildcard block already locks in
anything it set before a later specific block gets a say), the exact
same `Host` pattern declared twice (the second declaration is dead for
any option the first one already set), and a referenced `IdentityFile`
that doesn't exist on disk once `~` and relative-to-the-config's-own-
directory resolution are applied. Deliberately only flags a bare `Host
*` as the wildcard case, not a regex guess at every glob pattern that
happens to be broad — `ssh_config` supports much richer patterns
(`*.example.com`, `!bastion *`) and guessing at those would produce
false positives. No dependencies beyond bash/coreutils.

Originally also had it check `IdentityFile` permissions (flagging
group/world-readable private keys), but discovered while smoke-testing
that `chmod` doesn't reliably restrict permissions on this Windows/Git
Bash setup — a file I'd just `chmod 600`'d still reported back as `644`
from `stat`. Dropped that check rather than ship something I couldn't
actually verify works, and added a missing-IdentityFile-file check
instead, which is fully portable and deterministic.

Added `tests/test_sshconfig-lint.sh` (bash, assertion-based against real
scratch config files, matching the existing `gitstats.sh`/`checksum-
verify.sh` test style) — 11 assertions covering a clean config exiting 0
with zero findings, a messy config catching SHADOWED + DUPLICATE +
MISSING together with correct line numbers and exiting 1, a relative
`IdentityFile` path resolving against the config file's own directory
rather than the working directory (proven by pointing `$HOME` somewhere
the file couldn't be found, so the test would actually fail if
resolution silently fell back to `$HOME`), comments/blank lines not
being parsed as directives, `Key=Value` form matching `Key Value` form,
and a missing config file or extra argument being rejected. All passing.
Also ran the CLI by hand against scratch configs covering all three
finding types plus a clean one before committing.

## 2026-09-14

Added `scripts/consistenthash.py` — a consistent hashing ring: keys and
nodes both hashed onto the same ring, each key owned by whichever node
sits next clockwise from it. Nodes get 100 virtual replicas each by
default so a handful of real nodes still spread evenly instead of
clumping. The actual point of the exercise versus `hash(key) %
num_nodes`: adding or removing a node only reshuffles the keys that were
actually near it, not the whole keyspace.

Added `tests/test_consistenthash.py` (unittest, stdlib only) — 13 tests
covering constructor validation, idempotent `add_node`, `KeyError` on
removing an unknown node, `LookupError` on an empty ring, deterministic
key->node mapping regardless of node insertion order, and the actual
rebalancing guarantee: adding a 4th node to a 3-node ring remaps roughly
a quarter of 2000 test keys (not nearly all of them, which is what
mod-based hashing would do), and removing that node moves back exactly
the keys that were on it, leaving everything else untouched. All passing
— checked the real remap fraction (~24.5%) by hand before picking the
test's bounds, and ran the CLI against a small piped node list in both
stats and `--keys` mode.

## 2026-09-11

Added `scripts/lfu_cache.py` — an LFU cache with O(1) get/put, ties broken
by least-recently-used, using the classic frequency-bucket structure (a
dict of key->node plus one doubly linked list per hit-count, and a
tracked minimum frequency) instead of a heap or a scan-for-the-minimum
frequency dict. Complements the existing `lru_cache.py`: same shape of
problem, different eviction policy — LFU survives a hot key going quiet
for a moment during a burst of one-off cold keys, which would flush it
out of a plain LRU.

Added `tests/test_lfu_cache.py` (unittest, stdlib only) — 15 tests
covering basic get/put/eviction, frequency tracking (`get` and `put` on
an existing key both counting as a use), tie-breaking by recency within a
frequency bucket, a hot key surviving 50 rounds of cold one-off arrivals,
and a two-cycle evict-then-refill sequence specifically to check the
`_min_freq` bookkeeping stays correct across repeated eviction rounds,
not just the first one. All passing. Also ran the module directly and
hand-checked the eviction trace before writing the formal tests.

Also noticed while syncing today that the last two PR merges (2026-09-09
and 2026-09-10) silently dropped their devlog.md entries again — same
failure mode as the 2026-09-07 one. Restored both in a separate commit
before starting today's work.

## 2026-09-10

Added `scripts/bloomfilter.py` — a Bloom filter: fixed-size, no-collision-
storage probabilistic set that says "definitely not present" or "maybe
present" with a tunable false-positive rate, sized automatically from an
expected item count and target rate via the standard optimal-m/k formulas.
Used Kirsch-Mitzenmacher double hashing (two SHA-256 hashes combined as
`h1 + i*h2`) to derive all the hash rounds instead of needing a separate
hash function per round. No deletion support on purpose — clearing a
shared bit would turn a real membership into a false negative, which
defeats the whole point.

Added `tests/test_bloomfilter.py` (unittest, stdlib only) — 14 tests
covering constructor validation, sizing matching the textbook formulas
exactly, zero false negatives across 300 added items, and an empirical
false-positive check (2000 disjoint probes against a filter sized for 200
items at 1%) staying well under a 5x safety margin. Also ran the CLI by
hand against a small piped item list in both stats mode and `--check`
mode before committing.

## 2026-09-09

Added `scripts/unionfind.py` — disjoint-set union (union-find) over
arbitrary hashable elements, with path compression and union by rank, for
"are these two connected" queries and connected-component grouping without
re-running BFS/DFS from scratch on every question. Made `find()` raise
`KeyError` on an element that was never registered, rather than silently
treating an unrecognized name as its own fresh singleton — `union()` and
the CLI's `--connected` flag both auto-register their arguments first
(since union-find is normally built incrementally straight off a stream
of edges), but a bare connectivity query against a name that's never
appeared anywhere is much more likely a typo than a deliberate new
element, so it fails loud instead of quietly returning a confident-looking
`False`. Path compression is written iteratively (two `while` loops, not
recursive) specifically because a recursive version hits Python's default
recursion limit on a long enough chain before union-by-rank gets a chance
to keep the tree shallow - tested that directly with 999 sequential
unions forming one long chain, not just a couple of small hand-picked
cases. `tests/test_unionfind.py` (16 tests) covers connectivity
(transitive across a chain, unrelated elements staying disconnected),
`union()`'s True/False return distinguishing a real merge from a no-op,
`find`/`connected` raising `KeyError` on an unregistered element, `add()`
being idempotent, component size and grouping, `num_components()`
decreasing correctly as sets actually merge (and not double-counting when
re-unioning an already-connected pair), and that 1000-element chain. All
passing. Smoke-tested the CLI for real against a small edges file, both
grouped output and `--connected`, plus stdin input.

## 2026-09-08

Noticed today that `devlog.md`'s 2026-09-07 entry had vanished from
`main` — it wasn't a bad merge I did just now, it went missing days ago
when PR #19 (semver.py) and PR #20 (envtemplate.sh) both tried to insert
their entry at the same spot in the file and the conflict got resolved by
dropping one side entirely. Pulled the actual text back out of PR #20's
commit (`3752eb1`) and restored it at the top, in the right chronological
spot. Lesson: `devlog.md`'s "new entries go on top" convention means
every single day's PR touches the exact same lines, so overlapping open
PRs are a guaranteed conflict — worth merging same-day rather than
letting two queue up unmerged next time.

Added `scripts/queryparams.js` — parses/stringifies
`application/x-www-form-urlencoded` query strings into a plain object,
where a repeated key (`a=1&a=2`) or bracket notation (`a[]=1&a[]=2`)
collapses into an array, matching what most backend frameworks actually
do with query strings instead of the flat list of pairs `URLSearchParams`
deliberately keeps. `+` decodes to a space and re-encodes back to `+` on
the way out (the `application/x-www-form-urlencoded` convention, not
`%20`), and both array notations parse to the identical result regardless
of which one a given API happened to produce. Deliberately scoped to flat
scalars/arrays only — no `a[b]=c` nested-object notation, which is most of
the actual complexity in something like the `qs` npm package and not
usually needed. `tests/test_queryparams.js` (15 tests) covers plain
parsing, repeated-key and bracket-notation array collapsing (including
three-plus repeats), a value-less key, percent- and `+`-decoding, a
leading `?` being stripped, the empty-string case, both stringify array
formats, `+`/delimiter-character encoding, and a full round-trip of a
mixed scalar/array object through `parse(stringify(...))`. All passing.
Smoke-tested both directions via the CLI, including a value containing a
literal `&` and `=` to confirm those actually get encoded rather than
corrupting the output.

## 2026-09-07

Added `scripts/envtemplate.sh` — renders a template file's `${VAR}`
placeholders from the environment, but unlike plain `envsubst`, a
genuinely **unset** variable is a hard error by default; a variable
deliberately set to `""` is fine and substitutes as empty. Checked with
`[ -v "$var" ]` rather than `[ -n "$var" ]`, since those two are different
questions and conflating them is exactly the footgun this exists to avoid
(a typo'd placeholder name silently rendering as blank in a real config
file, instead of failing loudly). Substitution itself is done with bash's
own `${string//search/replace}` parameter expansion rather than `sed`,
specifically so a secret value containing `&`, `/`, or a backslash can't
get misinterpreted as a `sed` backreference or delimiter and corrupt the
output. `--only VAR,VAR,...` restricts both substitution AND the
missing-variable check to just the named variables, so a template that
also references some other tool's placeholder doesn't fail just because
that one happens to be unset in this invocation's environment.
`tests/test_envtemplate.sh` (15 tests), against real scratch template
files and a real environment, no mocking needed: the empty-but-set case,
the genuinely-unset error case (with the variable name actually appearing
in the message), `--allow-unset` recovering it, `--only`'s substitution
and missing-check scoping, a no-placeholders template passing through
unchanged, a missing template file, and a bare invocation with no
arguments. All passing.

## 2026-09-05

Added `scripts/semver.py` — a Semantic Versioning (semver.org) parser and
comparator: `Version.parse()`, directly-orderable `Version` objects via
`functools.total_ordering`, plus `compare()`/`sort_versions()` string
convenience wrappers. The part worth actually getting right is prerelease
precedence: identifiers are compared per dot-separated field as either an
integer or an ASCII string (never as one whole string), so `beta.2 <
beta.11` comes out correctly instead of following plain string-sort order
(which would put "11" before "2"); a numeric identifier always ranks
lower than an alphanumeric one at the same position; a longer prerelease
with a matching prefix outranks a shorter one; and a real release always
outranks any prerelease of the same major.minor.patch. Build metadata
parses and round-trips through `str()` but never affects comparison or
equality, per spec. `tests/test_semver.py` (17 tests) covers all of the
above plus rejecting a leading zero in a numeric component (per the spec's
actual grammar, not just "looks close enough"), and — the one I actually
pulled straight from semver.org — sorting their own worked precedence
example (shuffled with a fixed seed) back into its documented canonical
order. All passing. Smoke-tested against that same canonical list before
writing the formal test for it, plus the CLI's three subcommands
(`parse`/`compare`/`sort`) against real version strings.

## 2026-09-04

Added `scripts/jsonpath.js` — a small subset of JSONPath: dot keys,
`['bracket keys']` for names that aren't valid dotted identifiers, numeric
array indices, and `*` wildcards (`.*`/`[*]`) over both arrays and
objects. No dependencies. A wildcard over an object yields `Object.values()`
rather than keys, since pulling a field across every entry of a map-shaped
object is the actual common case. Deliberately not full JSONPath — no
filter expressions, no recursive descent, no slicing, no negative
indices — just enough to walk into nested JSON and pull a field or list of
fields without shelling out to `jq`. `tests/test_jsonpath.js` (14 tests)
covers the root path, plain and bracket-quoted key access, numeric
indexing, array and object wildcards, missing keys/out-of-range indices
returning an empty match list instead of throwing (a genuine miss, not an
error) versus an actually malformed path (missing `$`, an unrecognized
token) throwing synchronously, `queryOne`'s first-match/`undefined`
behavior, and a wildcard chained into a key that's absent on some elements
correctly dropping those elements instead of collecting `undefined`s. All
passing. Smoke-tested against a small nested JSON fixture via both the
module API and the CLI before writing the formal tests, including the
no-match case to confirm the CLI's exit-1 convention.

## 2026-09-03

Added `scripts/diskalert.sh` — checks filesystem usage percentage for one
or more paths against `--warn`/`--critical` thresholds and exits
Nagios/Icinga-plugin-style: `0` OK, `1` WARNING, `2` CRITICAL, `3` UNKNOWN,
using the worst status across all paths given as the overall exit code.
Uses `df -P` specifically (not plain `df`) because the POSIX format
guarantees one line of output per filesystem, where the default format can
wrap a long device name onto a second line and break column parsing —
found that the hard way by testing against this machine's real, unusually
long Git-for-Windows mount path before settling on `-P`. A non-numeric
`Capacity` column (some virtual/network filesystems report one) is treated
as UNKNOWN rather than silently coerced to 0 or crashing on the integer
comparison. `tests/test_diskalert.sh` (14 tests) stubs `df` via a fake
executable prepended onto `PATH` so percentages are fully controlled
instead of depending on the test machine's actual disk usage: each status
bucket, custom thresholds shifting a percentage between buckets, multiple
paths reporting the worst one as the overall exit code, a nonexistent path
failing fast before any `df` call, and both a non-numeric threshold and
`--warn` > `--critical` being rejected. All passing. Also ran it for real
(unstubbed) against `.` and against `/no/such/path` before writing the
mocked tests, to make sure the real `df -P` output actually parses the way
I assumed.

## 2026-09-02

Added `scripts/csvstringify.js` — the writer counterpart to `csvparse.js`:
an RFC 4180 CSV serializer that quotes a field only when it actually needs
it (contains a comma, a double quote, or a line break) and doubles
embedded quotes, instead of either a naive `join(",")` that breaks on real
data or quoting every field unconditionally. Defaults to CRLF line endings
per spec, matching what `csvparse.js` already reads. `fromObjects`/
`stringifyObjects` take an array of objects and infer the header row from
the union of every record's keys (first-seen order), filling a missing key
with an empty field rather than `"undefined"`; an explicit `headers` array
overrides the order/subset. `tests/test_csvstringify.js` (12 tests) covers
quoting for each of the three trigger characters, `null`/`undefined`
becoming an empty field, plain values staying unquoted, row/full-text
joining, the empty-input case, header inference and explicit ordering, and
two full round-trips through `parseCsv`/`toObjects` to confirm the two
scripts actually interoperate rather than just each passing their own
tests in isolation. All passing. Smoke-tested the CLI against a real JSON
file with a field containing both a comma and an embedded quote, and
against array-of-arrays input, before committing.

## 2026-09-01

Added `scripts/jsonschema_lite.py` — a minimal JSON-Schema-style validator:
`type`, `enum`, `required`, `properties`, `items`, `minLength`/`maxLength`,
`minimum`/`maximum`, `pattern`, `additionalProperties`. Pure stdlib, no
`jsonschema` dependency. The annoying detail I made sure to actually handle:
Python's `bool` is a subclass of `int`, so a naive `isinstance(x, int)` type
check would silently accept `True`/`False` in an `integer` or `number`
field — `_check_type` explicitly excludes `bool` from both. `type` checks
also short-circuit the rest of that node's checks, so a wrong-type value
doesn't also spam `minimum`/`pattern` errors that are meaningless against
it. `tests/test_jsonschema_lite.py` (20 tests) covers every type passing
and failing, the bool-vs-integer/number distinction, union types, an
unknown type raising `SchemaError` instead of silently no-op'ing, enum,
string/array length limits, numeric bounds, regex patterns, array `items`
with the index threaded into the error path, required/missing properties,
`additionalProperties: false` rejecting extras (and the default allowing
them), multiple errors collected together instead of stopping at the
first, and a nested array-of-objects case. All passing. Smoke-tested for
real via the CLI against a sample JSON file and schema — correctly caught
an extra property not in the schema and exited 1.

## 2026-08-31

Added `scripts/asciitable.js` — renders an array of objects as a bordered
ASCII table, with optional explicit column selection/ordering/renaming.
`tests/test_asciitable.js` (10 tests) covers inferred vs. explicit
columns, column width taking the max of header and every cell, header
renaming, subset selection, null/undefined rendering as empty rather than
literal text, and the empty-input cases. All passing. Caught a real bug
while writing the tests, not just a miscounted expectation (though there
was also one of those, fixed alongside it): an empty `rows` array with an
explicit `columns` list rendered a doubled closing border, since the
header-separator border and the final border were pushed unconditionally
as two separate lines that become identical and adjacent when there are
zero rows between them. Fixed by only pushing the closing border when at
least one data row exists. Smoke-tested for real against actual JSON data
via the CLI, both from a file and piped through stdin.

Added `scripts/tarbackup.sh` — creates a timestamped `.tar.gz` backup of a
directory, pruning old backups beyond `--keep`. Hit a real, classic
gotcha immediately while smoke-testing: GNU tar treats an archive path
starting with a drive letter and colon (`C:\Users\...` - every absolute
path on this platform) as a remote `host:file` spec and tries to shell
out over SSH, failing with `Cannot connect to C: resolve failed` instead
of just writing the file. Fixed with `--force-local` on every tar
invocation. `tests/test_tarbackup.sh` (15 tests) covers a real backup
producing a non-empty archive that genuinely contains the source's files
(verified by listing the archive's actual contents), the retention logic
correctly pruning the 2 oldest of 5 fabricated backups with controlled
timestamps, `--dry-run` provably not creating or deleting anything while
still reporting what it would do, and three argument-validation
rejections. All passing.

## 2026-08-29

Added `scripts/polynomial.py` — single-variable polynomial arithmetic:
add, subtract, multiply, Horner's-method evaluation, and differentiation.
Trims trailing zero coefficients on every construction so degree always
reflects the true highest non-zero term. `tests/test_polynomial.py`
(26 tests) covers construction edge cases (trailing zeros, all-zero,
empty input, degree tracking), all four arithmetic operations including a
resulting zero leading term getting trimmed and a polynomial minus itself
being zero, Horner evaluation against hand-computed values, derivatives
including a constant's derivative and a second derivative, string
formatting (multi-term, negative middle terms, the zero polynomial,
coefficient-1 omission), and coefficient-string parsing. All passing.
Smoke-tested for real via the CLI across formatting, evaluation, and
derivative modes, checked by hand against the math.

Added `scripts/urlcheck.sh` — checks a URL's HTTP status code and response
time via curl, reporting OK/WARN/FAIL against an expected status and an
optional latency threshold; distinct exit codes for "wrong status/too
slow" (1) vs. "couldn't connect at all" (2). `tests/test_urlcheck.sh`
(17 tests) runs against real live requests to example.com (IANA-reserved
for exactly this use, so it's a stable target) — a real 200 reporting OK,
a genuine 404 path matching an `--expect-status 404` check, a status
mismatch reporting FAIL, an impossibly tight 1ms latency threshold
reliably triggering WARN against a real network round trip, a generous
threshold not triggering it, an unreachable host hitting the hard-failure
exit code, and three argument-validation rejections. All passing. Skips
cleanly instead of failing outright if there's no network access.
Smoke-tested by hand against example.com first (correct/wrong status,
tight/loose latency thresholds, and a genuinely unreachable host) before
the millisecond-parsing logic (dodging bc/awk float math by exploiting
curl's fixed 6-decimal-digit time_total format) went into the test suite.

## 2026-08-28

Added `scripts/statemachine.js` — a small finite state machine: named
states, named events with optional guards, and onEnter/onExit hooks
around each transition. `tests/test_statemachine.js` (13 tests) covers
starting state, an unknown-initial-state throw, a defined event
transitioning and returning true, an undefined event being a no-op
returning false, a full cycle, `can()`, `history` recording every state
(including the initial one) and returning a mutation-safe copy,
onEnter/onExit firing in the correct order, a failing guard blocking the
transition, a passing guard letting it through, shared mutable context,
and an undefined transition target throwing. All passing. Smoke-tested
for real by modeling a small order-processing workflow (pending -> paid
-> shipped, with a guard on payment amount) and confirming the guard
correctly blocked/allowed the transition and hooks fired in order.

Added `scripts/processwatch.sh` — checks whether a process is alive by
PID/pidfile or a best-effort name pattern, optionally running a restart
command and re-checking if it isn't. Hit two real, non-obvious bugs while
building and smoke-testing this one, both fixed before writing the test
suite: (1) this platform's `ps -W` fallback (used since neither `pgrep`
nor POSIX `ps -eo` exist here) only exposes a process's executable path,
never its actual arguments, meaning `--pattern` against a script name can
never match here — discovered by testing against a real launched script
and getting a false NOT-RUNNING result, then confirmed by inspecting raw
`ps -W` output directly; documented as a platform-dependent limitation
rather than silently left broken, with `--pid`/pidfile promoted to the
primary, reliable mode (`kill -0`, portable everywhere) instead.
(2) the resolved PID from a pidfile was being cached once at startup, so
after `--restart-cmd` rewrote the pidfile with a new PID, the
restart-confirmation retry loop kept checking the stale PID and always
reported failure even when the restart genuinely worked; fixed by
re-reading the pidfile fresh on every liveness check.
`tests/test_processwatch.sh` (16 tests) runs entirely against real
backgrounded processes and real PIDs, including the full restart path
against an actual pidfile-rewriting restart command. All passing.

## 2026-08-27

Added `scripts/colorconvert.js` — converts colors between hex, RGB, and
HSL, implementing the real max/min/delta-based conversion formulas rather
than an approximation. `tests/test_colorconvert.js` (17 tests) covers hex
parsing (6-digit, no-`#`, 3-digit shorthand expansion, case-insensitivity,
invalid-input rejection), hex formatting and its range/integer validation,
RGB->HSL for pure red/white/black/neutral-gray (each a known,
hand-verifiable value) plus a real-world color's exact conversion,
HSL->RGB round-tripping the same known colors, out-of-0-360 hues wrapping
correctly, and a full hex->RGB->hex round trip landing on the exact
original string. All passing. Smoke-tested for real across all three
input formats via the CLI, including confirming that hex->HSL->RGB
rounding drift (52 vs. 51 on one channel) is harmless: converting the
drifted RGB back to HSL still lands on the identical HSL value.

Added `scripts/envcheck.sh` — checks that a list of required environment
variables are set and non-empty in the current shell, reporting MISSING
and EMPTY separately (an unset var and a var deliberately set to ""
usually mean different things went wrong). Takes variable names directly
or via a `--file` list that skips comments and blank lines.
`tests/test_envcheck.sh` (16 tests) runs against a real shell environment
with actually-exported variables (not mocked) — a mixed set/empty/missing
case reported correctly with the right exit code, a fully-satisfied check
exiting 0, `--file` correctly skipping comments/blanks while checking the
real names, and five distinct rejection cases (invalid name, digit-leading
name, no arguments, missing requirements file, `--file` combined with
positional args). All passing. Smoke-tested for real by exporting actual
environment variables in the shell first and running the script directly
against them before writing any of the formal tests.

## 2026-08-26

Added `scripts/checksum-verify.sh` — generates or verifies a manifest of
SHA-256 checksums for every file under a directory, reporting MISMATCH,
MISSING, and EXTRA files separately instead of a flat pass/fail like plain
`sha256sum -c`. `tests/test_checksum-verify.sh` (18 tests) covers
well-formed hash generation checked directly against `sha256sum`'s own
output, `--out` writing a real manifest, a clean verify, a dirty tree
catching one of each failure mode simultaneously with the correct exit
code, an empty directory, and four argument-validation error cases. All
passing. Hit a real bug while smoke-testing on this platform before
writing the tests: GNU `sha256sum` prefixes its output line with a literal
backslash whenever the given path contains a backslash — true of every
path here — and that marker was leaking into the stored hash via a naive
`cut -d' ' -f1`, silently corrupting every checksum in the manifest. Fixed
by stripping the leading backslash before extracting the hash field.

Added `scripts/sudoku_solver.py` — solves a 9x9 Sudoku via backtracking
with row/column/box constraint checking. Validates the input isn't
already contradictory before attempting to solve, so an already-broken
puzzle fails immediately with a clear message instead of searching a
space that can never succeed. `tests/test_sudoku_solver.py` (15 tests)
covers both accepted input formats, malformed-input rejection,
placement-validity checks for each of the three constraint types
individually, solving a known puzzle to its known solution, confirming
the solved grid is a fully valid Sudoku (every row/column/box a genuine
permutation of 1-9, not just non-empty), an already-solved grid passing
through unchanged, a contradictory grid correctly failing, and the
formatted output's box separators. All passing. Smoke-tested for real
against an actual puzzle file (solved correctly, verified by eye) and via
stdin, plus a deliberately broken puzzle to confirm it's rejected before
the solver even starts searching.

## 2026-08-25

Added `scripts/ipcalc.py` — IPv4 subnet calculator: given an address in
CIDR notation, reports the network/broadcast address, netmask, wildcard
mask, usable host range, and host counts, built on stdlib `ipaddress`.
Handles `/31` (RFC 3021 point-to-point, both addresses usable) and `/32`
(single host) as explicit special cases rather than letting the normal
"first and last address reserved" math silently produce zero or negative
usable hosts. `tests/test_ipcalc.py` (11 tests) covers a typical `/24`, a
small `/30`, the `/31` and `/32` edge cases, a large `/8`, the
entire-address-space `/0`, host bits being masked out of the reported
network while preserved in the original address, the wildcard mask being
the netmask's inverse, and rejection of an unparseable address and an
out-of-range prefix. All passing. Smoke-tested for real against `/24`,
`/30`, and `/32` inputs and checked the output by hand against known
subnet math.

Added `scripts/jwtdecode.js` — decodes a JWT's header and payload for
inspection (base64url decode + JSON pretty-print, plus a human-readable
summary of `iat`/`nbf`/`exp`), with signature verification explicitly and
deliberately out of scope — the CLI prints a reminder of that on every run
so it can't be mistaken for an auth check. `tests/test_jwtdecode.js`
(10 tests) covers decoding a well-formed token, round-tripping data whose
base64 form would need `+`/`/`/padding characters (proving the base64url
substitution is correct in both directions), all three padding-length
cases directly, rejecting a wrong segment count and invalid-JSON header/
payload separately, rejecting a non-string input, claim-description
formatting including a correctly-flagged expired token, and the
no-standard-claims-present case. All passing. Smoke-tested for real by
constructing an actual signed-shaped JWT (fake signature, real header/
payload) and decoding it via the CLI — timestamps and claims all printed
correctly.

## 2026-08-24

Added `scripts/sslcheck.sh` — reports how many days remain before a TLS
certificate expires (live `host:port` via `openssl s_client`, or a local
cert file), exiting 0/1/2 for OK/WARN/EXPIRED so it can be used directly
as a monitoring check. `tests/test_sslcheck.sh` (13 tests) runs entirely
against real `openssl`-generated certificates in a scratch dir — a
far-future cert, a ~4-day cert crossing the default warn threshold, the
same cert flipping back to OK under a tighter `--warn-days`, and a cert
with an explicit past validity window reporting EXPIRED — plus rejection
of a missing file, host+file given together, no arguments, and a
non-numeric `--warn-days`. All passing. Hit a real MSYS/Git-Bash gotcha
while building the test fixtures: a single leading slash in `-subj
"/CN=test"` gets silently path-converted to a Windows path before
reaching the native `openssl.exe`, corrupting the subject; fixed by using
`"//CN=test"` (the standard MSYS escape) instead of reaching for
`MSYS_NO_PATHCONV=1`, which broke resolving `mktemp -d`'s `/tmp/...` paths
instead. Also smoke-tested for real against a live host (`github.com`,
correctly reported 37 days remaining) in addition to the local fixtures.

Added `scripts/wordwrap.js` — wraps plain text to a fixed column width,
breaking at word boundaries, preserving blank-line paragraph breaks, and
hard-breaking any single word longer than the width instead of letting it
overflow. Takes an optional `indent` that counts against the requested
width rather than pushing lines past it. `tests/test_wordwrap.js`
(11 tests) covers text that already fits, breaking only at word
boundaries, whitespace collapsing, empty input, a long word hard-breaking
into exact-width chunks (both standalone and mid-paragraph after topping
off the current line), paragraph preservation, internal-newline
collapsing, indent behavior, a non-positive width throwing, and
independent wrapping of multiple paragraphs. All passing. Smoke-tested for
real against an actual two-paragraph text file at several widths and with
an indent, plus piped through stdin — output matched expectations in
every case.

## 2026-08-21

Added `scripts/logrotate.sh` — rotates a log file past a size threshold
(`app.log` -> `app.log.1.gz`, shifting older generations up to `.2.gz`,
`.3.gz`, ... and dropping anything beyond `--keep`), gzip-compressed by
default with a `--no-compress` plain-text option. `tests/test_logrotate.sh`
(18 tests) covers the no-op-under-threshold case, a first rotation
preserving content and truncating the original, a second rotation
correctly shifting `.1.gz` to `.2.gz`, `--no-compress` output, `--keep 0`,
the retention cap actually dropping older content on a third rotation, and
rejection of a missing file and a non-numeric `--max-size`. All passing.
Smoke-tested for real against scratch files first and caught a real bug in
the process: with `--keep 0` the completion message claimed the content
was rotated to a `.1.gz` file that was never actually created (content was
silently discarded instead) — fixed the message to honestly say
"discarded" before writing the test suite around the corrected behavior.

Added `scripts/promisepool.js` — runs an array of async tasks with a
concurrency cap, resolving with results in original task order regardless
of completion order. Takes a `stopOnError` option: fail-fast (default,
matching `Promise.all`) or collect every result `allSettled`-style even
after failures. `tests/test_promisepool.js` (9 tests) covers order
preservation, the concurrency cap never being exceeded (checked via a live
counter, not inferred from timing), concurrency exceeding the task count,
an empty task list, strictly-sequential behavior at concurrency 1, both
`stopOnError` modes, a synchronous throw being treated as a rejection, and
`concurrency < 1` throwing. All passing. Smoke-tested for real with six
simulated randomized-duration fetches at a concurrency cap of 2 — max
concurrent tasks observed live via a counter never exceeded 2, and results
came back in the original `a..f` order despite finishing out of order.

## 2026-08-20

Added `scripts/cronparse.sh` — validates a 5-field cron expression and
describes it in plain English (e.g. `*/15 * * * *` -> "Runs every 15
minutes."). Supports `*`, `*/N` steps, single values, `A-B` ranges, and
plain-number comma lists per field, with real bounds checking (minute
0-59, hour 0-23, day-of-month 1-31, month 1-12, day-of-week 0-7 with both
0 and 7 meaning Sunday) and specific error messages for backwards ranges,
zero/negative steps, and non-numeric values. `tests/test_cronparse.sh`
(14 tests) checks exact output strings for each field-syntax variant, all
five fields combining into one sentence, the Sunday alias, and seven
distinct rejection cases. All passing. Smoke-tested for real against a
dozen expressions before writing the tests, including a mixed-list-item
rejection and a backwards-range rejection, to lock down the exact wording
the tests now check.

Added `scripts/linediff.js` — a from-scratch line diff via longest common
subsequence, printed unified-diff style (`-`/`+`/` ` prefixes, collapsible
context like `diff -u`). `tests/test_linediff.js` (13 tests) covers
identical inputs, single add/delete, a replaced line rendering as
delete-then-add, fully disjoint inputs, both empty-vs-non-empty
directions, `hasChanges` accuracy, both default and zero-context
formatting, and a longer diff confirming unchanged lines stay intact
around a single change. All passing. Smoke-tested for real as a CLI
against two actual files — caught and fixed a real bug in the process:
naively splitting a file's content on `"\n"` produces a phantom empty
trailing line when the file ends in a newline (which almost all text files
do), showing up as a spurious extra blank diff line; fixed by stripping
exactly one trailing empty element after the split.

## 2026-08-19

Added `scripts/heap.js` — an array-backed binary min-heap / priority queue:
`push`/`pop`/`peek` in `O(log n)` (`O(1)` for `peek`), plus a static
`heapify()` that builds a heap from an existing array in `O(n)` via the
standard bottom-up sift-down construction, instead of `O(n log n)` from
individual pushes. Takes an optional comparator so it doubles as a max-heap
or a priority queue over objects. `tests/test_heap.js` (12 tests, Node's
built-in test runner) covers ascending pop order, peek without removal,
size tracking, both empty-heap error cases, duplicate values, a custom
max-heap comparator, an object priority queue, `heapify` correctness, and a
500-element randomized input checked against `Array.prototype.sort`. All
passing. Smoke-tested for real as a task priority queue — pushed four
`{task, priority}` objects out of order and popped them back out in
priority order.

Added `scripts/logparse.py` — parses Apache/Nginx "combined" access log
lines via a single regex and reports status code counts, top client IPs,
top request paths, and total bytes transferred. Non-conforming lines are
counted as `skipped` rather than raising, and a `-` byte count is treated
as `0`, both real cases in production log files. `tests/test_logparse.py`
(12 tests) covers field parsing, the `-` byte case, malformed/empty lines
returning `None` instead of raising, full `analyze()` totals across a mixed
sample (matched/skipped counts, per-status, per-IP, per-path, byte sum), an
empty input, and `format_report()`'s `--top` truncation. All passing.
Smoke-tested for real against a 7-line sample log (including one deliberately
malformed line) both as a file argument and piped through stdin — output
matched expectations both ways.

## 2026-08-17

Added `scripts/huffman.py` — a real Huffman coding compressor/decompressor:
builds a binary tree from byte frequencies via a min-heap, generates
prefix-free codes, and packs them into a small self-contained binary format
(magic + original length + frequency table + packed bits). Handles the
degenerate single-symbol and empty-input cases explicitly instead of
crashing on a zero-length code. `tests/test_huffman.py` (12 tests) covers
round-tripping empty input, a single repeated byte, ordinary text, all 256
byte values, random binary data, and that a skewed distribution actually
compresses smaller than the input — plus a direct check of the Huffman
prefix property (no code is a prefix of another) and that more frequent
symbols never get longer codes than rarer ones. All passing. Smoke-tested
for real: compressed a 9000-byte sample text to 5175 bytes (57.5%) and
diffed the decompressed output against the original — identical.

Added `scripts/gitprune.sh` — lists (or `--delete`s, with a confirmation
prompt unless `--yes`) local git branches already merged into a base branch
(auto-detects `main`/`master`, or takes `--base`), always excluding the base
branch and whichever branch is currently checked out. Uses `git branch -d`
(never `-D`) so it can't discard unmerged work. `tests/test_gitprune.sh`
(11 tests) builds a real scratch repo with a merged branch and an unmerged
branch with its own commit, and asserts the merged one gets listed and
deleted while the unmerged one and the base branch are never touched, plus
rejection of a bad `--base` and a non-repo directory. All passing. Also ran
it for real against a scratch repo with two merged branches and one
unmerged branch — dry run and `--delete --yes` both behaved exactly as
expected.

## 2026-08-15

Added `scripts/loc.sh` — a tiny `cloc`-alike: counts lines of code per
file extension under a directory, `.git`/`node_modules`/`__pycache__`/
`.venv` pruned by default, `--exclude` for more, `--no-blank` to count
only non-blank lines. `tests/test_loc.sh` (10 tests) covers per-extension
totals across nested directories, the "(no extension)" bucket counting
real no-extension files but specifically *not* a pruned `.git/config`
(whose own basename also lacks an extension — the case that would
silently inflate the count if pruning were broken), `--no-blank`'s
non-blank-only totals, `--exclude` pruning an extra directory beyond the
defaults, an empty directory, and a missing path. All passing (after
fixing two arithmetic mistakes in my own fixture's expected counts — I'd
mentally logged `b.py`'s "0 blank lines" as "0 non-blank lines", which
are opposites). Real smoke test against this repo itself
(`loc.sh . --exclude .venv --exclude __pycache__`) — correctly broke down
py/sh/md/js/no-extension across all 62 tracked files.

Added `scripts/ini_parser.py` — parses and serializes simple INI-style
config (`[section]` headers, `key = value` or `key: value`, `;`/`#`
comments, optionally quoted values) into `{section: {key: value}}` and
back. `tests/test_ini_parser.py` (16 tests) covers basic section/key
parsing, keys before any section landing in the `""` section, full-line
and trailing comments being stripped, a comment marker mid-value with no
preceding whitespace correctly surviving (so a URL fragment doesn't get
truncated), quoted values being unquoted, blank lines, a later key
overwriting an earlier one, a repeated section header merging into the
same dict, the empty-input case, a malformed line raising with the
correct line number, `:` as an alternate separator, and `dump()`'s
ordering, empty-input, and round-trip behavior. All passing. Real smoke
test against a sample config with a full-line comment, a trailing
comment, a quoted value with spaces, and a URL containing `#` — the
trailing comment was correctly stripped while the URL's `#replica-1`
correctly survived untouched, exactly the distinction the parser is
supposed to make.

## 2026-08-13

Added `scripts/eventemitter.js` — a minimal pub/sub event emitter:
`on`/`once`/`off`/`emit`, a wildcard `"*"` listener that hears every event
(with the event name prefixed to its args), and error isolation — a
listener that throws doesn't stop its siblings in the same `emit()` call.
The error goes to `emitter.lastError` and is forwarded to `"error"`
listeners instead, with a recursion guard so an `"error"` listener itself
throwing doesn't loop forever. `tests/test_eventemitter.js` (13 tests,
Node's built-in `node:test`) covers basic dispatch, multiple listeners
firing in registration order, `once()` auto-removal, both forms of
`off()`, the wildcard behavior, both error-isolation paths, `emit()`'s
boolean return value, `listenerCount()`, method chaining, and the
non-function-listener TypeError. All passing. Real smoke test: a small
"login" event bus with a regular listener, a wildcard logger, and a
`once()` bonus handler — confirmed the bonus fires only on the first
`emit()`, everything else fires on both.

Added `scripts/dirsize.sh` — reports the largest immediate entries (files
and directories, directories sized recursively via `du -sb`) under a
path, sorted descending, human-readable by default, with `-n` to limit
how many print, `--threshold SIZE` to flag entries at or above a cutoff,
and `--bytes` for raw counts. `tests/test_dirsize.sh` (19 tests) covers
sort order across genuinely far-apart sizes (3M/500K/100K/20B, so no
rounding could put two entries in striking distance of each other),
correct human-readable formatting, `--bytes` exact counts, `-n` limiting
output while the summary still counts every entry, `--threshold` flagging
correctly, an empty directory, a missing path, and a non-numeric `-n`.
All passing. Real smoke test against this repo itself
(`dirsize.sh . -n 5 --threshold 50K`) — `.git`, `tests`, and `scripts`
correctly flagged over the 50K threshold, `docs` and `devlog.md` correctly
left unmarked.

## 2026-08-12

Starting today, changes land via a feature branch + PR instead of a direct
push to `main` — same daily commit structure as before, just opened as a PR
first. First branch: `daily/2026-08-12`.

Added `scripts/envdiff.sh` — compares two `.env`-style files and reports
added/removed/changed keys, with values **masked by default** (`***`) since
this is explicitly a secrets-file comparison tool; `--show-values` opts into
real values. Same "safe default, explicit opt-in for the unsafe path"
reasoning as `template.js`'s HTML-escaping. `tests/test_envdiff.sh` (10
tests) covers added/removed/changed detection, unchanged keys correctly
omitted from the diff, the raw secret value never appearing anywhere in
default output, `--show-values` actually revealing values, identical files,
and a missing file being a clean error. All passing. Real smoke test against
two actual env files with a changed DB host, a rotated API key, and one
added flag - masked by default, values visible with `--show-values`.

Added `scripts/graph.py` — adjacency-list directed graph with BFS shortest
path (unweighted, fewest edges) and topological sort (Kahn's algorithm,
raises on a cycle). `tests/test_graph.py` (12 tests) covers direct edges,
start==end, correctly picking the actual shortest path among multiple
candidates (not just "a" path), unreachable/unknown nodes, that edge
direction is respected (it's a directed graph, so b->a must not exist just
because a->b does), a simple chain and a real multi-constraint DAG for
topo-sort, an isolated node being included, cycle detection, and an empty
graph. All passing. Ran the CLI for real against a JSON "getting dressed"
dependency graph - topo-sort produced a valid order respecting every
constraint (socks-before-shoes, underwear-before-pants-before-shoes,
shirt-before-jacket), shortest-path found the 2-edge underwear->pants->shoes
route, and a genuinely unreachable node (a hat with no edges) correctly
reported "No path found." instead of erroring.

## 2026-08-11

Added `scripts/markov.py` — a Markov chain text generator: n-gram
transition table built from counting what token follows what in a corpus,
then weighted-random sampling to generate new text. Documented honestly in
`docs/markov.md` that this is frequency counting + sampling, not a neural
net or anything ML-model-shaped, since it'd be easy to oversell given the
"text generation" framing. `tests/test_markov.py` (11 tests) covers the
transition table for a known corpus (including that repeated transitions
are kept as repeats, not deduped - that's what makes sampling weighted),
order-3 keys, a corpus too short for the requested order, reproducibility
via a seeded RNG (same seed -> byte-identical output), different seeds
being able to diverge, every generated token coming from the corpus
vocabulary, stopping cleanly when a key has no recorded continuation, and
`max_tokens` capping length. All passing. Ran it for real against a
3-sentence corpus about a fox and a dog and confirmed `--seed 1` gave
identical output on two separate runs.

Added `scripts/base64.js` — base64 encode/decode implemented from the actual
bit-packing algorithm (3 bytes -> four 6-bit groups, `=` padding), not
`Buffer.toString("base64")`/`atob`. `Buffer` is only used for the unrelated
UTF-8 text<->bytes conversion step, noted explicitly in `docs/base64.md` so
the "from scratch" claim is precise about what's actually hand-written.
`tests/test_base64.js` checks all three padding cases, round-tripping raw
bytes including `0x00`/`0xff`, empty string, and `decode` tolerating stray
whitespace. Importantly also checks `encodeText()` output directly against
`Buffer.from(s, "utf8").toString("base64")` as an independent oracle, not
just round-trip tests against itself (round-trips can pass even with a
shared bug in both directions that cancels out). 8/8 passing. Real CLI
round-trip test on an actual string also confirmed correct.

## 2026-08-10

Added `scripts/portcheck.sh` — checks whether a TCP `host:port` is open
using bash's `/dev/tcp` builtin (no `nc` dependency, which turned out not to
be installed on this machine anyway), with `--wait`/`--interval` to retry
until a port comes up. `tests/test_portcheck.sh` runs a real
`python -m http.server` on a scratch port as the "open" fixture and an
adjacent unused port as "closed" - no mocked sockets. 7/7 passing. Also ran
it standalone outside the test suite and timed the `--wait 3 --interval 1`
retry case with `time`: real elapsed was ~9s, not the ~3-4s the interval
math suggests, because spawning `timeout` + a fresh `bash -c` subshell per
attempt has real process-spawn overhead on this machine. Logic's correct
either way (confirmed via the test's generous `>= 2s` bound), but wrote it
up in `docs/portcheck.md` since it's a genuine gotcha for anyone using this
in a tight retry loop, not something I'd have caught without actually timing
a real run.

Added `scripts/trie.py` — a Trie (prefix tree) with `insert`, `search`
(exact), `starts_with` (prefix check), and `autocomplete` (alphabetical,
optional limit). `tests/test_trie.py` covers exact search hit/miss, search
on an empty trie, `starts_with` on a real-but-unstored prefix, the case
where a word is also a prefix of longer words, alphabetical ordering,
`limit`, a nonexistent prefix, empty-prefix (returns everything), and
inserting a duplicate word being harmless. 10/10 passing. Ran the CLI
against a real word list (`apple`/`apply`/`apt`/`application`/`banana`/
`band`) — autocompleting `app` correctly returned exactly the three that
match and excluded `apt` (diverges at the third character). Wrote
`docs/trie.md` covering the `search()` vs `starts_with()` distinction,
which is the one subtlety worth calling out.

## 2026-08-07

Added `scripts/gitstats.sh` — commit counts per author in a git repo, via
`git log --format=%an | sort | uniq -c | sort -rn`, with `--since` and
`--top` filters. `tests/test_gitstats.sh` builds a real scratch git repo
with `--allow-empty` commits from two authors and asserts against actual
output (sort order, `--top` truncation, `--since` counting, rejecting a
non-repo directory). 7/7 passing — caught my own test-fixture miscount
along the way (wrote the test expecting 4 commits for Alice when the
fixture only actually made 3; the script was right, the assertion was
wrong). Also wrote `docs/gitstats.md`, a full README for it — starting
today, every project gets one of these instead of just a devlog blurb.

Added `scripts/template.js` — a small mustache-style templating engine:
`{{value}}` HTML-escapes by default, `{{{value}}}` opts into raw output,
dotted paths reach into nested objects, missing keys render as empty string
instead of `"undefined"`. `tests/test_template.js` covers escaping all five
HTML-significant characters, raw-vs-escaped in the same template, nested
paths, missing/null-partway paths, and non-string values. 9/9 passing. Real
smoke test: rendered a template with an attacker-controlled `bio` field
containing `<script>steal(document.cookie)</script>` next to an explicitly
trusted raw HTML field — the script tag came out as inert escaped text, the
trusted field rendered as real markup. Wrote `docs/template.md` covering the
escaping rationale and that exact example.

## 2026-08-06

Added `scripts/jsondiff.js` — deep-diffs two JSON values and reports
added/removed/changed paths (dotted for objects, indexed for arrays),
including type changes (e.g. a key going from object to array shows up as a
single `changed` entry rather than a confusing recursive mismatch).
`tests/test_jsondiff.js` covers no-diff, added/removed keys, changed
primitives, nested-object dotted paths, array index diffing with length
changes, type changes, and `deepEqual`. 8/8 passing. Smoke-tested against
two real JSON files with a mix of changed/added/nested-array differences —
output matched expectations.

Added `scripts/calc.py` — a real recursive-descent tokenizer/parser/evaluator
for arithmetic expressions (`+ - * / **`, parens, unary +/-), not just a
wrapper around `eval()`. Hit a genuine precedence bug while testing:
`-2 ** 2` evaluated to `4` instead of `-4` because the grammar had unary
minus wrapping `power()`, so it computed `(-2) ** 2` instead of
`-(2 ** 2)`. Standard math convention (and Python itself) has unary minus
bind *looser* than `**`. Fixed by restructuring the grammar so `factor`
(unary) sits above `power`, with `power`'s base going straight to `atom` -
and the exponent side of `**` still recurses through `factor` so `2 ** -2`
and right-associative chains like `2 ** 3 ** 2` keep working.
`tests/test_calc.py` covers precedence, right-associativity, unary
+/-, nested parens, float literals, division by zero, and several malformed-
input cases. 15/15 passing. Also noticed the CLI dumped a raw Python
traceback on a `ZeroDivisionError`/`ParseError` during smoke testing instead
of a clean message - wrapped `main()` in a try/except so it now prints
`Error: ...` to stderr and exits 1, matching the other scripts here.

## 2026-08-05

Added `scripts/retry.sh` — runs a command, retrying with exponential backoff
on failure up to `--max-attempts`, propagating the real exit code. Hit a real
bug writing the test for this: `if "$@"; then ...; fi` with no `else` clause
always returns exit status 0 on the false branch (that's correct POSIX
behavior for `if`, not a bug in bash) — so `status=$?` right after was always
reading 0 instead of the failing command's actual exit code. Fixed by
capturing `$?` immediately after running `"$@"` directly, before any `if`.
`tests/test_retry.sh` (assertion-based, no framework) covers immediate
success, eventual success after N failures, exhausting all attempts and
propagating the real exit code, and rejecting a non-numeric
`--max-attempts`. 9/9 passing after the fix. Also ran it for real against a
script that fails twice then succeeds, and watched the backoff delay
actually double between attempts (0.2s -> 0.4s).

Added `scripts/fuzzymatch.py` — Levenshtein edit distance (O(n*m) DP) plus a
`suggest()` "did you mean" helper that ranks candidates by normalized
similarity. `tests/test_fuzzymatch.py` covers the textbook
kitten/sitting=3 case, empty strings, symmetry, similarity bounds,
ranking, `limit`, and `min_similarity` filtering. 14/14 passing. Ran the CLI
against a real typo ("reciev" vs receive/receipt/recipe/recover) and the
ranking looked right.

## 2026-08-04

Added `scripts/lru_cache.py` — an actual LRU cache implementation (dict for
O(1) lookup + a doubly linked list with sentinel head/tail for O(1) recency
updates), not just a wrapper around `functools.lru_cache`.
`tests/test_lru_cache.py` covers eviction on overflow, `get()` refreshing
recency so a key survives eviction, `put()` on an existing key updating both
value and recency, `len()`, capacity-1 behavior, and invalid capacity. 9/9
passing. Ran the CLI demo for real and checked the recency order printed
after each `put()` by hand.

Added `scripts/debounce.js` — debounce and throttle utilities (throttle is
leading-edge, drops calls during cooldown rather than queuing them; debounce
has a `.cancel()`). `tests/test_debounce.js` uses Node's built-in mocked
timers (`node --test`, no sinon) to test debounce collapsing rapid calls into
one trailing call with the latest args, `cancel()` actually preventing the
call, and throttle's immediate-then-cooldown-then-allowed-again behavior.
6/6 passing. Also ran both against *real*, non-mocked timers in a scratch
script to make sure the mocked-timer tests weren't hiding something — same
behavior both ways.

## 2026-08-03

Added `scripts/ratelimiter.py` — a token-bucket rate limiter (`allow()` /
`wait_time()`), clock injectable so tests don't sleep in real time. Pure
stdlib. `tests/test_ratelimiter.py` covers capacity limits, refill over time,
never exceeding capacity after a long idle period, rejected calls not
consuming tokens, wait-time math, invalid constructor args, and calls with
cost > 1. 8/8 passing. Ran the CLI for real too, once with a fast refill rate
(everything allowed) and once with a slow one (to see it actually block and
report a sane retry time).

Added `scripts/csvparse.js` — an RFC 4180 CSV parser: quoted fields with
embedded commas, escaped `""` quotes, embedded newlines inside quoted fields,
and CRLF vs LF line endings. No dependencies. `tests/test_csvparse.js` (node's
built-in test runner) covers all of the above plus files with no trailing
newline and the `toObjects()` header-zip helper. 8/8 passing. Smoke-tested
against a real CSV with a quoted-comma field, escaped quotes, and a
multi-line quoted field — all parsed correctly.

## 2026-07-30

Added `scripts/prune_old_files.sh` — lists (or `--delete`s, with a confirmation
prompt unless `--yes`) files under a directory older than N days, using plain
`find -mtime` + coreutils, no dependencies. Added
`tests/test_prune_old_files.sh`, a small assertion-based runner (no bats/shunit2
dependency) covering dry-run listing, the no-matches case, actual deletion via
`--delete --yes`, and rejecting a non-numeric `--days`. 8/8 passing. Also ran it
for real against a scratch dir with an old and a new file, both in list and
delete mode.

Added `scripts/textsearch.py` — tiny TF-IDF document search over a directory of
`.txt`/`.md` files: term frequency weighted by inverse document frequency,
ranked by cosine similarity against a query. Pure Python, no numpy/sklearn.
`tests/test_textsearch.py` covers tokenizing, IDF weighting common vs. rare
terms correctly, cosine similarity edge cases (identical/disjoint/empty
vectors), ranking, top-n limiting, and the file-extension filter in doc
loading. 10/10 passing. Smoke-tested against three real short documents —
querying "sleeping cats" correctly ranked the cats document first.

## 2026-07-29

Added `scripts/mdtoc.js` — generates a GitHub-style table of contents for a
Markdown file: extracts ATX headings, skips anything inside fenced code blocks,
slugifies the way GitHub does (including de-duping repeated headings as
`-1`, `-2`, ...), and either prints the TOC or writes it in place between
`<!-- toc -->` / `<!-- tocstop -->` markers. No dependencies, plain Node.

Added `tests/test_mdtoc.js` using Node's built-in test runner (`node --test`,
no npm install needed) — heading extraction + slugifying, de-duplication,
code-fence skipping, min/max level filtering and nested indentation, and the
empty-range case. All 5 passing. Also ran it for real against this file in
both print mode and `--write` mode (on a scratch copy) before committing.

Added `scripts/dupefinder.py` — walks a directory, groups files by size, then by
sha256 hash, and reports duplicate groups (bytes reclaimable, which copy would be
kept). `--delete` removes all but the first copy in each group, with a confirmation
prompt unless `--yes` is passed. Pure stdlib, no dependencies.

Added `tests/test_dupefinder.py` (unittest, stdlib only) covering: no duplicates,
a duplicate pair across a subdirectory, same-size-but-different-content files not
being falsely flagged (the size-bucketing pre-filter has to actually hash before
deciding), a three-way duplicate group, and an empty directory. All passing.

Also ran it for real against a scratch directory with two identical files and one
unique file to confirm the CLI output looks right before committing.

## 2026-07-26

Added `scripts/summarize.py` — a small extractive text summarizer, pure Python, no
external dependencies. Scores sentences by word frequency and returns the top N.
Tested against a sample paragraph via both file input and stdin, works as expected.

## 2026-07-23

Set up this repo and the devlog workflow. Idea: instead of trying to backfill history or
automate meaningless commits, just write a short note here whenever I genuinely work on
something, then commit it that day. Real dates, real work, no scripting.
