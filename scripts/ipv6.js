#!/usr/bin/env node
"use strict";
/**
 * IPv6 addresses and prefixes as BigInt values.
 *
 *   parse(text)              -> Address (accepts ::, embedded IPv4, and a %zone suffix)
 *   Address#toString(style)  "canonical" (RFC 5952, the default), "full" (8 x 4 hex digits),
 *                            or "mixed" (canonical with a dotted-quad tail for ::ffff:a.b.c.d)
 *   Address#value / #bytes() the 128-bit number / 16 bytes
 *   Address#kind()           "unspecified", "loopback", "multicast", "link-local", "unique-local",
 *                            "ipv4-mapped", "documentation", or "global"
 *   Address#arpa()           the ip6.arpa reverse-DNS name
 *   parseNetwork("addr/len") -> Network with contains(), first, last, size, subnets(newLen), overlaps()
 *   fromBytes(buf), fromBigInt(n)
 *
 * Invalid input throws `Ipv6Error` with the position of the problem where it knows it.
 * No dependencies.
 */

class Ipv6Error extends Error {
  constructor(message) {
    super(message);
    this.name = "Ipv6Error";
  }
}

const MAX = (1n << 128n) - 1n;

function parseV4(text, base) {
  const parts = text.split(".");
  if (parts.length !== 4) throw new Ipv6Error(`bad IPv4 part "${text}" at position ${base}`);
  let n = 0;
  let offset = base;
  for (const p of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(p)) throw new Ipv6Error(`bad IPv4 octet "${p}" at position ${offset}`);
    const v = Number(p);
    if (v > 255) throw new Ipv6Error(`IPv4 octet ${v} is above 255 at position ${offset}`);
    n = n * 256 + v;
    offset += p.length + 1;
  }
  return n;
}

/** Parse the address part (no zone) into eight 16-bit groups. */
function parseGroups(text) {
  if (text === "") throw new Ipv6Error("empty address");
  if (!/^[0-9A-Fa-f:.]+$/.test(text)) {
    const bad = [...text].findIndex((c) => !/[0-9A-Fa-f:.]/.test(c));
    throw new Ipv6Error(`unexpected character ${JSON.stringify(text[bad])} at position ${bad}`);
  }
  const dbl = text.indexOf("::");
  if (dbl !== text.lastIndexOf("::") || text.includes(":::")) throw new Ipv6Error("more than one :: in the address");
  const parseSide = (side, start, allowV4) => {
    if (side === "") return [];
    const out = [];
    const pieces = side.split(":");
    let pos = start;
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      if (p.includes(".")) {
        if (!allowV4 || i !== pieces.length - 1) throw new Ipv6Error(`IPv4 part must come last, at position ${pos}`);
        const v4 = parseV4(p, pos);
        out.push(v4 >>> 16, v4 & 0xffff);
      } else {
        if (!/^[0-9A-Fa-f]{1,4}$/.test(p)) {
          throw new Ipv6Error(p === "" ? `empty group at position ${pos}` : `bad group "${p}" at position ${pos}`);
        }
        out.push(parseInt(p, 16));
      }
      pos += p.length + 1;
    }
    return out;
  };
  let groups;
  if (dbl < 0) {
    groups = parseSide(text, 0, true);
    if (groups.length !== 8) throw new Ipv6Error(`expected 8 groups, found ${groups.length}`);
  } else {
    const head = parseSide(text.slice(0, dbl), 0, false);
    const tail = parseSide(text.slice(dbl + 2), dbl + 2, true);
    const missing = 8 - head.length - tail.length;
    if (missing < 1) throw new Ipv6Error(":: must stand for at least one group of zeros");
    groups = [...head, ...new Array(missing).fill(0), ...tail];
  }
  return groups;
}

function groupsToBigInt(groups) {
  let v = 0n;
  for (const g of groups) v = (v << 16n) | BigInt(g);
  return v;
}

