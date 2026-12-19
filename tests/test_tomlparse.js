const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parse, canonical, toJSON, TomlError } = require("../scripts/tomlparse.js");

const CLI = path.join(__dirname, "..", "scripts", "tomlparse.js");

function rng(seed) {
  let s = seed;
  return (n) => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return (s >>> 8) % n;
  };
}

// Documents that are valid TOML 1.0 and use no dates or times.
const GOOD = [
  "",
  "# just a comment\n",
  'title = "TOML Example"\nenabled = true\nport = 8080\nratio = 3.14\n',
  "a = 1\nb = -2\nc = +3\nd = 1_000_000\ne = 0xDEAD_beef\nf = 0o755\ng = 0b1101\nh = 0\n",
  "f1 = 1.0\nf2 = -0.01\nf3 = 5e+22\nf4 = 1e-2\nf5 = 6.626e-34\nf6 = 224_617.445_991\nf7 = inf\nf8 = -inf\nf9 = nan\nf10 = +nan\nz = -0.0\n",
  'basic = "tab\\there \\"quoted\\" \\\\ \\u00e9 \\U0001F600 \\n"\nlit = \'C:\\Users\\nope\'\nempty = ""\nemptyl = \'\'\n',
  'ml = """\nfirst\nsecond \\\n   third   \\\n\n  fourth"""\nq = """a "quoted" b"""\nq2 = """ends with two quotes"" """\nq3 = """x"""""\n',
  "ml = '''\nraw \\n stays\n  indented'''\nq = '''it's'''\nq2 = '''x'''''\n",
  "arr = [1, 2, 3]\nnested = [[1, 2], [\"a\", 'b']]\nmixed = [1, \"two\", 3.0, true]\ntrailing = [\n  1, # one\n  2,\n]\nempty = []\n",
  '[table]\nkey = "value"\n[table.sub]\nx = 1\n[ spaced . header ]\ny = 2\n',
  '[[fruits]]\nname = "apple"\n[fruits.physical]\ncolor = "red"\n[[fruits.varieties]]\nname = "red delicious"\n[[fruits]]\nname = "banana"\n[[fruits.varieties]]\nname = "plantain"\n',
  'point = { x = 1, y = 2 }\nnested = { a.b.c = 1, d = { e = [1, { f = 2 }] } }\nempty = {}\n',
  'a.b.c = 1\na.b.d = 2\na.e = "x"\n"quoted key" = 1\n\'literal key\' = 2\n"a.b" = 3\nbare-key_1 = 4\n"" = 5\n',
  '[a]\nb.c = 1\n[x.y.z.w]\nq = 1\n[x]\nr = 2\n',
  "[a.b.c]\nd = 1\n[a]\ne = 2\n",
  "k = 9223372036854775807\nj = -9223372036854775808\n",
  "unicode = \"héllo wörld ✓ 😀\"\n'ключ' = 1\n",
  "[[a.b]]\nx = 1\n[[a.b]]\nx = 2\n[a.c]\ny = [ ]\n",
  "a = [ { x = 1 }, { x = 2 } ]\n",
  "t = true\nf = false\n   indented = 1   # trailing comment\n",
];

const SPECIAL = ['"', "'", "[", "]", "{", "}", "=", ".", ",", "#", "\\", "\n", " ", "\t", "0", "1", "_", "-", "+", "e", "x", "a", "\r", "\u0000", "é", "\u007f"];

function mutate(rand, doc) {
  let s = doc;
  const steps = 1 + rand(3);
  for (let n = 0; n < steps; n++) {
    const at = s.length ? rand(s.length + 1) : 0;
    switch (rand(6)) {
      case 0: s = s.slice(0, at) + s.slice(at + 1); break;
      case 1: s = s.slice(0, at) + SPECIAL[rand(SPECIAL.length)] + s.slice(at); break;
      case 2: s = s.slice(0, at) + SPECIAL[rand(SPECIAL.length)] + s.slice(at + 1); break;
      case 3: s = s.slice(0, at); break;
      case 4: {
        const lines = s.split("\n");
        const k = rand(lines.length);
        lines.splice(rand(lines.length), 0, lines[k]);
        s = lines.join("\n");
        break;
      }
      default: {
        const other = GOOD[rand(GOOD.length)];
        s = s.slice(0, at) + other.slice(0, rand(other.length + 1));
      }
    }
  }
  return s;
}

