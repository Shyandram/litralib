function text(value, maximum = 2048) {
  return typeof value === "string" ? value.trim().slice(0, maximum) : "";
}

function decodedVariants(value) {
  const variants = [];
  let current = text(value, 8192);
  for (let attempts = 0; current && attempts < 4; attempts += 1) {
    if (!variants.includes(current)) variants.push(current);
    try {
      const decoded = decodeURIComponent(current);
      if (decoded === current) break;
      current = decoded;
    } catch {
      break;
    }
  }
  return variants;
}

function validWebUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

export function arxivIdFromCapture(value) {
  for (const candidate of decodedVariants(value)) {
    const explicit = candidate.match(/(?:arxiv:\s*|arxiv\.org\/(?:abs|pdf|html)\/|10\.48550\/arxiv\.)([a-z-]+(?:\.[a-z-]+)?\/\d{7}|\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?/i);
    if (explicit) return explicit[1];
  }
  return "";
}

export function originalTabUrl(tab = {}) {
  const rawCandidates = [tab.url, tab.pendingUrl].filter(Boolean);
  for (const raw of rawCandidates) {
    for (const candidate of decodedVariants(raw)) {
      const direct = validWebUrl(candidate);
      if (direct) return direct;
      const embedded = candidate.match(/https?:\/\/[^\s"'<>]+/i)?.[0];
      const recovered = validWebUrl(embedded);
      if (recovered) return recovered;
    }
    try {
      const wrapper = new URL(raw);
      for (const key of ["file", "url", "src"]) {
        for (const candidate of decodedVariants(wrapper.searchParams.get(key))) {
          const recovered = validWebUrl(candidate);
          if (recovered) return recovered;
        }
      }
    } catch {}
  }
  return "";
}

export function fallbackPaper(tab = {}) {
  const url = originalTabUrl(tab);
  const arxiv = arxivIdFromCapture([tab.url, tab.pendingUrl, url, tab.title].filter(Boolean).join(" "));
  const rawTitle = text(tab.title, 1000).replace(/\s*[-|]\s*(arXiv|PDF).*$/i, "").trim();
  const title = arxiv && arxivIdFromCapture(`arXiv:${rawTitle}`) === arxiv ? "" : rawTitle;
  return {
    title,
    authors: "",
    year: "",
    journal: "",
    doi: "",
    arxiv,
    url: arxiv ? `https://arxiv.org/abs/${arxiv}` : url,
  };
}
