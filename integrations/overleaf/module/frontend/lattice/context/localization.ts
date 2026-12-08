// SPDX-License-Identifier: AGPL-3.0-only
// English parser messages only. Lattice's Lingui application/runtime is not loaded.
export type MessageDescriptor = string
export const msg = (parts: TemplateStringsArray, ...values: unknown[]): string =>
  parts.reduce((result, part, index) => result + part + (index < values.length ? String(values[index]) : ''), '')
export const i18n = { _: (message: MessageDescriptor): string => message }
