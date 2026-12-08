// SPDX-License-Identifier: AGPL-3.0-only
// Private native figure transactions; the pure validator enforces the complete strict body shape.
const {z}=require('@overleaf/validation-tools')
const {createNativeProtocol,createNativeEndpoints}=require('./native-services.cjs')
const {prepareBoundedFigureTransaction}=require('./shared/figures/bounded-planner.mjs')
const {figureRequestDigest,validateFigureRequest}=require('./shared/figures/planner.mjs')
const protocol=createNativeProtocol({manifestPath:'figure-manifest',receiptNamespace:'figure',originKind:'litralib-figure',variants:['figure'],variantOf:request=>request.variant,requestDigest:figureRequestDigest,validateRequest:validateFigureRequest,prepare:prepareBoundedFigureTransaction})
const transactionSchema=z.object({params:z.object({project_id:z.string().regex(/^[a-f0-9]{24}$/)}),body:z.unknown()})
module.exports=createNativeEndpoints({protocol,transactionSchema,label:'figure',maxBytes:2*1024*1024})