const REFERENCE = `
import sys, json, struct, tomllib, datetime
def canon(v):
    if isinstance(v, (datetime.date, datetime.time, datetime.datetime)):
        raise ValueError("date")
    if isinstance(v, bool): return "b:" + ("true" if v else "false")
    if isinstance(v, str): return "s:" + v.encode("utf-8").hex()
    if isinstance(v, int):
        if not -2**63 <= v < 2**63: raise ValueError("date")  # tomllib has no 64-bit limit; the spec does
        return "i:%d" % v
    if isinstance(v, float):
        return "f:nan" if v != v else "f:" + struct.pack(">d", v).hex()
    if isinstance(v, list): return "[" + ",".join(canon(x) for x in v) + "]"
    items = sorted(v.items(), key=lambda kv: kv[0].encode("utf-8").hex() and kv[0])
    return "{" + ",".join(k.encode("utf-8").hex() + "=" + canon(x) for k, x in sorted(v.items())) + "}"
out = []
for text in json.load(open(sys.argv[1], encoding="utf-8")):
    try:
        out.append(["ok", canon(tomllib.loads(text))])
    except ValueError as e:
        out.append(["skip" if str(e) == "date" else "err", ""])
    except RecursionError:
        out.append(["skip", ""])
json.dump(out, open(sys.argv[2], "w", encoding="utf-8"))
`;

