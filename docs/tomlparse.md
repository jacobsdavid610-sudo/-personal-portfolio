# tomlparse.js

A TOML 1.0 parser: tables, arrays of tables, dotted keys, inline tables, all
four string types, every integer base, floats. Dates and times are the one
thing left out. No dependencies.

## Why

TOML looks like INI until you read the rules about which tables you may open
twice, which you may not, and what an inline table seals shut. I wanted to get
those rules exactly right, and Python 3.11+ ships `tomllib`, which makes a good
judge: feed both the same thousands of slightly broken documents and see where
they disagree.

## API

```js
const { parse, toJSON, TomlError } = require("./scripts/tomlparse.js");

const doc = parse('name = "x"\n[server]\nport = 8080\n');
doc.server.port;        // 8080n   (integers are BigInt, floats are Number)
toJSON(doc);            // {"name": {"type": "string", "value": "x"}, ...}
```

- Tables have a `null` prototype, so a key like `__proto__` is just a key.
- Integers are `BigInt` and must fit in 64 bits (`out of range` otherwise).
  Floats are `Number`, with `-0`, `inf` and `nan` kept.
- `TomlError` carries `line` and `column`.
- Dates and times raise `TomlError` ("not supported"). Input that contains a lone
  UTF-16 surrogate is rejected. `parse` of a non-string is a `TypeError`.

## CLI usage

```
tomlparse.js [FILE]
```

Prints the document as JSON in the tagged form used by the `toml-test` suite
(`{"type": "integer", "value": "3"}`), so that integers and floats stay distinct.

## Real example

```
$ node scripts/tomlparse.js
a = 1
a = 2
tomlparse: cannot overwrite a value (line 2, column 6)
$ echo $?
1
```

An 887 KB file with 20,000 tables parses in about 145 ms here. `tomllib` took
about 340 ms for the same text, which is more a statement about that Python
build than about my code.

## Exit codes

- `0` - parsed.
- `1` - not valid TOML (or uses dates or times).
- `2` - usage error, unreadable file or not UTF-8.

## Design notes

- **Two flags per table path.** `EXPLICIT` marks a table made by a `[header]`;
  `FROZEN` marks inline tables and arrays, which can no longer be extended.
  Everything the spec says about redefinition follows from these two plus the
  rule that a key cannot overwrite a value.
- **Dotted keys are "pending".** `a.b.c = 1` makes `a` and `a.b` tables, but they
  only become `EXPLICIT` when the current section ends. So `a.b.c = 1` followed by
  `a.b.d = 2` is fine, while `[a]` `b.c = 1` `[a.b]` is an error.
- **Arrays of tables** reset the flags below them: a new `[[x]]` element may
  reopen `[x.y]`.
- **CRLF** is turned into LF up front; any other control character in a string
  or comment is an error.
- **Integers vs floats.** A float needs a fraction or an exponent; a leading zero
  is only allowed as the whole integer part, so `01.5` is rejected.

## Running the tests

```
node --test tests/test_tomlparse.js
```

9 tests, about 2 s. `tomllib` is the reference, run from a Python subprocess. 20
valid documents covering every feature must give identical values (compared
through a canonical form with float bit patterns and hex-encoded strings). Then
40,000 mutated documents (deleted, inserted and swapped characters, duplicated
lines, truncations, spliced pieces) must be accepted or rejected exactly as
`tomllib` does, and when accepted give the same value: roughly 3,000 or more
accepted and 10,000 or more rejected, as asserted. A list of structural
errors, number edge cases, `__proto__` keys, deep nesting, the line and column in
errors, and the CLI.

Two intentional differences from `tomllib`: it accepts integers beyond 64 bits
(the spec says to reject them), so those documents are skipped by the comparison
and tested separately; and it parses dates, which this parser reports as
unsupported, so documents that contain them are skipped too.

Mutation checks: 12 broken variants of the parser, among them dropping the
pending-flag step, skipping the `finalize` at a header, not freezing inline
tables, not resetting flags for `[[x]]`, accepting surrogate escapes, allowing
an over-long run of quotes, and not skipping the newline after `"""`. Every one
fails at least one test. A variant that allows leading zeros in floats first
survived, because my change was equivalent (regex alternation took the `0`
branch anyway); a stronger variant fails 3 tests.
