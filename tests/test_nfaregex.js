const test = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { Regex, RegexError } = require("../scripts/nfaregex.js");

const CLI = path.join(__dirname, "..", "scripts", "nfaregex.js");

function run(args, input = "") {
  const r = spawnSync(process.execPath, [CLI, ...args], { input });
  return { code: r.status, out: r.stdout.toString().replace(/\r\n/g, "\n"), err: r.stderr.toString() };
}

const re = (p, flags) => new Regex(p, { ignoreCase: flags === "i" });
const T = (p, s, flags) => re(p, flags).test(s);
const F = (p, s, flags) => re(p, flags).fullMatch(s);

function rng(seed) {
  let s = seed;
  return (n) => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return (s >>> 8) % n;
  };
}

// --- basics ---

test("literals, dot and concatenation", () => {
  assert.ok(T("abc", "xxabcxx"));
  assert.ok(!T("abc", "xxabxcxx"));
  assert.ok(F("a.c", "abc"));
  assert.ok(!F("a.c", "a\nc"));
  assert.ok(!F("a.c", "ac"));
  assert.ok(F("", ""));
  assert.ok(T("", "anything"));
});

test("alternation and groups", () => {
  assert.ok(F("cat|dog", "dog"));
  assert.ok(!F("cat|dog", "catdog"));
  assert.ok(F("(cat|dog)s?", "cats"));
  assert.ok(F("a(b|c)d", "acd"));
  assert.ok(F("(?:ab)+", "ababab"));
  assert.ok(F("a|", "")); // an empty branch is allowed
  assert.ok(F("(|a)b", "b"));
  assert.ok(F("()", ""));
});

test("quantifiers", () => {
  const cases = [
    ["a*", "", true], ["a*", "aaaa", true], ["a*", "b", false],
    ["a+", "", false], ["a+", "aaa", true],
    ["a?", "", true], ["a?", "a", true], ["a?", "aa", false],
    ["a{3}", "aaa", true], ["a{3}", "aa", false], ["a{3}", "aaaa", false],
    ["a{2,}", "a", false], ["a{2,}", "aaaaaa", true],
    ["a{2,4}", "aa", true], ["a{2,4}", "aaaa", true], ["a{2,4}", "aaaaa", false],
    ["a{0}", "", true], ["a{0}", "a", false],
    ["(ab){2}", "abab", true], ["(ab){2}", "ab", false],
    ["(a|b){2,3}c", "abc", true], ["(a|b){2,3}c", "c", false],
  ];
  for (const [p, s, want] of cases) assert.strictEqual(F(p, s), want, `${p} on ${JSON.stringify(s)}`);
});

test("a { that is not a quantifier is a literal, like JavaScript", () => {
  assert.ok(F("a{", "a{"));
  assert.ok(F("a{x}", "a{x}"));
  assert.ok(F("a{,3}", "a{,3}"));
  assert.ok(F("{", "{"));
  assert.ok(F("}", "}"));
});

test("character classes", () => {
  assert.ok(F("[abc]+", "cabbac"));
  assert.ok(!F("[abc]+", "cabd"));
  assert.ok(F("[a-c0-2]+", "a1b2c0"));
  assert.ok(F("[^abc]+", "xyz"));
  assert.ok(!F("[^abc]", "b"));
  assert.ok(F("[^]", "\n")); // matches anything, including newline
  assert.ok(!T("[]", "anything")); // matches nothing
  assert.ok(F("[a-]", "-"));
  assert.ok(F("[-a]", "-"));
  assert.ok(F("[\\]]", "]"));
  assert.ok(F("[\\^a]", "^"));
  assert.ok(F("[\\d_]+", "12_3"));
  assert.ok(F("[\\D]", "x"));
  assert.ok(!F("[\\D]", "5"));
  assert.ok(F("[.]", "."));
  assert.ok(!F("[.]", "x"));
  assert.ok(F("[a\\-z]", "-"));
  assert.ok(!F("[a\\-z]", "m"));
});

test("escapes", () => {
  assert.ok(F("\\d+", "0123"));
  assert.ok(F("\\w+", "az_AZ09"));
  assert.ok(F("\\s+", " \t\n"));
  assert.ok(F("\\D\\W\\S", "a-b"));
  assert.ok(F("a\\.b", "a.b"));
  assert.ok(!F("a\\.b", "axb"));
  assert.ok(F("\\n\\t", "\n\t"));
  assert.ok(F("\\\\", "\\"));
  assert.ok(F("\\(\\)\\[\\]\\{\\}\\*\\+\\?\\|\\^\\$", "()[]{}*+?|^$"));
});

test("anchors", () => {
  assert.ok(T("^abc", "abcdef"));
  assert.ok(!T("^abc", "xabc"));
  assert.ok(T("abc$", "xabc"));
  assert.ok(!T("abc$", "abcx"));
  assert.ok(F("^$", ""));
  assert.ok(!T("^$", "a"));
  assert.ok(T("(^a|b$)", "xxb"));
  assert.ok(!T("a^b", "a^b")); // ^ in the middle can never match
  assert.ok(T("a$|b", "ab"));
  assert.ok(T("^", "") && T("$", "") && T("^$", ""));
  assert.ok(T("x*$", "abc")); // empty match at the end
});

