// SPDX-License-Identifier: AGPL-3.0-only
import path from 'node:path'
// The public profile supports fixed native latexmk, TeXcount and SyncTeX only.
// No project latexmkrc or caller-supplied executable/Perl override is allowed.
export function productionCommand(command) {
  if (!Array.isArray(command) || !command.length || command.some(arg => typeof arg !== 'string' || arg.includes('\0'))) throw Error('Invalid production compile arguments')
  const name = path.basename(command[0])
  if (!['latexmk', 'texcount', 'synctex'].includes(name)) throw Error('Unsupported public compiler command')
  if (name !== 'latexmk') return command
  const flags = /^-(?:cd|jobname=output|auxdir=\$COMPILE_DIR|outdir=\$COMPILE_DIR|synctex=1|interaction=batchmode|time|halt-on-error|f|pdf|pdfdvi|pdfps|xelatex|lualatex)$/
  const args = command.slice(1)
  if (args.length < 1 || args.slice(0,-1).some(arg => !flags.test(arg)) || !args.at(-1).startsWith('$COMPILE_DIR/') || !args.at(-1).endsWith('.tex')) throw Error('Unsupported public latexmk arguments')
  return [command[0], '-norc', '-no-shell-escape', ...args]
}
