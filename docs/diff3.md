# diff3.js

A three-way line merge, like `git merge-file`. Give it a common ancestor and
two edited copies; it keeps every change that doesn't collide and puts the ones
that do between conflict markers. No dependencies.

## Why

Merging is the part of version control that feels like magic until you write
it. The rule is short: for each stretch of the file between lines that neither
side touched, if only one side changed it, take that side; if both made the same
change, take it once; otherwise it's a conflict. Writing it also made it clear
why "two edits on neighbouring lines" counts as a conflict.

## API

```js
const { mergeText, merge3 } = require("./scripts/diff3.js");

const { text, conflicts } = mergeText(base, ours, theirs);
// text      the merged file, with markers around each conflict
// conflicts how many conflicted regions there were

mergeText(base, ours, theirs, { oursLabel: "HEAD", theirsLabel: "topic" });

merge3(baseLines, oursLines, theirsLines);
// [ { ok: [...] }, { conflict: { ours, base, theirs } }, ... ]
```

- `mergeText` splits on `\n` and keeps each line's terminator, so CRLF files
  stay CRLF and a missing final newline stays missing.
- `merge3` works on arrays of lines (any strings compared with `===`) and
  returns the structure, which is handy if you want to resolve conflicts
  yourself.
- `lcsPairs(a, b)` and `splitLines(text)` are exported too.

## CLI usage

```
diff3.js [--ours-label L] [--theirs-label L] OURS BASE THEIRS
```

Same argument order as `git merge-file`: the merged result is written to
stdout and the files are never modified.

## Real example

```
$ cat base          $ cat ours         $ cat theirs
title               Title              title
intro               intro              intro
body                body               body
footer              footer             Footer v2

$ node scripts/diff3.js ours base theirs
Title
intro
body
Footer v2

$ node scripts/diff3.js --ours-label main --theirs-label topic x base y
title
intro
<<<<<<< main
BODY
=======
body (edited)
>>>>>>> topic
footer
```

## Exit codes

- `0` - clean merge.
- `1` - the merge had conflicts (the markers are in the output).
- `2` - usage error or an unreadable file.

`git merge-file` exits with the number of conflicts instead; this one is just
clean or not.

## Design notes

- **Anchors.** Find the longest common subsequence of base with ours and of base
  with theirs. A base line that appears in both is an *anchor*: both sides agree
  it is still there, in the same order. Everything between two anchors is
  merged on its own.
- **The rule per stretch.** Let B, O, T be the base, ours and theirs lines
  between two anchors. If O equals B, take T. If T equals B, or O equals T, take
  O. Otherwise it is a conflict. That's the entire merge.
- **Adjacent edits conflict.** If ours changes line 2 and theirs changes line 3,
  there is no untouched line between them, so they land in one stretch and
  neither equals base. Git does the same. One unchanged line between them is
  enough to merge cleanly.
- **LCS by dynamic programming.** The common head and tail are trimmed first
  (most edits leave both alone), and the table is a flat `Uint32Array`. It is
  O(n*m) in the changed middle, which is fine for source files.
- **Markers need a line of their own.** If a conflicting side's last line has
  no newline, one is added so `=======` and `>>>>>>>` don't end up glued to
  code.
- **Compared with git.** Git's default merge also coalesces conflicts that are
  only a few lines apart into one hunk. This one keeps them separate, so the
  results match exactly only when conflicts are well apart; the tests are built
  that way.

## Running the tests

```
node --test tests/test_diff3.js
```

24 tests: line splitting, the LCS against a brute-force length, each case of
the per-stretch rule (one-sided, identical, edit versus delete, same-place
inserts, adjacent edits), empty files, missing final newlines, CRLF, labels,
identity laws on 500 random documents, "never invents a line" on 500 random
pairs of edits, 300 merges built region by region with the exact expected text,
and 200 of those compared byte for byte (and by conflict count) with
`git merge-file` when `git` is installed. The CLI is covered for clean and
conflicted merges, labels and errors.
