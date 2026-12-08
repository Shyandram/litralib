// SPDX-License-Identifier: AGPL-3.0-only
// Exact-pin private native CAS and source-safe diagnostic serialization.
export default [
  [
    "services/document-updater/app/js/DocumentManager.js",
    [
      [
        "  async setDoc(\n    projectId,\n    docId,\n    newLines,\n    originOrSource,\n    userId,\n    undoing,\n    external,\n    trackChanges\n  ) {",
        "  async setDoc(\n    projectId,\n    docId,\n    newLines,\n    originOrSource,\n    userId,\n    undoing,\n    external,\n    trackChanges,\n    expectedVersion\n  ) {"
      ],
      [
        "    } = await DocumentManager.getDoc(projectId, docId)\n\n    logger.debug(\n      { docId, projectId, oldLines, newLines },",
        "    } = await DocumentManager.getDoc(projectId, docId)\n\n    // Checked under setDocWithLock, after the native queued-update drain.\n    if (expectedVersion !== undefined &&\n        (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || version !== expectedVersion)) {\n      // No edit occurred: evict a document loaded solely for this failed precondition.\n      if (!alreadyLoaded) await RedisManager.promises.removeDocFromMemory(projectId, docId)\n      return { litralibVersionConflict: true }\n    }\n\n    logger.debug(\n      { docId, projectId, oldLines, newLines },"
      ],
      [
        "  async setDocWithLock(\n    projectId,\n    docId,\n    lines,\n    source,\n    userId,\n    undoing,\n    external,\n    trackChanges\n  ) {\n    const UpdateManager = require('./UpdateManager')\n    return await UpdateManager.promises.lockUpdatesAndDo(\n      DocumentManager.setDoc,\n      projectId,\n      docId,\n      lines,\n      source,\n      userId,\n      undoing,\n      external,\n      trackChanges\n    )\n  },\n",
        "  async setDocWithLock(\n    projectId,\n    docId,\n    lines,\n    source,\n    userId,\n    undoing,\n    external,\n    trackChanges,\n    expectedVersion\n  ) {\n    const UpdateManager = require('./UpdateManager')\n    return await UpdateManager.promises.lockUpdatesAndDo(\n      DocumentManager.setDoc,\n      projectId,\n      docId,\n      lines,\n      source,\n      userId,\n      undoing,\n      external,\n      trackChanges,\n      expectedVersion\n    )\n  },\n"
      ]
    ]
  ],
  [
    "services/document-updater/app/js/HttpController.js",
    [
      [
        "const setDocSchema = z.object({\n  params: docParamsSchema,\n  body: z.strictObject({\n    lines: z.array(z.string()),\n    source: z.string(),\n    user_id: zz.objectId().nullish(),\n    undoing: z.boolean().optional(),\n    trackChanges: z.boolean().optional(),\n  }),\n})\n",
        "const setDocSchema = z.object({\n  params: docParamsSchema,\n  body: z.strictObject({\n    lines: z.array(z.string()),\n    expectedVersion: z.number().int().nonnegative().optional(),\n    source: z.string(),\n    user_id: zz.objectId().nullish(),\n    undoing: z.boolean().optional(),\n    trackChanges: z.boolean().optional(),\n  }),\n})\n"
      ],
      [
        "  const { params, body } = parseReq(req, setDocSchema, { logOnly: true })",
        "  const { params, body } = parseReq(req, setDocSchema, { logOnly: true })\n  // Read validated/native-raw input through parseReq, including request lockdown mode.\n  const expectedVersion = body.expectedVersion\n  // Log-only rollout may retain invalid values: enforce this precondition explicitly.\n  if (expectedVersion !== undefined && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0)) {\n    return res.status(400).json({ error: 'Invalid expected document version.' })\n  }"
      ],
      [
        "  const result = await DocumentManager.promises.setDocWithLock(\n    projectId,\n    docId,\n    lines,\n    source,\n    userId,\n    undoing,\n    true,\n    trackChanges\n  )",
        "  const result = await DocumentManager.promises.setDocWithLock(\n    projectId,\n    docId,\n    lines,\n    source,\n    userId,\n    undoing,\n    true,\n    trackChanges,\n    expectedVersion\n  )"
      ],
      [
        "  // If the document is unchanged and hasn't been updated, `result` will be",
        "  if (result?.litralibVersionConflict) {\n    return res.status(409).json({ error: 'Document changed. Refresh before applying a replacement.' })\n  }\n\n  // If the document is unchanged and hasn't been updated, `result` will be"
      ],
      [
        "const appendToDocSchema =",
        "// Dedicated protocol: an older service returns404 rather than ignoring a precondition.\nasync function compareAndSetDoc(req, res) {\n  const { body } = parseReq(req, setDocSchema, { logOnly: true })\n  if (body.expectedVersion === undefined) {\n    return res.status(400).json({ error: 'An expected document version is required.' })\n  }\n  return setDoc(req, res)\n}\n\nconst appendToDocSchema ="
      ],
      [
        "  setDoc: expressify(setDoc),",
        "  setDoc: expressify(setDoc),\n  compareAndSetDoc: expressify(compareAndSetDoc),"
      ]
    ]
  ],
  [
    "services/document-updater/app/js/LoggerSerializers.js",
    [
      [
        "const showLength = function (thing) {\n  if (thing != null ? thing.length : undefined) {\n    return thing.length\n  } else {\n    return thing\n  }\n}\n\nconst showUpdateLength = function (update) {\n  if ((update != null ? update.op : undefined) instanceof Array) {\n    const copy = _.cloneDeep(update)\n    copy.op.forEach(function (element, index) {\n      if (element?.i?.length != null) {\n        copy.op[index].i = element.i.length\n      }\n      if (element?.d?.length != null) {\n        copy.op[index].d = element.d.length\n      }\n      if (element?.c?.length != null) {\n        return (copy.op[index].c = element.c.length)\n      }\n    })\n    return copy\n  } else {\n    return update\n  }\n}\n\n",
        "// Debug diagnostics retain sizes/identifiers, never manuscript payloads.\nconst showLength = function (thing) {\n  if (thing == null) return thing\n  if (typeof thing === 'string' || Array.isArray(thing)) return thing.length\n  return '[redacted]'\n}\n\nconst showUpdateLength = function (update) {\n  if (update == null) return update\n  return {\n    doc: typeof update.doc === 'string' && /^[a-f0-9]{24}$/i.test(update.doc) ? update.doc : undefined,\n    v: Number.isSafeInteger(update.v) ? update.v : undefined,\n    operations: Array.isArray(update.op) ? update.op.length : 0,\n  }\n}\n\n"
      ],
      [
        "  update: showUpdateLength,",
        "  update: showUpdateLength,\n  op: showLength,\n  ops: showLength,\n  operation: showLength,"
      ]
    ]
  ],
  [
    "services/document-updater/app.js",
    [
      [
        "app.post('/project/:project_id/doc/:doc_id', HttpController.setDoc)",
        "app.post('/project/:project_id/doc/:doc_id', HttpController.setDoc)\napp.post('/project/:project_id/doc/:doc_id/litralib-cas', HttpController.compareAndSetDoc)"
      ]
    ]
  ]
]