test("find returns the leftmost, longest match in UTF-16 units", () => {
  const f = (p, s) => re(p).find(s);
  assert.deepStrictEqual(f("a+", "baaac"), { index: 1, length: 3 });
  assert.deepStrictEqual(f("a|ab|abc", "xabcd"), { index: 1, length: 3 }); // longest, not first
  assert.deepStrictEqual(f("x*", "abc"), { index: 0, length: 0 });
  assert.deepStrictEqual(f("c$", "abc"), { index: 2, length: 1 });
  assert.strictEqual(f("z", "abc"), null);
  assert.deepStrictEqual(f("b", "\u{1F600}b"), { index: 2, length: 1 }); // the emoji is 2 units
  assert.deepStrictEqual(f("\u{1F600}+", "a\u{1F600}\u{1F600}"), { index: 1, length: 4 });
});

test("Unicode: . matches a whole code point", () => {
  assert.ok(F("^.$", "\u{1F600}"));
  assert.ok(F("^..$", "aé"));
  assert.ok(F("[à-ÿ]+", "éè"));
  assert.ok(F("中+", "中中"));
});

test("ignore case", () => {
  assert.ok(F("hello", "HeLLo", "i"));
  assert.ok(!F("hello", "HeLLo"));
  assert.ok(F("[a-c]+", "AbC", "i"));
  assert.ok(F("[^a-c]", "D", "i"));
  assert.ok(!F("[^a-c]", "B", "i"));
  assert.ok(F("é", "É", "i"));
  // Like JavaScript, the Kelvin sign and long s do not fold to ASCII.
  assert.ok(!F("k", "K", "i"));
  assert.ok(!F("S", "ſ", "i"));
});

// --- the point of the NFA: no catastrophic backtracking ---

test("patterns that make backtracking engines explode finish quickly", () => {
  const cases = [
    ["(a*)*b", "a".repeat(5000)],
    ["(a+)+$", "a".repeat(5000) + "!"],
    ["(a|aa)+$", "a".repeat(5000) + "!"],
    ["(x+x+)+y", "x".repeat(5000)],
    ["(a?){30}a{30}", "a".repeat(30)],
  ];
  for (const [p, s] of cases) {
    const start = process.hrtime.bigint();
    const r = re(p);
    const got = r.test(s);
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    assert.ok(ms < 3000, `${p} took ${ms}ms`);
    // Only the last pattern can match; the others need an "a" run that ends the text, and it ends in "!".
    assert.strictEqual(got, p === "(a?){30}a{30}", p);
  }
});

test("a long text is scanned in one pass", () => {
  const text = "ab".repeat(50000) + "needle";
  assert.ok(T("needle$", text));
  assert.ok(F("(ab)*needle", text));
});

// --- errors ---

test("bad patterns raise RegexError with a position", () => {
  const bad = [
    "(", ")", "a)", "(a", "*a", "+", "?", "a**", "a+*", "a{2}{3}", "a{3,2}", "[abc", "[z-a]", "\\", "a|*",
    "(?=a)", "(?<n>a)", "\\b", "\\1", "\\p{L}", "a+?", "a*?", "a{1,2}?", "^*", "$+", "a{1001}",
  ];
  for (const p of bad) assert.throws(() => new Regex(p), RegexError, JSON.stringify(p));
  assert.throws(() => new Regex("(a"), /position/);
});

test("absurdly large patterns are refused rather than eating memory", () => {
  assert.throws(() => new Regex("((a{1000}){1000}){1000}"), RegexError);
  assert.throws(() => new Regex("(((a{100}){100}){100})"), RegexError);
});

// --- agreement with the built-in engine ---

test("\\d, \\w and \\s agree with JavaScript for every BMP character", () => {
  for (const [esc, native] of [["\\d", /\d/], ["\\w", /\w/], ["\\s", /\s/], ["\\D", /\D/], ["\\W", /\W/], ["\\S", /\S/], [".", /./]]) {
    const mine = re(esc);
    for (let cp = 0; cp <= 0xffff; cp++) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue; // lone surrogates
      const ch = String.fromCharCode(cp);
      if (mine.fullMatch(ch) !== native.test(ch)) assert.fail(`${esc} disagrees at U+${cp.toString(16)}`);
    }
  }
});

