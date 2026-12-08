// SPDX-License-Identifier: AGPL-3.0-only
module.exports = {
  postParse(ast) {
    function visit(node) {
      if (!node || typeof node !== 'object') return
      if (node.type === 'Tag') {
        for (const attr of node.attrs || []) {
          if (['href', 'src', 'action', 'formaction', 'poster'].includes(attr.name) && typeof attr.val === 'string' && !attr.val.startsWith('(typeof writerPublicUrl')) attr.val = `(typeof writerPublicUrl === "function" ? writerPublicUrl(${attr.val}) : (${attr.val}))`
        }
        if (node.name === 'html' && !node.attrs.some(attr => attr.name === 'data-writer-base-path')) node.attrs.push({ name: 'data-writer-base-path', val: '(typeof writerBasePath === "string" ? writerBasePath : "/")', mustEscape: true })
      }
      for (const [key, child] of Object.entries(node)) {
        if (key === 'attrs') continue
        if (Array.isArray(child)) child.forEach(visit)
        else if (child && typeof child === 'object') visit(child)
      }
    }
    visit(ast)
    return ast
  },
}
