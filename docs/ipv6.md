# ipv6.js

Parsing, formatting and subnet arithmetic for IPv6 addresses, using `BigInt` for
the 128-bit value. Accepts `::`, embedded IPv4 and zone suffixes, writes RFC
5952 canonical form, and handles prefixes (`2001:db8::/32`): range, size,
containment and splitting. No dependencies.

## Why

IPv6 text is forgiving in ways that make a hand-written parser easy to get
subtly wrong: `::` can stand for anywhere from one to seven groups of zeros,
leading zeros are optional, a dotted IPv4 address can end the string, and there
are two sensible ways to print most addresses. JavaScript has two good
references to test against (`net.isIPv6` for validity and the URL parser for
normalisation), and the 128-bit arithmetic is a natural fit for `BigInt`.

## API

```js
const { parse, parseNetwork, fromBigInt, fromBytes, Ipv6Error } = require("./scripts/ipv6.js");

const a = parse("2001:0DB8:0:0:0:0:0:1");
a.toString();            // "2001:db8::1"                                 RFC 5952
a.toString("full");      // "2001:0db8:0000:0000:0000:0000:0000:0001"
parse("::ffff:1.2.3.4").toString("mixed");   // "::ffff:1.2.3.4"  (canonical is "::ffff:102:304")
a.value;                 // 42540766411282592856903984951653826561n
a.bytes();               // Buffer, 16 bytes
a.kind();                // "documentation"
a.arpa();                // "1.0.0.0. ... .8.b.d.0.1.0.0.2.ip6.arpa"
parse("fe80::1%eth0").zone;                  // "eth0"

const n = parseNetwork("2001:db8:abcd:1234::/48");
n.toString();            // "2001:db8:abcd::/48"   host bits are cleared
n.first, n.last, n.size; // 2001:db8:abcd::, 2001:db8:abcd:ffff:ffff:ffff:ffff:ffff, 2n ** 80n
n.contains("2001:db8:abcd:1::5");            // true (a string, Address or Network)
n.overlaps(parseNetwork("2001:db8::/32"));   // true
parseNetwork("2001:db8::/32").subnets(36);   // 16 networks
```

- Bad input throws `Ipv6Error` (a non-string throws `TypeError`). Messages say
  what was wrong and, where it is known, the position: `bad group "12345" at
  position 0`, `more than one :: in the address`, `IPv4 octet 256 is above 255`.
- `parseNetwork(text, { strict: true })` rejects a prefix with bits set after the
  length and suggests the clean form.
- `kind()` returns `unspecified`, `loopback`, `multicast`, `link-local`
  (`fe80::/10`), `unique-local` (`fc00::/7`), `ipv4-mapped`, `documentation`
  (`2001:db8::/32`) or `global`. "Global" here only means "none of the above".
- `subnets(newLength)` returns at most 65,536 networks (change it with the
  second argument); splitting `/32` into `/64`s would be four billion, so that
  throws rather than hanging.
- Addresses and networks are frozen. A zone is kept for printing but ignored by
  `equals` and `contains`, and a prefix cannot have one.

## CLI usage

```
ipv6.js ADDR_OR_PREFIX...
ipv6.js --contains PREFIX ADDR...
```

## Real example

```
$ node scripts/ipv6.js 2001:0DB8:0:0:0:0:0:1
2001:db8::1
  full: 2001:0db8:0000:0000:0000:0000:0000:0001
  kind: documentation
  arpa: 1.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.8.b.d.0.1.0.0.2.ip6.arpa

$ node scripts/ipv6.js 2001:db8::/126
2001:db8::/126
  first: 2001:db8::
  last:  2001:db8::3
  size:  4

$ node scripts/ipv6.js --contains 2001:db8::/32 2001:db8::1 2001:db9::1
2001:db8::1	inside 2001:db8::/32
2001:db9::1	outside 2001:db8::/32
$ echo $?
1

$ node scripts/ipv6.js 1.2.3.4::
ipv6: IPv4 part must come last, at position 0
```

## Exit codes

- `0` - success (with `--contains`: every address is inside the prefix).
- `1` - `--contains` and at least one address is outside.
- `2` - invalid input or usage error.

## Design notes

- **One number.** Everything is derived from a 128-bit `BigInt`. Masks, ranges
  and containment become shifts and comparisons, and "is it in the prefix" is
  `(addr & mask) === network`.
- **Parse by splitting on `::`.** With no `::` there must be exactly eight
  groups; with one, the two sides are parsed separately and the gap is filled
  with at least one zero group. A second `::` or a `:::` is an error.
- **IPv4 only at the very end.** The dotted part may close the whole address or
  the part after `::`, never the part before it, and never twice. Octets follow
  the strict rule: no leading zeros, at most 255. Allowing it at the end of the
  *head* side (`1.2.3.4::`) was a real bug here; see below.
- **RFC 5952 formatting.** Lower case, no leading zeros, compress the longest
  run of two or more zero groups, the first one on a tie, never a lone zero
  group. That matches what the URL parser does, which is how the tests check it.
  The dotted form for IPv4-mapped addresses is opt-in (`"mixed"`) because the
  canonical form is all hex.
- **Prefix arithmetic.** A network stores the masked address, so
  `2001:db8:abcd:1234::/48` is `2001:db8:abcd::/48`, and remembers whether it
  had to clear anything for `strict`. The last address is the first plus
  `2^(128 - len) - 1`.

## Running the tests

```
node --test tests/test_ipv6.js
```

17 tests. Validity is compared with `net.isIPv6` on 40,000 strings assembled from
group-like fragments (hex, `::`, dotted quads, zones, junk), which found the
head-side IPv4 bug. Canonical formatting is compared with the URL parser's
serialiser on 5,000 random addresses built to contain zero runs of every length
and position, and round-trips through parse, plus every spelling of each random
address (padded, upper case, `::` over any zero run, dotted tail). RFC 5952's
tie and single-zero rules are tested by hand. Containment is compared with a
comparison of binary strings on 4,000 random prefixes and points, subnets are
checked to be contiguous, disjoint and to cover the parent exactly, and the CLI
is covered for each mode and its errors. Making the zero-run search pick the
last of equal runs makes two tests fail.
