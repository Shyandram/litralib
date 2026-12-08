export const ADMIN_PASSWORD_MIN_LENGTH = 12;
export const ACCOUNT_PASSWORD_MIN_LENGTH = 9;

export function passwordMinimumForRole(role) {
  return role === "admin" ? ADMIN_PASSWORD_MIN_LENGTH : ACCOUNT_PASSWORD_MIN_LENGTH;
}
