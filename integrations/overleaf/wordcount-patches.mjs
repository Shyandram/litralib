// SPDX-License-Identifier: AGPL-3.0-only
// Minimal exact-pin native hooks; legacy wordcount behavior is unchanged.
export default [
  ['services/clsi/app/js/CompileController.js',[
    ["import { compileRequestBodySchema } from './schemas.js'","import { compileRequestBodySchema } from './schemas.js'\nimport {writerWordCount} from './litralib-native/wordcount-native.mjs'"],
    ["const wordcountSchema = z.object({\n  params: projectOrUserParamsSchema,\n  query: z.strictObject({","const wordcountSchema = z.object({\n  params: projectOrUserParamsSchema,\n  query: z.strictObject({\n    writerProof: z.literal('1').optional(),"],
    ["  const { params, query, body } = parseReq(req, wordcountWithSyncSchema)\n  const { file, image } = query","  const { params, query, body } = parseReq(req, wordcountWithSyncSchema)\n  const { file, image } = query\n  if(query.writerProof==='1')return writerWordCount(req,res,next,{params,body,file})"],
  ]],
  ['services/clsi/app/js/CompileManager.js',[
    ['export default {\n  doCompileWithLock:', 'export default {\n  _parseWordcountFromOutput,\n  doCompileWithLock:'],
  ]],
]