function reference(docs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "toml-"));
  try {
    fs.writeFileSync(path.join(dir, "in.json"), JSON.stringify(docs));
    const r = spawnSync("python", ["-I", "-c", REFERENCE, path.join(dir, "in.json"), path.join(dir, "out.json")], { encoding: "utf8" });
    assert.strictEqual(r.status, 0, r.stderr);
    return JSON.parse(fs.readFileSync(path.join(dir, "out.json"), "utf8"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function mine(doc) {
  try {
    return ["ok", canonical(parse(doc))];
  } catch (e) {
    if (!(e instanceof TomlError)) throw e;
    return ["err", ""];
  }
}

function compare(docs) {
  const want = reference(docs);
  let accepted = 0;
  let rejected = 0;
  docs.forEach((doc, i) => {
    const [kind, value] = want[i];
    if (kind === "skip") return;
    const got = mine(doc);
    assert.deepStrictEqual(got, [kind, value], `${JSON.stringify(doc)}\n  reference: ${kind}`);
    if (kind === "ok") accepted++;
    else rejected++;
  });
  return { accepted, rejected };
}

test("valid documents give the same values as tomllib", () => {
  const { accepted, rejected } = compare(GOOD);
  assert.strictEqual(accepted, GOOD.length);
  assert.strictEqual(rejected, 0);
});

test("40,000 mutated documents are accepted or rejected exactly as tomllib does", () => {
  const rand = rng(5);
  const docs = [];
  for (let i = 0; i < 40000; i++) docs.push(mutate(rand, GOOD[rand(GOOD.length)]));
  const { accepted, rejected } = compare(docs);
  assert.ok(accepted > 3000 && rejected > 10000, `${accepted} accepted, ${rejected} rejected`);
});

test("structure rules: redefinition, sealed values, array tables", () => {
  const bad = [
    "a = 1\na = 2",
    "a = 1\n[a]",
    "[a]\n[a]",
    "[a]\nb = 1\n[a.b]",
    "a.b = 1\n[a]",
    "[a]\nb.c = 1\n[a.b]",
    "a = { b = 1 }\n[a.c]",
    "a = { b = 1 }\na.c = 2",
    "a = [1]\n[[a]]",
    "a = [{ b = 1 }]\n[[a]]",
    "[[a]]\n[a]",
    "[a]\n[[a]]",
    "a = { b = 1, b = 2 }",
    "a = { b = 1, }",
    "a = { b = 1,\n c = 2 }",
    "a = 1 b = 2",
    "a =",
    "= 1",
    "a = 01",
    "a = 01.5",
    "a = -00.5",
    "a = 0_1",
    "a = +01",
    "a = 1.5e",
    "a = 1._5",
    "a = 1__0",
    "a = 0x",
    "a = .5",
    "a = 5.",
    "a = 1e",
    "a = \"x\nb\"",
    'a = "\\x"',
    'a = "\\ud800"',
    "a = [1, 2",
  ];
  const want = reference(bad);
  bad.forEach((doc, i) => {
    assert.strictEqual(want[i][0], "err", `reference accepts ${JSON.stringify(doc)}`);
    assert.throws(() => parse(doc), TomlError, JSON.stringify(doc));
  });
  const good = ["a = 1e05\nb = 0.5e-0\nc = 0e0\nd = -0", "[a.b]\n[a]\nc = 1", "[[a]]\nx = 1\n[a.b]\ny = 2\n[[a]]\nx = 3", "a.b = 1\na.c = 2", "[a]\nb.c = 1\nb.d = 2"];
  compare(good);
  good.forEach((doc) => parse(doc));
});

test("integers must fit in 64 bits, as the specification says (tomllib is more lenient)", () => {
  assert.strictEqual(parse("a = 9223372036854775807").a, 9223372036854775807n);
  assert.strictEqual(parse("a = -9223372036854775808").a, -9223372036854775808n);
  for (const doc of ["a = 9223372036854775808", "a = -9223372036854775809", "a = 0xffffffffffffffffff"]) {
    assert.throws(() => parse(doc), /out of range/, doc);
  }
});

test("dates and times are reported as unsupported, not misparsed", () => {
  for (const doc of ["d = 1979-05-27", "t = 07:32:00", "d = 1979-05-27T07:32:00Z"]) {
    assert.throws(() => parse(doc), /not supported/, doc);
  }
});

test("odd keys and values survive", () => {
  const t = parse('"__proto__" = 1\n[constructor]\nx = 2\n');
  assert.strictEqual(Object.getPrototypeOf(t), null);
  assert.strictEqual(t["__proto__"], 1n);
  assert.strictEqual(t.constructor.x, 2n);
  assert.strictEqual(Object.getPrototypeOf({}).x, undefined);
  assert.ok(Object.is(parse("z = -0.0").z, -0));
  assert.strictEqual(parse("n = nan").n !== parse("n = nan").n, true);
  assert.strictEqual(parse("big = 9223372036854775807").big, 9223372036854775807n);
  assert.strictEqual(parse('k = \"\"\"a\\\r\n   b\"\"\"').k, "ab");
});

test("errors name a line and column", () => {
  assert.throws(() => parse("a = 1\nb = $"), (e) => e instanceof TomlError && e.line === 2 && e.column === 5);
  assert.throws(() => parse(5), TypeError);
});

test("deep nesting is handled", () => {
  const depth = 500;
  const doc = `a = ${"[".repeat(depth)}1${"]".repeat(depth)}`;
  let v = parse(doc).a;
  let n = 0;
  while (Array.isArray(v)) {
    v = v[0];
    n++;
  }
  assert.strictEqual(n, depth);
  assert.ok(parse(`[${"a.".repeat(300)}z]\nq = 1`).a);
});

test("CLI prints tagged JSON, exits 1 on a parse error and 2 on bad input", () => {
  const run = (input) => spawnSync(process.execPath, [CLI], { input });
  const ok = run('name = "x"\nn = 3\nf = 1.5\nok = true\n[t]\nl = [1, 2]\n');
  assert.strictEqual(ok.status, 0);
  assert.deepStrictEqual(JSON.parse(ok.stdout), {
    name: { type: "string", value: "x" },
    n: { type: "integer", value: "3" },
    f: { type: "float", value: "1.5" },
    ok: { type: "bool", value: "true" },
    t: { l: [{ type: "integer", value: "1" }, { type: "integer", value: "2" }] },
  });
  const bad = run("a = 1\na = 2\n");
  assert.strictEqual(bad.status, 1);
  assert.match(bad.stderr.toString(), /line 2/);
  assert.strictEqual(run(Buffer.from([0xff, 0xfe])).status, 2);
  assert.strictEqual(spawnSync(process.execPath, [CLI, "a", "b"]).status, 2);
  assert.strictEqual(spawnSync(process.execPath, [CLI, path.join(os.tmpdir(), "no-such-toml-file")]).status, 2);
});