class Address {
  constructor(value, zone = null) {
    if (typeof value !== "bigint" || value < 0n || value > MAX) throw new Ipv6Error("value must be a BigInt in 0..2^128-1");
    this.value = value;
    this.zone = zone;
    Object.freeze(this);
  }

  groups() {
    const out = [];
    for (let i = 7; i >= 0; i--) out.push(Number((this.value >> BigInt(i * 16)) & 0xffffn));
    return out;
  }

  bytes() {
    return Buffer.from(this.groups().flatMap((g) => [g >> 8, g & 255]));
  }

  equals(other) {
    return other instanceof Address && other.value === this.value;
  }

  toString(style = "canonical") {
    const g = this.groups();
    let text;
    if (style === "full") {
      text = g.map((x) => x.toString(16).padStart(4, "0")).join(":");
    } else if (style === "canonical" || style === "mixed") {
      // RFC 5952: compress the longest run of two or more zero groups (the first if tied).
      let bestStart = -1;
      let bestLen = 0;
      for (let i = 0; i < 8; ) {
        if (g[i] !== 0) {
          i++;
          continue;
        }
        let j = i;
        while (j < 8 && g[j] === 0) j++;
        if (j - i > bestLen) {
          bestStart = i;
          bestLen = j - i;
        }
        i = j;
      }
      if (bestLen < 2) bestStart = -1;
      const hex = (list) => list.map((x) => x.toString(16)).join(":");
      const mixed = style === "mixed" && this.kind() === "ipv4-mapped";
      const body = mixed ? g.slice(0, 6) : g;
      const v4 = mixed ? `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}` : "";
      if (bestStart < 0) text = hex(body) + (mixed ? ":" + v4 : "");
      else if (mixed) text = "::ffff:" + v4;
      else text = hex(g.slice(0, bestStart)) + "::" + hex(g.slice(bestStart + bestLen));
    } else {
      throw new Ipv6Error(`unknown style ${JSON.stringify(style)}`);
    }
    return this.zone ? `${text}%${this.zone}` : text;
  }

  kind() {
    const v = this.value;
    if (v === 0n) return "unspecified";
    if (v === 1n) return "loopback";
    if (v >> 32n === 0xffffn) return "ipv4-mapped";
    const top16 = Number(v >> 112n);
    if (top16 >> 8 === 0xff) return "multicast";
    if (top16 >> 6 === 0x3fa) return "link-local"; // fe80::/10
    if (top16 >> 9 === 0x7e) return "unique-local"; // fc00::/7
    if (v >> 96n === 0x20010db8n) return "documentation";
    return "global";
  }

  arpa() {
    const nibbles = this.value.toString(16).padStart(32, "0").split("").reverse();
    return nibbles.join(".") + ".ip6.arpa";
  }
}

function parse(text) {
  if (typeof text !== "string") throw new TypeError("parse expects a string");
  const pct = text.indexOf("%");
  let zone = null;
  let addr = text;
  if (pct >= 0) {
    zone = text.slice(pct + 1);
    addr = text.slice(0, pct);
    if (zone === "" || !/^[^\s%/]+$/.test(zone)) throw new Ipv6Error("bad zone identifier");
  }
  return new Address(groupsToBigInt(parseGroups(addr)), zone);
}

function fromBigInt(n) {
  return new Address(n);
}

function fromBytes(buf) {
  if (!(buf instanceof Uint8Array) || buf.length !== 16) throw new Ipv6Error("need exactly 16 bytes");
  let v = 0n;
  for (const b of buf) v = (v << 8n) | BigInt(b);
  return new Address(v);
}

class Network {
  constructor(address, length) {
    if (!Number.isInteger(length) || length < 0 || length > 128) throw new Ipv6Error("prefix length must be 0..128");
    const hostBits = BigInt(128 - length);
    const mask = (MAX >> hostBits) << hostBits;
    this.length = length;
    this.address = new Address(address.value & mask);
    this.mask = mask;
    this.hostBits = hostBits;
    this.hadHostBits = (address.value & ~mask & MAX) !== 0n;
    Object.freeze(this);
  }

