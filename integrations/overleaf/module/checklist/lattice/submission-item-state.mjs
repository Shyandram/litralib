


/**
 * Where an item stands once its linked file is taken into account: a file
 * that is gone, or that changed after the item was confirmed (a rebuilt PDF,
 * a replaced supplement), asks to be looked at again whatever the stored
 * status says. "pending" is a confirmed item whose file has not been read yet.
 */


export function itemCondition(item                , stat                            )                {
  if (!item.file) return item.status;
  if (stat && !stat.exists) return "missing";
  if (item.status !== "confirmed") return item.status;
  if (!stat) return "pending";
  return stat.revision === item.confirmedRevision ? "confirmed" : "changed";
}

/** The item's result for the checklist verdict: only a confirmation that still holds passes. */
export function itemPasses(condition               )                 {
  return condition === "confirmed" ? true : condition === "pending" ? null : false;
}
