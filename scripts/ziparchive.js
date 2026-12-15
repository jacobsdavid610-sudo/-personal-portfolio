#!/usr/bin/env node
// ZIP archive reader and writer (PKWARE APPNOTE 6.3.x subset: stored and deflate, no encryption, no ZIP64).
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { inflate, crc32 } = require("./inflate.js");
const { deflate } = require("./deflate.js");

class ZipError extends Error {
  constructor(message) {
    super(message);
    this.name = "ZipError";
  }
}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX_ENTRY = 256 * 1024 * 1024;

function toBuffer(x) {
  if (!(x instanceof Uint8Array)) throw new TypeError("input must be a Buffer or Uint8Array");
  return Buffer.from(x.buffer, x.byteOffset, x.byteLength);
}

function dosTime(date) {
  const y = Math.max(date.getFullYear(), 1980);
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((y - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return [time, day];
}

function fromDos(time, day) {
  return new Date(1980 + (day >> 9), ((day >> 5) & 15) - 1, day & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2);
}

// A name is unsafe if extracting it could land outside the target directory.
function safeName(name) {
  if (name.includes("\0") || name.includes("\\")) return false;
  if (name.startsWith("/") || /^[A-Za-z]:/.test(name)) return false;
  return !name.split("/").includes("..");
}

function createZip(entries, { level = 6, now = new Date() } = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  const seen = new Set();
  for (const entry of entries) {
    const name = entry.name;
    if (typeof name !== "string" || name === "") throw new TypeError("entry needs a name");
    if (!safeName(name)) throw new ZipError(`unsafe name: ${JSON.stringify(name)}`);
    if (seen.has(name)) throw new ZipError(`duplicate name: ${name}`);
    seen.add(name);
    const data = toBuffer(entry.data);
    const nameBytes = Buffer.from(name, "utf8");
    const crc = crc32(data) >>> 0;
    let method = 0;
    let body = data;
    if (level > 0 && data.length > 0) {
      const packed = deflate(data, { level });
      if (packed.length < data.length) {
        method = 8;
        body = packed;
      }
    }
    if (data.length >= 0xffffffff || offset >= 0xffffffff) throw new ZipError("ZIP64 is not supported");
    const [t, d] = dosTime(entry.mtime || now);
    const flags = 0x0800; // names are UTF-8

    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(t, 10);
    local.writeUInt16LE(d, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(CENTRAL, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(t, 12);
    central.writeUInt16LE(d, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(name.endsWith("/") ? 0x10 : 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + body.length;
  }
  if (seen.size > 0xffff) throw new ZipError("ZIP64 is not supported");
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(EOCD, 0);
  end.writeUInt16LE(seen.size, 8);
  end.writeUInt16LE(seen.size, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

function readZip(input, { maxEntry = MAX_ENTRY } = {}) {
  const buf = toBuffer(input);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === EOCD && i + 22 + buf.readUInt16LE(i + 20) === buf.length) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError("not a zip file (no end-of-central-directory record)");
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdStart = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdStart === 0xffffffff) throw new ZipError("ZIP64 is not supported");
  if (cdStart + cdSize > eocd) throw new ZipError("central directory is out of range");

  const entries = [];
  let p = cdStart;
  for (let n = 0; n < count; n++) {
    if (p + 46 > eocd || buf.readUInt32LE(p) !== CENTRAL) throw new ZipError("bad central directory entry");
    const flags = buf.readUInt16LE(p + 8);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    if (p + 46 + nameLen + extraLen + commentLen > eocd) throw new ZipError("central directory entry runs past its end");
    entries.push({
      name: buf.toString("utf8", p + 46, p + 46 + nameLen),
      flags,
      method: buf.readUInt16LE(p + 10),
      mtime: fromDos(buf.readUInt16LE(p + 12), buf.readUInt16LE(p + 14)),
      crc: buf.readUInt32LE(p + 16),
      compressedSize: buf.readUInt32LE(p + 20),
      size: buf.readUInt32LE(p + 24),
      offset: buf.readUInt32LE(p + 42),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }

  const names = new Set();
  for (const e of entries) {
    if (names.has(e.name)) throw new ZipError(`duplicate name: ${e.name}`);
    names.add(e.name);
  }

  const read = (e) => {
    if (e.flags & 1) throw new ZipError(`${e.name}: encrypted entries are not supported`);
    if (e.size > maxEntry) throw new ZipError(`${e.name}: larger than the ${maxEntry} byte limit`);
    const o = e.offset;
    if (o + 30 > cdStart || buf.readUInt32LE(o) !== LOCAL) throw new ZipError(`${e.name}: bad local header`);
    const start = o + 30 + buf.readUInt16LE(o + 26) + buf.readUInt16LE(o + 28);
    if (start + e.compressedSize > cdStart) throw new ZipError(`${e.name}: data runs past the central directory`);
    const raw = buf.subarray(start, start + e.compressedSize);
    let data;
    if (e.method === 0) {
      if (raw.length !== e.size) throw new ZipError(`${e.name}: stored size mismatch`);
      data = Buffer.from(raw);
    } else if (e.method === 8) {
      try {
        data = inflate(raw, { maxOutput: e.size });
      } catch (err) {
        throw new ZipError(`${e.name}: ${err.message}`);
      }
      if (data.length !== e.size) throw new ZipError(`${e.name}: size mismatch`);
    } else {
      throw new ZipError(`${e.name}: unsupported compression method ${e.method}`);
    }
    if ((crc32(data) >>> 0) !== e.crc) throw new ZipError(`${e.name}: CRC mismatch`);
    return data;
  };

  return { entries, read, get: (name) => entries.find((e) => e.name === name) && read(entries.find((e) => e.name === name)) };
}

function extractTo(zip, dir) {
  const root = path.resolve(dir);
  fs.mkdirSync(root, { recursive: true });
  for (const e of zip.entries) {
    if (!safeName(e.name)) throw new ZipError(`refusing unsafe name: ${JSON.stringify(e.name)}`);
    const target = path.resolve(root, e.name);
    if (target !== root && !target.startsWith(root + path.sep)) throw new ZipError(`refusing unsafe name: ${JSON.stringify(e.name)}`);
    if (e.name.endsWith("/")) {
      fs.mkdirSync(target, { recursive: true });
      continue;
    }
    const data = zip.read(e);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data, { flag: "wx" });
  }
}

function addPath(list, file, name) {
  const st = fs.statSync(file);
  if (st.isDirectory()) {
    list.push({ name: name.replace(/\/?$/, "/"), data: Buffer.alloc(0), mtime: st.mtime });
    for (const child of fs.readdirSync(file).sort()) addPath(list, path.join(file, child), `${name}/${child}`);
  } else {
    list.push({ name, data: fs.readFileSync(file), mtime: st.mtime });
  }
}

const USAGE = "usage: ziparchive.js list ARCHIVE | extract ARCHIVE DIR | create ARCHIVE PATH...";

function main(argv) {
  const [cmd, archive, ...rest] = argv;
  try {
    if (cmd === "list" && archive && rest.length === 0) {
      const zip = readZip(fs.readFileSync(archive));
      for (const e of zip.entries) console.log(`${String(e.size).padStart(10)}  ${e.method === 8 ? "deflate" : "stored "}  ${e.name}`);
      return 0;
    }
    if (cmd === "extract" && archive && rest.length === 1) {
      extractTo(readZip(fs.readFileSync(archive)), rest[0]);
      return 0;
    }
    if (cmd === "create" && archive && rest.length > 0) {
      const list = [];
      for (const p of rest) addPath(list, p, path.basename(path.resolve(p)));
      fs.writeFileSync(archive, createZip(list), { flag: "wx" });
      return 0;
    }
  } catch (e) {
    if (e instanceof ZipError || e.code) {
      console.error(`ziparchive: ${e.message}`);
      return e instanceof ZipError ? 1 : 2;
    }
    throw e;
  }
  console.error(USAGE);
  return 2;
}

module.exports = { createZip, readZip, extractTo, safeName, ZipError };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