  get first() {
    return this.address;
  }

  get last() {
    return new Address(this.address.value | ((1n << this.hostBits) - 1n));
  }

  get size() {
    return 1n << this.hostBits;
  }

  contains(x) {
    if (x instanceof Network) return x.length >= this.length && (x.address.value & this.mask) === this.address.value;
    const a = typeof x === "string" ? parse(x) : x;
    return (a.value & this.mask) === this.address.value;
  }

  overlaps(other) {
    return this.contains(other.address) || other.contains(this.address);
  }

  /** Split into the subnets of the longer prefix `newLength` (at most 65,536 are returned). */
  subnets(newLength, limit = 65536) {
    if (!Number.isInteger(newLength) || newLength < this.length || newLength > 128) {
      throw new Ipv6Error(`new prefix length must be ${this.length}..128`);
    }
    const count = 1n << BigInt(newLength - this.length);
    if (count > BigInt(limit)) throw new Ipv6Error(`that would make ${count} subnets (limit ${limit})`);
    const step = 1n << BigInt(128 - newLength);
    const out = [];
    for (let i = 0n; i < count; i++) out.push(new Network(new Address(this.address.value + i * step), newLength));
    return out;
  }

  toString() {
    return `${this.address.toString()}/${this.length}`;
  }
}

function parseNetwork(text, { strict = false } = {}) {
  if (typeof text !== "string") throw new TypeError("parseNetwork expects a string");
  const slash = text.indexOf("/");
  if (slash < 0) throw new Ipv6Error("missing /length");
  const lenText = text.slice(slash + 1);
  if (!/^[0-9]{1,3}$/.test(lenText)) throw new Ipv6Error(`bad prefix length "${lenText}"`);
  const addr = parse(text.slice(0, slash));
  if (addr.zone) throw new Ipv6Error("a prefix cannot have a zone");
  const net = new Network(addr, Number(lenText));
  if (strict && net.hadHostBits) throw new Ipv6Error(`${text} has bits set after the prefix (did you mean ${net}?)`);
  return net;
}

function main(argv) {
  const args = [];
  let contains = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--contains") {
      contains = argv[++i];
      if (contains === undefined) {
        console.error("ipv6: --contains needs a prefix");
        return 2;
      }
    } else if (a === "-h" || a === "--help") {
      console.log("usage: ipv6.js ADDR_OR_PREFIX...\n       ipv6.js --contains PREFIX ADDR...\nShows canonical form, full form, kind and reverse name for an address, or\nthe range and size of a prefix. With --contains, exits 0 only if every ADDR is inside PREFIX.\nExit 0 ok, 1 not contained, 2 invalid input or usage.");
      return 0;
    } else if (a.startsWith("-")) {
      console.error(`ipv6: unknown option ${a}`);
      return 2;
    } else args.push(a);
  }
  if (args.length === 0) {
    console.error("ipv6: give at least one address");
    return 2;
  }
  try {
    if (contains !== null) {
      const net = parseNetwork(contains);
      let all = true;
      for (const a of args) {
        const inside = net.contains(parse(a));
        console.log(`${parse(a).toString()}\t${inside ? "inside" : "outside"} ${net}`);
        all = all && inside;
      }
      return all ? 0 : 1;
    }
    for (const a of args) {
      if (a.includes("/")) {
        const n = parseNetwork(a);
        console.log(`${n}\n  first: ${n.first}\n  last:  ${n.last}\n  size:  ${n.size}`);
      } else {
        const x = parse(a);
        console.log(`${x}\n  full: ${x.toString("full")}\n  kind: ${x.kind()}\n  arpa: ${x.arpa()}`);
      }
    }
    return 0;
  } catch (err) {
    if (!(err instanceof Ipv6Error)) throw err;
    console.error(`ipv6: ${err.message}`);
    return 2;
  }
}

module.exports = { parse, parseNetwork, fromBigInt, fromBytes, Address, Network, Ipv6Error };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
