export function canGeneratePi(role) { return ["admin", "editor-pro", "editor", "user-pro"].includes(role); }
export function canAskPi(role) { return ["admin", "editor-pro", "user-pro"].includes(role); }
export function piWeeklyLimit(role) { return role === "user-pro" ? 10 : role === "editor" ? 5 : canAskPi(role) ? 50 : 0; }
export function canReadPi(role, shared = false) {
  return ["admin", "editor-pro", "editor"].includes(role) || (["user", "user-pro"].includes(role) && shared === true);
}
