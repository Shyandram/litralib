// A new Writer project "with the map's sections": the map's storyline (the same module the Storyline view and the
// Markdown export use) as five sections of linkable points, each with the version Writer's section links compare
// against. Papers and notes are not points. A point's `note` is what Writer writes beside its link in the
// manuscript: the label, or for a saved passage its paper's title (never the quote).
import { storylineTargets } from "./writer-library.mjs";
export const SCAFFOLD_POINT_LIMIT = 200;

// papers: the map's papers the library still has, [{ id, title }]. -> { scaffold, dropped }
export function writerScaffold(map, papers = []) {
  let left = SCAFFOLD_POINT_LIMIT, dropped = 0;
  const sections = storylineTargets(map, papers).map((section) => {
    const points = [];
    for (const { target, label } of section.points) {
      if (left <= 0) { dropped++; continue; }
      left--;
      points.push({ targetId: target.id, type: target.type, label: target.label, text: target.text, version: target.version, note: String(label || "").slice(0, 800) });
    }
    return { id: section.id, points };
  });
  return { scaffold: { mapId: map.id, revision: map.revision, bibliography: papers.length > 0, sections }, dropped };
}
