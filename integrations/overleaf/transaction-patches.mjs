// SPDX-License-Identifier: AGPL-3.0-only
// Exact-pin private native transaction routes, with no legacy unguarded fallback.
export const figureRoutesSuffix="\nconst LitraLibFigureTransaction = require('./app/js/litralib-audit/figure-native.cjs')\napp.post('/project/:project_id/litralib/figure-transaction', LitraLibFigureTransaction.transact)\napp.get('/project/:project_id/litralib/figure-operation/:operation_id', LitraLibFigureTransaction.recover)"
export default [
  [
    "services/document-updater/app.js",
    [
      [
        "app.post('/project/:project_id/doc/:doc_id/litralib-cas', HttpController.compareAndSetDoc)",
        "app.post('/project/:project_id/doc/:doc_id/litralib-cas', HttpController.compareAndSetDoc)\nconst LitraLibTransaction = require('./app/js/litralib-audit/native.cjs')\napp.post('/project/:project_id/litralib/bibliography-transaction', LitraLibTransaction.transact)\napp.get('/project/:project_id/litralib/bibliography-operation/:operation_id', LitraLibTransaction.recover)"
      ],
      [
        "app.get('/project/:project_id/litralib/bibliography-operation/:operation_id', LitraLibTransaction.recover)",
        "app.get('/project/:project_id/litralib/bibliography-operation/:operation_id', LitraLibTransaction.recover)\nconst LitraLibFigureTransaction = require('./app/js/litralib-audit/figure-native.cjs')\napp.post('/project/:project_id/litralib/figure-transaction', LitraLibFigureTransaction.transact)\napp.get('/project/:project_id/litralib/figure-operation/:operation_id', LitraLibFigureTransaction.recover)"
      ]
    ]
  ]
]
