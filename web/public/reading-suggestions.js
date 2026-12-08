// "What should I read next?": papers you have not started, ranked by their Connections to papers you are
// reading, have finished or want to read. Uses the local connection graph only (0 model requests).
// Reading status is private, so this runs in the reader's own browser on their own statuses.
const SEED_WEIGHTS = { reading: 1, done: 1, want: 0.5 };

function reasonText(reason) {
  if (!reason?.label) return "";
  return reason.kind === "insight" ? `similar ${String(reason.label).toLocaleLowerCase()}` : `both about ${reason.label}`;
}

// papers: library papers with `readingStatus`. connectionsFor(seedId) returns that paper's complete ranked
// Connections as [{ node: { id }, edge: { relevance, reasons } }] (rankPaperConnections on the /api/graph
// response, whose nodes and topics are complete even though its drawing edges are trimmed).
// Returns up to `limit` items { paper, because, reason, score }, strongest first. When nothing is marked yet,
// returns the newest papers you have not started, with `because` empty.
export function suggestNext(papers, connectionsFor, { limit = 5, maxSeeds = 20 } = {}) {
  const byId = new Map(papers.map((paper) => [paper.id, paper]));
  const open = (paper) => paper && !paper.readingStatus;
  const order = { reading: 0, done: 1, want: 2 };
  const seeds = papers.filter((paper) => SEED_WEIGHTS[paper.readingStatus])
    .sort((a, b) => order[a.readingStatus] - order[b.readingStatus] || String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")))
    .slice(0, maxSeeds);
  if (!seeds.length) {
    return papers.filter(open).sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? ""))).slice(0, limit)
      .map((paper) => ({ paper, because: null, reason: "", score: 0 }));
  }
  const best = new Map();
  for (const seed of seeds) {
    const weight = SEED_WEIGHTS[seed.readingStatus];
    for (const { node, edge } of connectionsFor(seed.id) ?? []) {
      const candidate = byId.get(node?.id);
      if (!open(candidate)) continue;
      const strength = weight * (Number(edge?.relevance) || 0);
      const entry = best.get(candidate.id) ?? { paper: candidate, score: 0, top: -1, because: null, reason: "" };
      entry.score += strength;
      if (strength > entry.top) Object.assign(entry, { top: strength, because: seed, reason: reasonText(edge?.reasons?.[0]) });
      best.set(candidate.id, entry);
    }
  }
  return [...best.values()].filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.paper.title.localeCompare(b.paper.title)).slice(0, limit)
    .map(({ paper, because, reason, score }) => ({ paper, because, reason, score }));
}

export function suggestionLine(item) {
  if (!item.because) return "Newest in the library that you have not started.";
  return `Connected to ${item.because.title}${item.reason ? `: ${item.reason}` : ""}.`;
}
