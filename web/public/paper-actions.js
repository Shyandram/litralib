export function bulkPaperPermissions(role, papers = []) {
  const selected = Array.isArray(papers) ? papers.filter(Boolean) : [];
  const hasSelection = selected.length > 0;
  const canContribute = ["admin", "editor", "editor-pro", "user", "user-pro"].includes(role);
  const allEditable = hasSelection && selected.every((paper) => paper?.permissions?.canEdit === true);
  const allDeletable = hasSelection && selected.every((paper) => paper?.permissions?.canDelete === true);
  return {
    canStar: hasSelection && canContribute,
    canEdit: allEditable,
    canDelete: allDeletable,
  };
}
