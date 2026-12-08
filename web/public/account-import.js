import { ACCOUNT_PASSWORD_MIN_LENGTH } from "./password-policy.js?v=0.22.0";

const HEADERS = {
  username: "username",
  displayname: "displayName",
  display_name: "displayName",
  name: "displayName",
  email: "email",
  role: "role",
  password: "password",
  passwordhint: "passwordHint",
  password_hint: "passwordHint",
  hint: "passwordHint",
  enabled: "enabled",
};

function parseEnabled(value, rowNumber) {
  const normalized = String(value ?? "").trim().toLocaleLowerCase();
  if (!normalized) return true;
  if (["true", "1", "yes", "enabled"].includes(normalized)) return true;
  if (["false", "0", "no", "disabled"].includes(normalized)) return false;
  throw new Error(`Row ${rowNumber}: enabled must be true or false.`);
}

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') quoted = false;
      else field += character;
    } else if (character === '"' && !field) quoted = true;
    else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n") {
      row.push(field.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      field = "";
    } else field += character;
  }
  if (quoted) throw new Error("The CSV file contains an unclosed quoted value.");
  if (field || row.length) {
    row.push(field.replace(/\r$/, ""));
    rows.push(row);
  }
  return rows.filter((values) => values.some((value) => value.trim()));
}

function parseCsv(text) {
  const rows = parseCsvRows(text.replace(/^\uFEFF/, ""));
  if (rows.length < 2) throw new Error("The CSV file must contain a header and at least one account.");
  const headers = rows[0].map((value) => HEADERS[value.trim().toLocaleLowerCase().replace(/[ -]/g, "_")] ?? "");
  if (!headers.includes("username")) throw new Error("The CSV header must include username.");
  const accounts = rows.slice(1).map((values, index) => {
    const rowNumber = index + 2;
    if (values.length > headers.length && values.slice(headers.length).some((value) => value.trim())) {
      throw new Error(`Row ${rowNumber}: this row has more values than the header.`);
    }
    const account = {};
    for (let column = 0; column < headers.length; column += 1) {
      if (headers[column]) account[headers[column]] = String(values[column] ?? "").trim();
    }
    account.enabled = parseEnabled(account.enabled, rowNumber);
    return account;
  });
  return accounts;
}

function parseJson(text) {
  let value;
  try { value = JSON.parse(text.replace(/^\uFEFF/, "")); }
  catch { throw new Error("The JSON file is not valid JSON."); }
  const accounts = Array.isArray(value) ? value : value?.accounts;
  if (!Array.isArray(accounts)) throw new Error('JSON must be an array or an object with an "accounts" array.');
  return accounts.map((account, index) => {
    if (!account || typeof account !== "object" || Array.isArray(account)) throw new Error(`Account ${index + 1}: expected an object.`);
    return { ...account, enabled: Object.hasOwn(account, "enabled") ? parseEnabled(account.enabled, index + 1) : true };
  });
}

export function parseAccountImport(text, filename = "") {
  if (typeof text !== "string" || !text.trim()) throw new Error("Choose a non-empty CSV or JSON file.");
  const lowerName = filename.toLocaleLowerCase();
  const accounts = lowerName.endsWith(".json") || (!lowerName.endsWith(".csv") && /^[\s\uFEFF]*[\[{]/.test(text))
    ? parseJson(text)
    : parseCsv(text);
  if (!accounts.length) throw new Error("The file does not contain any accounts.");
  if (accounts.length > 200) throw new Error("Import at most 200 accounts at once.");
  return accounts;
}

export function accountImportCsvTemplate() {
  return [
    "username,displayName,email,role,password,passwordHint,enabled",
    `curator,Library editor,curator@example.org,editor,replace-with-${ACCOUNT_PASSWORD_MIN_LENGTH}-plus-characters,Use the lab phrase,true`,
    `researcher,Researcher,,user,replace-with-${ACCOUNT_PASSWORD_MIN_LENGTH}-plus-characters,My research login,true`,
    "guest,Guest reader,,visitor,,,true",
  ].join("\n");
}
