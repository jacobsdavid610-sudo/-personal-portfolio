# nfaregex.js

A small regular-expression engine that runs a Thompson NFA. Matching takes time
proportional to the text length times the pattern size, whatever the pattern:
there is no backtracking, so there is no catastrophic case like `(a*)*b`. No
dependencies.

## Why

JavaScript's own `RegExp` backtracks, and a pattern such as `(a+)+$` against a
long run of `a`s followed by `!` can take longer than anyone will wait. That is
a real denial-of-service bug when the pattern or the text comes from outside.
Simulating the automaton directly is the textbook fix, and it is short enough to
write and test against the built-in engine.

## Supported syntax

- Literals, `.` (anything except line terminators), escapes such as `\.` `\n`
  `\t` `\\`.
- Classes: `[abc]`, `[a-z0-9]`, `[^x]`, with `\d \w \s` inside, and `[]` / `[^]`
  for nothing / anything.
- `\d \D \w \W \s \S`, using exactly the sets JavaScript uses.
- Alternation `|`, groups `( )` and `(?: )`. Groups never capture.
- `*  +  ?  {m}  {m,}  {m,n}` (counts up to 1,000). A `{` that doesn't start a
  valid quantifier is a literal, as in JavaScript.
- `^` and `$` as start and end of the whole input (there is no multiline mode).
- Case-insensitive matching with `ignoreCase`.
- **Not supported** (rejected with a clear error): lazy quantifiers `*?`,
  lookahead and lookbehind, named groups, backreferences, `\b`, `\p{..}`,
  `\u`/`\x` escapes.

## API

```js
const { Regex, RegexError } = require("./scripts/nfaregex.js");

const re = new Regex("a(b|c)*d");
re.test("xabcbd");        // true   matches anywhere
re.fullMatch("abcbd");    // true   matches the whole string
re.find("xabcbd");        // { index: 1, length: 5 }   leftmost, longest

new Regex("hello", { ignoreCase: true }).test("HeLLo");   // true
```

- `find` returns the **leftmost, longest** match with `index` and `length` in
  UTF-16 code units (the same units as `String.prototype.slice`), or `null`.
  That differs from JavaScript, which returns the first alternative that works:
  `a|ab` on `"ab"` gives length 1 there and 2 here.
- Matching works on code points, so `.` matches a whole emoji.
- A bad pattern throws `RegexError` with the position in the message.

## CLI usage

```
nfaregex.js [-i] [-x] [-o] PATTERN [FILE]
```

Prints the lines of `FILE` (or stdin) that match. `-i` ignores case, `-x`
requires the whole line to match, `-o` prints only the matched part (the first,
leftmost-longest match on each line). Flags can be combined (`-io`).

## Real example

```
$ printf 'apple\nbanana\ncherry\nblueberry\n' | node scripts/nfaregex.js 'an+a|rr?y$'
banana
cherry
blueberry

$ printf 'build 3.14 and v10.2.1\n' | node scripts/nfaregex.js -o '[0-9]+(\.[0-9]+)+'
3.14

$ node scripts/nfaregex.js '(a' < /dev/null; echo "exit $?"
nfaregex: missing ) at position 2
exit 2
```

A pattern that sends backtracking engines into the weeds is unremarkable here:
`(a*)*b` against 20,000 `a`s answers `false` in about 20 ms.

## Exit codes

- `0` - at least one line matched.
- `1` - no line matched.
- `2` - a bad pattern, an unreadable file or a usage error.

## Design notes

- **Parse, then compile with continuations.** The parser builds a small tree.
  Compilation walks it with a "what comes next" state, so concatenation is just
  building from the back, alternation is a `split` into both branches, `*` is a
  `split` that loops back, and `{m,n}` is `m` copies followed by `n-m` nested
  optional copies. A cap of 20,000 states stops `((a{1000}){1000}){1000}`.
- **Simulating the NFA.** Keep the set of states the machine could be in. For
  each character, step every state that accepts it, then follow the free
  (epsilon) moves. The set can't grow beyond the number of states, which is
  where the guaranteed time bound comes from.
- **Anchors are checked while following free moves.** `^` only passes at
  position 0 and `$` only at the end, so the closure is computed per position
  and `^` in the middle of a pattern can never match.
- **Search runs one thread per position.** For `test` a fresh start state is
  added at every position and the first accept wins. For `find` each start
  position is tried in order and the longest accept is kept, so it is
  O(n^2 * m) in the worst case; fine for lines, and `test` stays linear.
- **Case folding happens before negation.** Under `ignoreCase`, `[^a]` must
  reject `A`, so a code point is folded and checked against the positive class
  first and negated afterwards. Non-ASCII characters are never folded to ASCII
  (the Kelvin sign doesn't match `k`), as in JavaScript.
- **Matching the built-in's classes.** `\s` is the exact set JavaScript uses,
  checked for every character in the Basic Multilingual Plane.

## Running the tests

```
node --test tests/test_nfaregex.js
```

21 tests: each construct with its edge cases, `{` as a literal, empty branches,
Unicode and ignore-case behaviour, the classic exponential patterns, a
200,000-character text, 28 kinds of bad pattern, and the memory cap. Three tests
compare with `RegExp` directly: `\d \w \s \D \W \S .` against every BMP
character, at least 15,000 random pattern and text comparisons (with and without
ignore-case) for `test`, whole-string matching and match position, and a check
that the longest match is never shorter than the built-in's. The CLI is covered
for flags, CRLF input and errors.
