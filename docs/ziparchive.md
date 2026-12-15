# ziparchive.js

A ZIP archive reader and writer built on my own `inflate.js` and `deflate.js`.
Stored and deflate entries, UTF-8 names, CRC-32 checks, and an extractor that
will not write outside its target directory. No dependencies.

## Why

gzip is one stream; ZIP is a directory of independent entries with the
directory at the *end* of the file. I wanted to see how a reader finds that
directory, and how much of ZIP's well-known danger (zip-slip, size lies) is
about what the reader trusts.

## API

```js
const { createZip, readZip, extractTo, safeName, ZipError } = require("./scripts/ziparchive.js");

const buf = createZip([{ name: "a.txt", data: Buffer.from("hi") }, { name: "d/", data: Buffer.alloc(0) }], { level: 6 });

const zip = readZip(buf);
zip.entries;        // [{ name, method, size, compressedSize, crc, mtime, ... }]
zip.get("a.txt");   // Buffer, CRC checked
extractTo(zip, "out");
```

- A name ending in `/` is a directory. Duplicate names and unsafe names
  (`..`, absolute paths, drive letters, backslashes, NUL) are rejected when
  writing and when extracting.
- Entries that do not shrink are stored; `level: 0` stores everything.
- `readZip(buf, { maxEntry })` refuses entries declaring more than `maxEntry`
  bytes (default 256 MiB). Each deflate entry is inflated with its declared size
  as the output cap.
- Every failure from malformed input is a `ZipError`.
- Not supported: ZIP64, encryption, other compression methods, multi-disk
  archives. They fail with a clear message.

## CLI usage

```
ziparchive.js list ARCHIVE
ziparchive.js extract ARCHIVE DIR
ziparchive.js create ARCHIVE PATH...
```

`create` and `extract` never overwrite an existing file.

## Real example

```
$ node scripts/ziparchive.js create out.zip proj
$ node scripts/ziparchive.js list out.zip
         0  stored   proj/
     54000  deflate  proj/a.txt
         0  stored   proj/sub/
         5  stored   proj/sub/b.txt
$ python -m zipfile -t out.zip
Done testing
```

The 54,000 byte repetitive file makes the archive 575 bytes in total.

## Exit codes

- `0` - done.
- `1` - the archive is bad or unsafe.
- `2` - usage error or a file-system problem (missing file, file exists).

## Design notes

- **Start at the end.** The end-of-central-directory record is found by scanning
  backwards (it may be followed by a comment of up to 64 KB), and only a
  candidate whose comment length reaches exactly the end of the file counts, so
  a signature inside a comment does not fool it.
- **The central directory is the truth.** Sizes, CRC and offsets come from it,
  and the local header is only used to find where the data starts. Offsets that
  point past the directory are rejected.
- **Two zip-slip guards.** `safeName` checks the string; `extractTo` also
  resolves the final path and requires it to be inside the root. Either alone
  stops the tests' attacks, so the tests turn both off together to show the
  suite notices.
- **Declared size is a cap, not a promise.** An entry that claims 10 bytes but
  inflates to more is an error, and so is one that inflates to fewer.

## Running the tests

```
node --test tests/test_ziparchive.js
```

11 tests. Python's `zipfile` is the reference both ways: it must list and
verify (`testzip`) archives written here at four levels, and this code must
read an archive Python wrote, including a directory, an empty file and a
non-ASCII name. Also: round trip, stored fallback, timestamps, unsafe names,
hostile archives with renamed entries, not overwriting files, 1,500 single-bit
corruptions that must only ever give `ZipError`, every 97th truncation, 3,000
random buffers, a lying size field, and the CLI.

Mutation checks: skipping the CRC check fails 1 test; turning off both
zip-slip guards fails 1 (each guard alone fails nothing, they overlap on
purpose). Replacing the inflate output cap with a large one fails nothing: the
size comparison afterwards still catches the mismatch, so the cap only limits
how much memory is used before the error, and no test measures that. Switching
`wx` to `w` was not run (the edit did not apply), so the no-overwrite test is
not backed by a mutation check.
