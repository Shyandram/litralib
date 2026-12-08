// SPDX-License-Identifier: AGPL-3.0-only
import { ToolbarButton } from '@/features/source-editor/components/toolbar/toolbar-button'
import getMeta from '@/utils/meta'
import { sourceBridge } from './source-registry'
import { openSourceReference, openHighlights } from './source-reference-extension'
import { litralibShellEnabled } from './shell/lattice-shell'
// In the Lattice shell the toolbar keeps what acts on the cursor (Highlights, Source reference); the checklist, the
// bibliography check and the whole-paper outline are rows of the Review place. The stock shell keeps all five here.
export default function SourceReferenceButton() {
  if (litralibShellEnabled()) return <><ToolbarButton id="writer-highlights" label="Highlights" icon="ink_highlighter" shortcut="Alt+Shift+H" command={openHighlights} /><ToolbarButton id="writer-source-reference" label="Source reference" icon="manage_search" shortcut="Alt+Enter" command={openSourceReference} /></>
  return <><ToolbarButton id="writer-submission-checklist" label="Submission checklist" icon="checklist" command={()=>{const bridge=sourceBridge(getMeta('ol-project_id'));if(!bridge)return false;bridge.openChecklist();return true}} /><ToolbarButton id="writer-highlights" label="Highlights" icon="ink_highlighter" shortcut="Alt+Shift+H" command={openHighlights} /><ToolbarButton id="writer-project-outline" label="Whole-paper outline" icon="account_tree" command={() => { const bridge = sourceBridge(getMeta('ol-project_id')); if (!bridge) return false; bridge.openOutline(); return true }} /><ToolbarButton id="writer-source-reference" label="Source reference" icon="manage_search" shortcut="Alt+Enter" command={openSourceReference} />
    <ToolbarButton id="writer-bibliography-review" label="Check bibliography" icon="fact_check" command={() => { const bridge = sourceBridge(getMeta('ol-project_id')); if (!bridge) return false; bridge.openReview(); return true }} /></>
}
