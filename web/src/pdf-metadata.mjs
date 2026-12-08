import { githubUrlsFrom } from "./github-links.mjs";

function clean(value, maximum = 20_000) {
  return String(value ?? "").replace(/\0/g, "").replace(/\s+/g, " ").trim().slice(0, maximum);
}

function decodeUtf16Be(buffer) {
  if (buffer.length < 2) return "";
  const start = buffer[0] === 0xfe && buffer[1] === 0xff ? 2 : 0;
  const evenLength = buffer.length - ((buffer.length - start) % 2);
  const swapped = Buffer.alloc(evenLength - start);
  for (let index = start; index + 1 < evenLength; index += 2) {
    swapped[index - start] = buffer[index + 1];
    swapped[index - start + 1] = buffer[index];
  }
  return swapped.toString("utf16le");
}

function decodeHex(value) {
  const hex = value.replace(/\s+/g, "");
  const padded = hex.length % 2 ? `${hex}0` : hex;
  const buffer = Buffer.from(padded, "hex");
  return buffer[0] === 0xfe && buffer[1] === 0xff ? decodeUtf16Be(buffer) : buffer.toString("utf8");
}

function decodeLiteral(value) {
  const bytes = [];
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] !== "\\") {
      bytes.push(value.charCodeAt(index) & 0xff);
      continue;
    }
    index += 1;
    if (index >= value.length) break;
    const escaped = value[index];
    const replacements = { n: 10, r: 13, t: 9, b: 8, f: 12 };
    if (Object.hasOwn(replacements, escaped)) bytes.push(replacements[escaped]);
    else if (/[0-7]/.test(escaped)) {
      const octal = value.slice(index).match(/^[0-7]{1,3}/)?.[0] ?? escaped;
      bytes.push(Number.parseInt(octal, 8));
      index += octal.length - 1;
    } else if (escaped !== "\n" && escaped !== "\r") bytes.push(escaped.charCodeAt(0) & 0xff);
  }
  const buffer = Buffer.from(bytes);
  return buffer[0] === 0xfe && buffer[1] === 0xff ? decodeUtf16Be(buffer) : buffer.toString("utf8");
}

function infoValue(document, key) {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = document.match(new RegExp(`/${escapedKey}\\s*(?:\\(((?:\\\\.|[^\\\\)])*)\\)|<([0-9a-fA-F\\s]+)>)`));
  return clean(match?.[1] !== undefined ? decodeLiteral(match[1]) : decodeHex(match?.[2] ?? ""));
}

function decodeXml(value) {
  return clean(String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'"));
}

function xmpValues(document, tag) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const container = document.match(new RegExp(`<${escaped}\\b[^>]*>([\\s\\S]*?)<\\/${escaped}>`, "i"))?.[1] ?? "";
  const items = [...container.matchAll(/<rdf:li\b[^>]*>([\s\S]*?)<\/rdf:li>/gi)].map((match) => decodeXml(match[1])).filter(Boolean);
  return items.length ? items : [decodeXml(container)].filter(Boolean);
}

export function extractPdfMetadata(buffer) {
  const document = Buffer.from(buffer).toString("latin1");
  const title = infoValue(document, "Title") || xmpValues(document, "dc:title")[0] || "";
  const authors = infoValue(document, "Author") || xmpValues(document, "dc:creator").join(" and ");
  const abstract = infoValue(document, "Subject") || xmpValues(document, "dc:description")[0] || "";
  const identifiers = [
    infoValue(document, "DOI"), infoValue(document, "ArXiv"), infoValue(document, "Keywords"),
    title, authors, abstract, ...xmpValues(document, "dc:identifier"),
  ].join(" ");
  const doi = identifiers.match(/\b10\.\d{4,9}\/[A-Z0-9._;()/:%+-]+/i)?.[0]?.replace(/[),.;]+$/, "") ?? "";
  const arxiv = identifiers.match(/\barXiv:\s*((?:\d{4}\.\d{4,5})|(?:[a-z-]+(?:\.[a-z-]+)?\/\d{7}))(?:v\d+)?/i)?.[1] ?? "";
  const metadata = Object.fromEntries(Object.entries({ title, authors, abstract, doi, arxiv }).filter(([, value]) => value));
  const githubUrls = githubUrlsFrom(document);
  if (githubUrls.length) metadata.githubUrls = githubUrls;
  return metadata;
}