// Random patterns from the supported grammar over a tiny alphabet.
function genPattern(r, depth = 0) {
  const atoms = ["a", "b", "c", ".", "[ab]", "[^a]", "[a-c]", "\\w", "\\d", "x", "A", "\\."];
  const piece = () => {
    let node;
    const k = r(depth > 2 ? 3 : 6);
    if (k < 3) node = atoms[r(atoms.length)];
    else if (k === 3) node = `(${genPattern(r, depth + 1)})`;
    else if (k === 4) node = `(?:${genPattern(r, depth + 1)})`;
    else node = atoms[r(atoms.length)];
    const q = r(9);
    if (q === 0) node += "*";
    else if (q === 1) node += "+";
    else if (q === 2) node += "?";
    else if (q === 3) node += `{${r(3)}}`;
    else if (q === 4) node += `{${r(3)},${r(3) + 2}}`;
    else if (q === 5) node += `{${r(3)},}`;
    return node;
  };
  const branch = () => {
    let s = "";
    for (let k = r(4); k > 0; k--) s += piece();
    return s;
  };
  let p = branch();
  while (r(5) === 0) p += "|" + branch();
  if (depth === 0) {
    if (r(6) === 0) p = "^" + p;
    if (r(6) === 0) p = `(?:${p})$`;
  }
  return p;
}

function genText(r) {
  const alphabet = ["a", "b", "c", "x", "A", ".", "1", " ", "\n"];
  let s = "";
  for (let k = r(9); k > 0; k--) s += alphabet[r(alphabet.length)];
  return s;
}

test("agrees with RegExp on 15,000+ random pattern/text comparisons: test, full match and match position", () => {
  const r = rng(42);
  let compared = 0;
  for (let k = 0; k < 2500; k++) {
    const p = genPattern(r);
    let native;
    let nativeFull;
    try {
      native = new RegExp(p);
      nativeFull = new RegExp(`^(?:${p})$`);
    } catch {
      continue; // not valid for JS (e.g. a quantified anchor); skip
    }
    for (const flags of ["", "i"]) {
      const n = flags ? new RegExp(p, "i") : native;
      const nf = flags ? new RegExp(`^(?:${p})$`, "i") : nativeFull;
      let mine;
      try {
        mine = re(p, flags);
      } catch (err) {
        assert.fail(`mine rejected ${p}: ${err.message}`);
      }
      for (let t = 0; t < 4; t++) {
        const text = genText(r);
        assert.strictEqual(mine.test(text), n.test(text), `test ${p} on ${JSON.stringify(text)} ${flags}`);
        assert.strictEqual(mine.fullMatch(text), nf.test(text), `full ${p} on ${JSON.stringify(text)} ${flags}`);
        const m = n.exec(text);
        const found = mine.find(text);
        assert.strictEqual(found ? found.index : -1, m ? m.index : -1, `index ${p} on ${JSON.stringify(text)} ${flags}`);
        compared++;
      }
    }
  }
  assert.ok(compared > 15000, `only ${compared} comparisons`);
});

test("the longest match is at least as long as the built-in's first-found match", () => {
  const r = rng(7);
  for (let k = 0; k < 1500; k++) {
    const p = genPattern(r);
    let native;
    try {
      native = new RegExp(p);
    } catch {
      continue;
    }
    const mine = re(p);
    const text = genText(r) + genText(r);
    const m = native.exec(text);
    const found = mine.find(text);
    if (m) assert.ok(found.length >= m[0].length, `${p} on ${JSON.stringify(text)}`);
  }
});

// --- CLI ---

test("CLI prints matching lines", () => {
  const input = "apple\nbanana\ncherry\nblueberry\n";
  assert.deepStrictEqual(run(["an+a", "-"], input), { code: 0, out: "banana\n", err: "" });
  assert.deepStrictEqual(run(["rr?y$"], input).out, "cherry\nblueberry\n");
  assert.deepStrictEqual(run(["-x", "[a-z]+rry"], input).out, "cherry\nblueberry\n");
});

test("CLI flags -i, -x, -o and exit codes", () => {
  const input = "Alpha\nbeta\nGAMMA\n";
  assert.strictEqual(run(["-i", "^a"], input).out, "Alpha\n");
  assert.strictEqual(run(["^a"], input).code, 1);
  assert.strictEqual(run(["-x", "beta"], input).out, "beta\n");
  assert.strictEqual(run(["-x", "bet"], input).code, 1);
  assert.strictEqual(run(["-o", "[a-z]+"], input).out, "lpha\nbeta\n");
  assert.strictEqual(run(["-io", "[a-z]+"], input).out, "Alpha\nbeta\nGAMMA\n");
});

test("CLI handles CRLF input and a missing final newline", () => {
  assert.strictEqual(run(["^b.*$"], "a\r\nb\r\nc").out, "b\n");
  assert.strictEqual(run(["c$"], "a\r\nb\r\nc").out, "c\n");
});

test("CLI errors exit 2", () => {
  let r = run(["(a"]);
  assert.strictEqual(r.code, 2);
  assert.match(r.err, /^nfaregex: missing \) at position/);
  assert.strictEqual(run([]).code, 2);
  assert.strictEqual(run(["a", "b", "c"]).code, 2);
  r = run(["a", "no-such-file"]);
  assert.strictEqual(r.code, 2);
});
