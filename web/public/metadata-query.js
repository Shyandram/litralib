function text(value, maximum = 1000) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, maximum) : "";
}

export function doiFromText(value) {
  const match = text(value, 2048).match(/(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/[-._;()/:A-Z0-9]+)/i);
  return (match?.[1] ?? "").replace(/[).,;]+$/, "");
}

export function arxivFromText(value) {
  const match = text(value, 2048).match(/(?:arxiv:\s*|arxiv\.org\/(?:abs|pdf)\/|10\.48550\/arxiv\.)?([a-z-]+\/\d{7}|\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?/i);
  return match?.[1] ?? "";
}

export function metadataQueryFromSearch(value) {
  const input = text(value);
  const doi = doiFromText(input);
  if (doi) return { doi };
  const arxiv = arxivFromText(input);
  if (arxiv && /(?:arxiv|^\d{4}\.\d{4,5}(?:v\d+)?$)/i.test(input)) return { arxiv };
  return { title: input };
}
