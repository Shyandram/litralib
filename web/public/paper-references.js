export function paperReferencesPanel({ api, endpoint, node, button, link, openPaper, openAuthor, addCitation, linkVersions }) {
  const disclosure = node("details");
  disclosure.append(node("summary", "Citations, authors and venue"));
  const body = node("div");
  disclosure.append(body);
  let loaded = false, sequence = 0;
  async function load(direction = "", offset = 0) {
    const current = ++sequence;
    body.setAttribute("aria-busy", "true");
    try {
      const { report, ratings } = await api(`${endpoint}?${new URLSearchParams({ direction, offset })}`);
      if (current !== sequence) return;
      body.replaceChildren();
      if (report.status === "matched") {
        const date = new Date(report.retrievedAt);
        const stamp = Number.isFinite(date.getTime()) ? date.toLocaleDateString() : "";
        const label = report.citationCount === null ? "Citation count unavailable" : `${report.citationCount} citations`;
        body.append(node("p", [label, report.source, stamp].filter(Boolean).join(" · "), "discovery-muted"));
        const actions = node("div", "", "discovery-actions");
        actions.append(button("References", () => void load("references")), button("Cited by", () => void load("citations")));
        body.append(actions);
        if (report.authorships?.length) {
          const authors = node("details");
          const list = node("ul", "", "project-list");
          authors.append(node("summary", "Verified author profiles"));
          for (const author of report.authorships) {
            const row = node("li");
            if (author.openAlexId) row.append(openAuthor
              ? button(author.name, () => openAuthor(author.openAlexId))
              : link(author.name, `/?discover=1&authorId=${author.openAlexId}`));
            else row.append(node("span", author.name));
            if (author.orcid) row.append(link("ORCID", `https://orcid.org/${author.orcid}`));
            if (author.institutions.length) row.append(node("p", author.institutions.join(", "), "discovery-muted"));
            list.append(row);
          }
          authors.append(list);
          body.append(authors);
        }
        if (report.versions?.length) {
          const versions = node("details");
          versions.append(node("summary", "Publication versions"));
          for (const version of report.versions) {
            const id = version.doi || version.arxiv;
            const text = [version.version, version.venue, id].filter(Boolean).join(" · ");
            const href = version.doi ? `https://doi.org/${version.doi.split("/").map(encodeURIComponent).join("/")}`
              : version.arxiv ? `https://arxiv.org/abs/${version.arxiv}` : "";
            versions.append(href ? link(text, href) : node("p", text));
          }
          if (linkVersions) versions.append(button("Link verified versions", event => void linkVersions(event.currentTarget)));
          body.append(versions);
        }
        if (direction) {
          body.append(node("h3", direction === "references" ? "References" : "Cited by"));
          if (report.edgeStatus === "unavailable") body.append(node("p", "Citation links are temporarily unavailable."));
          else if (!report.edges?.length) body.append(node("p", "No matching citation links on this page."));
          const list = node("ol", "", "project-list");
          for (const edge of report.edges ?? []) {
            const row = node("li");
            const work = edge.work;
            const target = work.libraryId ? `/paper/${work.libraryId}` : work.openAlexId ? `https://openalex.org/${work.openAlexId}` : work.url;
            row.append(openPaper ? button(work.title, () => openPaper(work)) : target ? link(work.title, target) : node("span", work.title));
            if (addCitation && work.openAlexId) row.append(button("Add citation to topic", event => void addCitation(event.currentTarget, { direction, offset, workId: work.openAlexId })));
            list.append(row);
          }
          body.append(list);
          if (offset) body.append(button("Previous citations", () => void load(direction, Math.max(0, offset - 20))));
          if (report.nextOffset !== null && report.nextOffset > offset) body.append(button("Next citations", () => void load(direction, report.nextOffset)));
        }
      } else {
        body.append(node("p", ({
          disabled: "OpenAlex is disabled.",
          unavailable: "OpenAlex is temporarily unavailable.",
          unmatched: "No verified OpenAlex match.",
        })[report.status] || "Citation details are unavailable.", "discovery-muted"));
      }
      for (const rating of ratings) {
        if (rating.status === "not-applicable") continue;
        const grades = rating.grades ?? rating.catalogGrades ?? [];
        const text = grades.map(({ rank, category, position, total }) => [({ top: "Top", important: "Important", indexed: "Indexed", "not-indexed": "Not indexed" })[rank] || rank,
          category, position ? `${position}/${total}` : ""].filter(Boolean).join(" · ")).join(" / ");
        const status = rating.status === "track-unverified" ? "Main-track rating, track to verify"
          : rating.status === "verified" ? "" : ({ unverified: "Unverified", ambiguous: "Multiple venue matches" })[rating.status] || rating.status;
        const detail = node("p");
        detail.append(link(rating.name, rating.sourceUrl), document.createTextNode([text, status, rating.edition, rating.checkedAt,
          rating.scope === "publication-year" ? `Publication year ${rating.coveredYear}` : ""].filter(Boolean).join(" · ")));
        body.append(detail);
      }
    } catch (error) {
      if (current === sequence) body.replaceChildren(node("p", error.message, "form-error"), button("Retry", () => void load(direction, offset)));
    } finally {
      if (current === sequence) body.removeAttribute("aria-busy");
    }
  }
  disclosure.addEventListener("toggle", () => {
    if (disclosure.open && !loaded) { loaded = true; void load(); }
  });
  return disclosure;
}
