// SPDX-License-Identifier: Apache-2.0
// Original Lattice scanner excerpt; only TypeScript stripping and export are adapted.
export function findEntryEnd(source        , openIndex        )                     {
  const open = source[openIndex]             ;
  const close = open === "{" ? "}" : ")";
  let delimiterDepth = 1;
  let braceDepth = 0;
  let quoted = false;
  let escaped = false;
  let comment = false;

  for (let index = openIndex + 1; index < source.length; index += 1) {
    const character = source[index];
    if (comment) {
      if (character === "\n" || character === "\r") comment = false;
      continue;
    }
    if (escaped) {
      escaped = false;
      continue;
    }
    if (character === "\\") {
      escaped = true;
      continue;
    }
    if (!quoted && character === "%") {
      comment = true;
      continue;
    }
    if (character === '"' && braceDepth === 0) {
      quoted = !quoted;
      continue;
    }
    if (quoted) continue;
    if (character === "{") braceDepth += 1;
    else if (character === "}" && braceDepth > 0) braceDepth -= 1;
    else if (braceDepth === 0 && character === open) delimiterDepth += 1;
    else if (braceDepth === 0 && character === close) {
      delimiterDepth -= 1;
      if (delimiterDepth === 0) return { end: index, open, close };
    }
  }
  return null;
}

