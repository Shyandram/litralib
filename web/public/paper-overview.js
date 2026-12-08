// The paper page's Overview: the stored insight, arranged as a short article under question headings.
// Pure data in, plain sections out; the page renders them as text (never as HTML).
export const OVERVIEW_SECTIONS = [
  { field: "problem", heading: "What problem does it address?" },
  { field: "method", heading: "How does it work?" },
  { field: "contributions", heading: "What is new?" },
  { field: "results", heading: "Does it hold up?" },
  { field: "limitations", heading: "Where does it break?" },
  { field: "takeaways", heading: "What to take away" },
];

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const paragraphs = (value) => (Array.isArray(value) ? value : value ? [value] : []).map(clean).filter(Boolean);

export function overviewSections(summary = {}) {
  return OVERVIEW_SECTIONS.map(({ field, heading }) => ({ field, heading, paragraphs: paragraphs(summary[field]) }))
    .filter((section) => section.paragraphs.length);
}

export function overviewLead(summary = {}) {
  return clean(summary.tldr);
}

// Plain text for "Copy overview".
export function overviewText(title, summary = {}) {
  const parts = [clean(title), overviewLead(summary)];
  for (const section of overviewSections(summary)) parts.push(`${section.heading}\n${section.paragraphs.map((text) => `- ${text}`).join("\n")}`);
  return parts.filter(Boolean).join("\n\n");
}
