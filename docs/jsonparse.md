# jsonparse.js

A strict JSON parser that tells you exactly where the input went wrong: line,
column and offset, with a message that says what it expected. It can optionally
accept comments and trailing commas. No dependencies.

## Why

`JSON.parse` is fast and correct, but its error messages vary by engine and are
often just "Unexpected token } in JSON at position 41". For config files that
people edit by hand, a line and column and a plain description are worth a lot.
Writing the parser also forces you to read the grammar closely, and the built-in
parser is a perfect reference to test against.

## API

```js
const { parse, JsonParseError } = require("./scripts/jsonparse.js");

parse('{"a": [1, 2, {"b": null}]}');          // { a: [1, 2, { b: null }] }

try {
  parse('{\n  "a": 1,\n}');
} catch (e) {
  e instanceof JsonParseError;                  // true
  e.line, e.column, e.offset;                   // 3, 1, 12
  e.message;                                    // "trailing comma at line 3, column 1"
}

parse("// c\n[1, 2,]", { comments: true, trailingCommas: true });   // [1, 2]
```

Options:

- `comments` - allow `// line` and `/* block */` comments (JSONC).
- `trailingCommas` - allow a comma before `]` or `}`.
- `maxDepth` - nesting limit, default 512.
- `reviver` - same meaning as the second argument of `JSON.parse`.

Notes:

- Offsets are UTF-16 code units, the same units as `String.prototype.slice`.
  Lines are counted the way editors do: `\n`, `\r\n` and a lone `\r` each end one
  line.
- Duplicate keys keep the last value, as `JSON.parse` does. `"__proto__"` is
  stored as an ordinary own key and never touches the prototype.
- A leading byte-order mark is skipped.
- Anything that isn't valid JSON throws `JsonParseError`; a non-string input or
  a non-function `reviver` throws `TypeError`.

## CLI usage

```
jsonparse.js [--comments] [--trailing-commas] [--relaxed] [FILE]
```

Checks that `FILE` (or stdin) is valid JSON and prints it compactly.
`--relaxed` turns on both options.

## Real example

```
$ cat c.json
{"name": "x",
 "tags": [1, 2,],
}

$ node scripts/jsonparse.js c.json
jsonparse: trailing comma at line 2, column 16
$ echo $?
1

$ node scripts/jsonparse.js --trailing-commas c.json
{"name":"x","tags":[1,2]}

$ printf '[1, 2' | node scripts/jsonparse.js
jsonparse: expected , or ] but found end of input at line 1, column 6
```

A 20,000-object, 850 KB document parses in about 130 ms.

## Exit codes

- `0` - valid JSON.
- `1` - invalid JSON (the message says where).
- `2` - usage error or unreadable file.

## Design notes

- **Recursive descent, one function per production.** `parseValue` looks at the
  next character and hands off to `parseObject`, `parseArray`, `parseString` or
  `parseNumber`. The grammar is small enough that this is the clearest way.
- **Line and column are computed only on failure.** The parser tracks just an
  offset while it runs; `locate` walks the text once when an error is raised, so
  the happy path pays nothing for good messages.
- **Numbers are matched with one sticky regex**, then checked for what follows
  it. That is how `01`, `1.`, `1e` and `-` each get a specific message instead
  of a generic one, and why `0x10` or `1_000` are rejected.
- **A depth limit.** A recursive parser fed `[[[[...` a few hundred thousand
  deep would overflow the stack; `maxDepth` turns that into an ordinary
  `JsonParseError`.
- **Strings copy in chunks.** Runs of plain characters are sliced out in one
  piece; only escapes are handled one at a time.
- **Own properties via `defineProperty`.** Assigning `obj["__proto__"] = ...`
  would change the prototype; defining it keeps the key as data.

## Running the tests

```
node --test tests/test_jsonparse.js
```

19 tests: every scalar and escape, container nesting, duplicate and `__proto__`
keys, the BOM, error positions with `\n`, `\r\n` and lone `\r`, bad numbers,
literals, structure and strings, comments and trailing commas with and without
their options, the depth limit (including 200,000 levels), a 20,000-object
document, and the reviver compared with `JSON.parse`. Two tests compare with
the built-in parser directly: 3,000 random values serialised three ways must
parse to the same result, and 30,000 randomly mutated documents must be
accepted or rejected exactly as `JSON.parse` does (with the accepted ones equal)
while every rejection carries a sane position. The CLI is covered for output,
errors, flags and files.
