# PDF.js 6.4.299

Vendored from the Mozilla `pdfjs-dist` npm package, version 6.4.299.
Source tarball: https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-6.4.299.tgz
Package integrity: sha512-AVl138zALtfaAPvADulE0PZThbYzCBS79nL4pOSL/6Sm/4AH5A21BD9VHt97OlCuzJuCpmeZtAtkinisF4Vb1g==

License: Apache-2.0, see LICENSE. Core, worker, viewer, cmaps, standard fonts and viewer image resources are self-hosted without source modifications. The stylesheet has a narrow integration patch: `:root` rules target `.reader-dialog` and the PDF `.sidebar` rule targets `.reader-dialog .sidebar`. This keeps PDF variables, color-scheme and sidebar styling inside the reader instead of overwriting the application's navigation. Reapply these scopes when upgrading PDF.js. No CDN, PDF scripting manager, PDF sandbox, extensions, AI calls or annotation editing are enabled by LitraLib's reader. Dynamic evaluation, XFA and WebAssembly are disabled; uncommon PDFs requiring those features can use the authenticated Original link.
