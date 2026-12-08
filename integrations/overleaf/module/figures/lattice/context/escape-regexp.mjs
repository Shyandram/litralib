/** `text` with every regular-expression metacharacter escaped, to match it literally. */
export function escapeRegExp(text        )         {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
