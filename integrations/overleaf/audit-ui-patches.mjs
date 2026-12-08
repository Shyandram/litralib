// SPDX-License-Identifier: AGPL-3.0-only
// Preserve native warnings except a proof-confirmed user-initiated audit operation.
export default [
  ['services/web/frontend/js/features/ide-react/context/editor-manager-context.tsx', [
    ["import { useDeepLinkContext } from '@/features/ide-react/context/deep-link-context'", "import { useDeepLinkContext } from '@/features/ide-react/context/deep-link-context'\nimport { acknowledgeAuditUpdate } from '../../../../../modules/litralib/frontend/audit-expected-update.mjs'"],
    ["document.on('externalUpdate', (update: Update) => {", "document.on('externalUpdate', async (update: Update) => {\n        if (await acknowledgeAuditUpdate(projectId, doc._id, update)) return"],
    ['[attachErrorHandlerToDocument, showGenericMessageModal, t]', '[attachErrorHandlerToDocument, showGenericMessageModal, t, projectId]'],
  ]],
]
