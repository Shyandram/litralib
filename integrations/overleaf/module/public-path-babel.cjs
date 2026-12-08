// SPDX-License-Identifier: AGPL-3.0-only
const path = require('node:path')
module.exports = function writerPublicPath({ types: t }) {
  function browserLocation(node) {
    return t.isIdentifier(node, { name: 'location' }) || (t.isMemberExpression(node) && !node.computed && t.isIdentifier(node.object) && ['window', 'document', 'self'].includes(node.object.name) && t.isIdentifier(node.property, { name: 'location' }))
  }
  function property(node, name) { return t.isMemberExpression(node) && !node.computed && t.isIdentifier(node.property, { name }) }
  function wrap(node, state, method = 'publicUrl') {
    state.used.add(method)
    return t.callExpression(t.cloneNode(state.ids[method]), [node])
  }
  return {
    name: 'litralib-writer-public-path',
    visitor: {
      Program: {
        enter(p, state) {
          const filename = state.filename || ''
          const web = state.opts.webRoot
          state.enabled = !!web && (filename.startsWith(path.join(web, 'frontend/js') + path.sep) || filename.startsWith(path.join(web, 'modules/litralib/frontend') + path.sep)) && !filename.endsWith('/public-url.mjs') && !filename.includes('/vendor/')
          state.used = new Set()
          state.ids = { publicUrl: p.scope.generateUidIdentifier('writerPublicUrl'), routePath: p.scope.generateUidIdentifier('writerRoutePath') }
        },
        exit(p, state) {
          if (!state.enabled || !state.used.size) return
          const target = path.join(state.opts.webRoot, 'modules/litralib/frontend/public-url.mjs')
          let relative = path.relative(path.dirname(state.filename), target).split(path.sep).join('/')
          if (!relative.startsWith('.')) relative = './' + relative
          p.unshiftContainer('body', t.importDeclaration([...state.used].map(method => t.importSpecifier(t.cloneNode(state.ids[method]), t.identifier(method))), t.stringLiteral(relative)))
        },
      },
      CallExpression(p, state) {
        if (!state.enabled) return
        const callee = p.node.callee
        let index = -1
        if (t.isIdentifier(callee, { name: 'fetch' }) && !p.scope.hasBinding('fetch')) index = 0
        else if ((property(callee, 'fetch') && t.isIdentifier(callee.object) && ['window', 'self', 'globalThis'].includes(callee.object.name)) || (property(callee, 'open') && t.isIdentifier(callee.object, { name: 'window' }))) index = 0
        else if ((property(callee, 'pushState') || property(callee, 'replaceState')) && (t.isIdentifier(callee.object, { name: 'history' }) || property(callee.object, 'history') && t.isIdentifier(callee.object.object, { name: 'window' }))) index = 2
        else if ((property(callee, 'assign') || property(callee, 'replace')) && browserLocation(callee.object)) index = 0
        else if (property(callee, 'open') && t.isStringLiteral(p.node.arguments[0]) && /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/i.test(p.node.arguments[0].value)) index = 1
        if (index >= 0 && p.node.arguments[index] && !t.isSpreadElement(p.node.arguments[index])) p.node.arguments[index] = wrap(p.node.arguments[index], state)
      },
      NewExpression(p, state) {
        if (!state.enabled || !t.isIdentifier(p.node.callee) || !['URL', 'Request'].includes(p.node.callee.name) || !p.node.arguments.length) return
        // Webpack recognizes this exact syntax to emit worker/asset modules.
        // Its runtime public path handles those resources; do not obscure it.
        if (p.node.arguments[1] && property(p.node.arguments[1], 'url') && t.isMetaProperty(p.node.arguments[1].object)) return
        if (!t.isSpreadElement(p.node.arguments[0])) p.node.arguments[0] = wrap(p.node.arguments[0], state)
      },
      JSXAttribute(p, state) {
        if (!state.enabled || !t.isJSXIdentifier(p.node.name) || !['href', 'src', 'action', 'formAction', 'poster'].includes(p.node.name.name) || !p.node.value) return
        if (t.isStringLiteral(p.node.value)) p.node.value = t.jsxExpressionContainer(wrap(p.node.value, state))
        else if (t.isJSXExpressionContainer(p.node.value) && !t.isJSXEmptyExpression(p.node.value.expression)) p.node.value.expression = wrap(p.node.value.expression, state)
      },
      AssignmentExpression(p, state) {
        if (!state.enabled || !t.isMemberExpression(p.node.left) || p.node.left.computed) return
        const left = p.node.left
        if (['href', 'src', 'action'].some(name => t.isIdentifier(left.property, { name })) || (t.isIdentifier(left.property, { name: 'location' }) && t.isIdentifier(left.object, { name: 'window' }))) p.node.right = wrap(p.node.right, state)
      },
      MemberExpression(p, state) {
        if (!state.enabled || p.node.computed || !t.isIdentifier(p.node.property, { name: 'pathname' }) || !browserLocation(p.node.object)) return
        if (p.parentPath.isAssignmentExpression() && p.parentKey === 'left') return
        p.replaceWith(wrap(t.cloneNode(p.node, true), state, 'routePath')); p.skip()
      },
    },
  }
}
