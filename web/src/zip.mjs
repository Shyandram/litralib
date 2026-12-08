// A small zip reader and writer for Writer templates (no dependencies). readZip lists file entries from the central
// directory and inflates on demand; it refuses what it cannot read safely (zip64, encryption, unknown methods, paths
// that leave the folder). projectPaths and guessMain mirror Overleaf's zip import, so the main document named here is
// the path the imported project will have.
import zlib from "node:zlib";

export class ZipError extends Error {
  constructor(message = "That file is not a zip archive LitraLib can read.") { super(message); this.code = "ZIP_UNREADABLE"; }
}
const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50, MAX_ENTRIES = 10_000;

const unsafe = (name) => !name || name.includes("\\") || name.startsWith("/") || /^[A-Za-z]:/.test(name) || name.split("/").some((part) => part === "..") || name.includes("\0");

export function readZip(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) throw new ZipError();
  let end = -1;
  for (let at = buffer.length - 22; at >= Math.max(0, buffer.length - 65_557); at--) if (buffer.readUInt32LE(at) === END) { end = at; break; }
  if (end < 0) throw new ZipError();
  const count = buffer.readUInt16LE(end + 10), size = buffer.readUInt32LE(end + 12), offset = buffer.readUInt32LE(end + 16);
  if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff || count > MAX_ENTRIES || offset + size > end) throw new ZipError();
  const entries = [];
  for (let at = offset, i = 0; i < count; i++) {
    if (at + 46 > end || buffer.readUInt32LE(at) !== CENTRAL) throw new ZipError();
    const flags = buffer.readUInt16LE(at + 8), method = buffer.readUInt16LE(at + 10), crc = buffer.readUInt32LE(at + 16);
    const packed = buffer.readUInt32LE(at + 20), length = buffer.readUInt32LE(at + 24);
    const nameLength = buffer.readUInt16LE(at + 28), extra = buffer.readUInt16LE(at + 30), comment = buffer.readUInt16LE(at + 32), local = buffer.readUInt32LE(at + 42);
    const name = buffer.toString("utf8", at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extra + comment;
    if ((flags & 1) || ![0, 8].includes(method) || packed === 0xffffffff || length === 0xffffffff || unsafe(name)) throw new ZipError();
    if (name.endsWith("/")) continue;
    if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== LOCAL) throw new ZipError();
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    if (start + packed > buffer.length) throw new ZipError();
    entries.push({
      name, size: length,
      data() {
        const raw = buffer.subarray(start, start + packed);
        let out;
        try { out = method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, length) }) : Buffer.from(raw); } catch { throw new ZipError(); }
        if (out.length !== length || zlib.crc32(out) !== crc) throw new ZipError();
        return out;
      },
    });
  }
  return entries;
}

export function writeZip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, "utf8"), body = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const packed = zlib.deflateRawSync(body), crc = zlib.crc32(body);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(body.length, 22); local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(CENTRAL, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(body.length, 24); central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(name.endsWith("/") ? 0x10 : 0, 38); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, packed); centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(END, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

// Overleaf's default fileIgnorePattern: these folders anywhere, dotfiles (but .latexmkrc), and build outputs.
const IGNORED_DIRS = new Set(["__macosx", ".git", ".texpadtmp", ".r", ".venv", "venv"]);
const IGNORED_EXT = /\.(dvi|aux|log|toc|out|pdfsync|synctex|synctex\(busy\)|fdb_latexmk|fls|nlo|ind|glo|gls|glg|bbl|blg|doc|docx|gz|swp)$/i;
export function ignoredPath(name) {
  const parts = name.split("/"), base = parts.at(-1);
  return parts.some((part) => IGNORED_DIRS.has(part.toLowerCase())) || (base.startsWith(".") && base.toLowerCase() !== ".latexmkrc") || IGNORED_EXT.test(base);
}

// The paths an imported project will have: ignored entries left out, and one shared top-level folder stripped.
export function projectPaths(names) {
  const kept = names.filter((name) => !ignoredPath(name));
  const tops = new Set(kept.map((name) => name.split("/")[0]));
  const strip = tops.size === 1 && kept.every((name) => name.includes("/")) ? [...tops][0] + "/" : "";
  return { strip, paths: kept.map((name) => name.slice(strip.length)) };
}

// Overleaf's root document choice: fewer path parts first, main.tex first in its folder, smaller first, then path;
// the first with a line starting with \documentclass.
export function guessMain(files) {
  const candidates = files.filter((file) => /\.(tex|rtex|rnw)$/i.test(file.path)).map((file) => ({ ...file, parts: file.path.split("/").length, name: file.path.split("/").at(-1) }));
  candidates.sort((a, b) => a.parts - b.parts || (a.name === "main.tex" ? -1 : 0) - (b.name === "main.tex" ? -1 : 0) || a.size - b.size || a.path.localeCompare(b.path));
  // text may be a function, so a caller with many large files reads them one at a time and stops at the first match.
  const found = candidates.find((file) => String((typeof file.text === "function" ? file.text() : file.text) ?? "").replace(/\r/g, "").slice(0, 30_000).split("\n").some((line) => /^\s*\\documentclass/.test(line)));
  return found ? found.path : "";
}
