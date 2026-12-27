import crypto from "node:crypto";
import { transactional } from "./store-transactions.mjs";
import { SETTINGS_LIMITS } from "./settings-limits.mjs";
export { SETTINGS_LIMITS };
import fs from "node:fs/promises";
import path from "node:path";

import { ACCOUNT_PASSWORD_MIN_LENGTH } from "../public/password-policy.js";
import { hashPassword, verifyPassword } from "./auth.mjs";
import { normalizeResearchWorkspaces } from "./research-workspaces.mjs";
import { normalizeWeeklySettings, validateWeeklyTopics } from "./weekly-topics.mjs";
import { validateWeeklySources } from "./weekly-feeds.mjs";
import { normalizeWriterTemplates } from "./writer-templates.mjs";
import { normalizeGuestCatalog } from "./discovery.mjs";

// Writer's Agent (separate from paper Pi): default model and effort, whether Editor Pro / User Pro may choose (Admin
// always may), file actions per request, how many Writer requests run at once, and what the Agent may reach.
export const WRITER_AGENT_CHOICES = Object.freeze({ model: ["default", "luna", "terra", "haiku", "sonnet", "gemini-flash", "gemini-pro", "gemini-hydrogen"], effort: ["low", "medium", "high"], steps: [80, 150, 300], lane: [1, 2] });
const WRITER_AGENT_DEFAULTS = Object.freeze({ model: "default", effort: "medium", choose: true, steps: 80, lane: 1, editBib: true, readPapers: true });
export function normalizeWriterAgent(input) {
  const value = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const out = { ...WRITER_AGENT_DEFAULTS };
  for (const [key, allowed] of Object.entries(WRITER_AGENT_CHOICES)) if (allowed.includes(value[key])) out[key] = value[key];
  for (const key of ["choose", "editBib", "readPapers"]) if (typeof value[key] === "boolean") out[key] = value[key];
  return out;
}
// What is wrong with a change an Admin sent ('' when nothing): unknown keys and values are refused, not replaced.
export function writerAgentProblem(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "Send the Writer Agent settings.";
  for (const [key, value] of Object.entries(input)) {
    if (WRITER_AGENT_CHOICES[key]) { if (!WRITER_AGENT_CHOICES[key].includes(value)) return `Choose a valid ${key}.`; }
    else if (["choose", "editBib", "readPapers"].includes(key)) { if (typeof value !== "boolean") return `Choose on or off for ${key}.`; }
    else return `Unknown Writer Agent setting: ${key.slice(0, 40)}.`;
  }
  return "";
}

const DEFAULTS = {
  version: 10,
  passwordHash: "",
  passwordHint: "",
  passwordHintsEnabled: false,
  piInsightsShared: false,
  writerAgent: WRITER_AGENT_DEFAULTS,
  writerTemplates: [],
  fulltextOnline: true,
  fulltextDoi: false,
  weekly: normalizeWeeklySettings(undefined),
  guestCatalog: normalizeGuestCatalog(),
  sessionVersion: 1,
  adminActivity: { lastLoginAt: "", lastSeenAt: "" },
  accounts: [],
  feedback: [],
  tagSuggestions: [],
  sharedTags: [],
  researchWorkspaces: [],
  signup: { pendingVisitorAccess: false },
  plugins: {
    crossref: { enabled: true, email: "" },
    semanticScholar: { enabled: false, apiKey: "" },
    openAlex: { enabled: true, apiKey: "" },
    dblp: { enabled: true },
    arxiv: { enabled: true },
    github: { enabled: true, apiKey: "" },
    googleScholar: { enabled: true },
  },
};

function cleanString(value, maximum = 500) {
  return typeof value === "string" ? value.trim().slice(0, maximum) : "";
}

function normalizeUsername(value) {
  return cleanString(value, 40).toLocaleLowerCase();
}

function normalizeEmail(value) {
  return cleanString(value, 320).toLocaleLowerCase();
}

function emailIsValid(value) {
  return !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function validatedEmail(value, label = "Email") {
  const email = normalizeEmail(value);
  if (!emailIsValid(email)) throw new Error(label + " must be a valid email address.");
  return email;
}

function validatedPasswordHint(value, { password = "", passwordHash = "", label = "Password hint" } = {}) {
  if (typeof value !== "string") throw new Error(label + " must be text.");
  if (value.length > 160) throw new Error(label + " must contain at most 160 characters.");
  const hint = value.trim();
  if (hint && ((password && hint === password) || (passwordHash && verifyPassword(hint, "", passwordHash)))) {
    throw new Error(label + " must not be the password itself.");
  }
  return hint;
}

function normalizeAccount(input = {}) {
  const role = ["editor", "editor-pro", "user", "user-pro", "visitor"].includes(input.role) ? input.role : "user";
  return {
    id: cleanString(input.id, 80) || crypto.randomUUID(),
    username: normalizeUsername(input.username),
    displayName: cleanString(input.displayName, 80) || normalizeUsername(input.username),
    email: normalizeEmail(input.email),
    role,
    enabled: input.enabled !== false,
    passwordHash: cleanString(input.passwordHash, 500),
    passwordHint: cleanString(input.passwordHint, 160),
    approvalStatus: input.approvalStatus === "pending" ? "pending" : "approved",
    requestedAt: cleanString(input.requestedAt, 40),
    sessionVersion: Number.isSafeInteger(input.sessionVersion) && input.sessionVersion > 0 ? input.sessionVersion : 1,
    createdAt: cleanString(input.createdAt, 40) || new Date().toISOString(),
    lastLoginAt: cleanString(input.lastLoginAt, 40),
    lastSeenAt: cleanString(input.lastSeenAt, 40),
  };
}

function normalizeTagSuggestion(input = {}) {
  return {
    id: cleanString(input.id, 80) || crypto.randomUUID(),
    name: cleanString(input.name, 100),
    paperId: cleanString(input.paperId, 80),
    paperTitle: cleanString(input.paperTitle, 1_000),
    accountId: cleanString(input.accountId, 80),
    requestedBy: cleanString(input.requestedBy, 80) || "User",
    createdAt: cleanString(input.createdAt, 40) || new Date().toISOString(),
  };
}

function normalizeFeedback(input = {}) {
  return {
    id: cleanString(input.id, 80) || crypto.randomUUID(),
    message: cleanString(input.message, 1_000),
    accountId: cleanString(input.accountId, 80),
    author: cleanString(input.author, 80) || "Contributor",
    role: ["admin", "editor", "editor-pro", "user", "user-pro"].includes(input.role) ? input.role : "user",
    createdAt: cleanString(input.createdAt, 40) || new Date().toISOString(),
  };
}

function cleanIdList(value, maximum = 20_000) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => cleanString(item, 80)).filter(Boolean))].slice(0, maximum);
}

function normalizeSharedTag(input = {}) {
  const ownerId = cleanString(input.ownerId, 80) || "admin";
  const createdAt = cleanString(input.createdAt, 40) || new Date().toISOString();
  return {
    id: cleanString(input.id, 80) || crypto.randomUUID(),
    name: cleanString(input.name, 100),
    ownerId,
    memberIds: cleanIdList(input.memberIds, 100).filter((id) => id !== ownerId),
    paperIds: cleanIdList(input.paperIds),
    createdAt,
    updatedAt: cleanString(input.updatedAt, 40) || createdAt,
  };
}

function normalize(input = {}) {
  return {
    version: 10,
    passwordHash: cleanString(input.passwordHash, 500),
    passwordHint: cleanString(input.passwordHint, 160),
    passwordHintsEnabled: input.passwordHintsEnabled === true,
    piInsightsShared: input.piInsightsShared === true,
    writerAgent: normalizeWriterAgent(input.writerAgent),
    // Writer project templates the Admin uploaded (the zips live in <data>/writer-templates/).
    writerTemplates: normalizeWriterTemplates(input.writerTemplates),
    // Indexing public online PDFs is on unless an admin turned it off.
    fulltextOnline: input.fulltextOnline !== false,
    fulltextDoi: input.fulltextDoi === true,
    // Weekly papers: the topics Editor Pro and Admin search arXiv for.
    weekly: normalizeWeeklySettings(input.weekly),
    guestCatalog: normalizeGuestCatalog(input.guestCatalog),
    sessionVersion: Number.isSafeInteger(input.sessionVersion) && input.sessionVersion > 0 ? input.sessionVersion : 1,
    adminActivity: {
      lastLoginAt: cleanString(input.adminActivity?.lastLoginAt, 40),
      lastSeenAt: cleanString(input.adminActivity?.lastSeenAt, 40),
    },
    accounts: (Array.isArray(input.accounts) ? input.accounts : [])
      .map(normalizeAccount)
      .filter((account, index, accounts) => account.username && account.username !== "admin" && accounts.findIndex((item) => item.username === account.username) === index),
    tagSuggestions: (Array.isArray(input.tagSuggestions) ? input.tagSuggestions : [])
      .map(normalizeTagSuggestion)
      .filter((suggestion, index, suggestions) => suggestion.name && suggestion.paperId && suggestions.findIndex((item) => item.paperId === suggestion.paperId && item.name.toLocaleLowerCase() === suggestion.name.toLocaleLowerCase()) === index),
    feedback: (Array.isArray(input.feedback) ? input.feedback : [])
      .map(normalizeFeedback)
      .filter((item, index, items) => item.message && item.accountId && items.findIndex((entry) => entry.id === item.id) === index),
    sharedTags: (Array.isArray(input.sharedTags) ? input.sharedTags : [])
      .map(normalizeSharedTag)
      .filter((tag, index, tags) => tag.name && tags.findIndex((item) => item.id === tag.id) === index),
    researchWorkspaces: normalizeResearchWorkspaces(input.researchWorkspaces),
    signup: {
      pendingVisitorAccess: input.signup?.pendingVisitorAccess === true,
    },
    plugins: {
      crossref: {
        enabled: input.plugins?.crossref?.enabled !== false,
        email: cleanString(input.plugins?.crossref?.email, 320),
      },
      semanticScholar: {
        enabled: input.plugins?.semanticScholar?.enabled === true,
        apiKey: cleanString(input.plugins?.semanticScholar?.apiKey, 500),
      },
      openAlex: {
        enabled: input.plugins?.openAlex?.enabled !== false,
        apiKey: cleanString(input.plugins?.openAlex?.apiKey, 500),
      },
      dblp: {
        enabled: input.plugins?.dblp?.enabled !== false,
      },
      arxiv: {
        enabled: input.plugins?.arxiv?.enabled !== false,
      },
      github: {
        enabled: input.plugins?.github?.enabled !== false,
        apiKey: cleanString(input.plugins?.github?.apiKey, 500),
      },
      googleScholar: {
        enabled: input.plugins?.googleScholar?.enabled !== false,
      },
    },
  };
}

export class SettingsStore {

  snapshot() {
    return structuredClone(this.data);
  }

  prepareRestore(input = {}, { rotateSessions = false } = {}) {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Settings backup must be an object.");
    if (!Array.isArray(input.accounts) || input.accounts.length > SETTINGS_LIMITS.accounts) throw new Error("Settings backup must contain at most 2,000 accounts.");
    if (!Array.isArray(input.tagSuggestions) || input.tagSuggestions.length > SETTINGS_LIMITS.tagSuggestions) throw new Error("Settings backup contains invalid tag suggestions.");
    if (input.feedback !== undefined && (!Array.isArray(input.feedback) || input.feedback.length > SETTINGS_LIMITS.feedback)) throw new Error("Settings backup contains invalid feedback.");
    if (input.sharedTags !== undefined && (!Array.isArray(input.sharedTags) || input.sharedTags.length > SETTINGS_LIMITS.sharedTags)) throw new Error("Settings backup contains invalid shared tags.");
    if (input.researchWorkspaces !== undefined && (!Array.isArray(input.researchWorkspaces) || input.researchWorkspaces.length > SETTINGS_LIMITS.researchWorkspaces)) throw new Error("Settings backup contains invalid research investigations.");
    const prepared = normalize(input);
    if (prepared.accounts.length !== input.accounts.length) throw new Error("Settings backup contains duplicate or invalid accounts.");
    if (input.feedback !== undefined && prepared.feedback.length !== input.feedback.length) throw new Error("Settings backup contains duplicate or invalid feedback.");
    if (input.sharedTags !== undefined && prepared.sharedTags.length !== input.sharedTags.length) throw new Error("Settings backup contains duplicate or invalid shared tags.");
    if (input.researchWorkspaces !== undefined && prepared.researchWorkspaces.length !== input.researchWorkspaces.length) throw new Error("Settings backup contains duplicate or invalid research investigations.");
    const ids = new Set();
    for (const account of prepared.accounts) {
      if (!/^[a-f0-9-]{20,}$/i.test(account.id) || ids.has(account.id)) throw new Error("Settings backup contains an invalid or duplicate account ID.");
      ids.add(account.id);
      if (account.passwordHash && !account.passwordHash.startsWith("scrypt$")) throw new Error(`Account @${account.username} has an unsupported password hash.`);
      if (account.passwordHint && account.passwordHash && verifyPassword(account.passwordHint, "", account.passwordHash)) throw new Error(`Account @${account.username} has a password hint that matches its password.`);
      if (!emailIsValid(account.email)) throw new Error(`Account @${account.username} has an invalid email address.`);
    }
    const validAccountIds = new Set(["admin", ...prepared.accounts.map((account) => account.id)]);
    if (prepared.researchWorkspaces.some(item => !validAccountIds.has(item.ownerId))) throw new Error("Settings backup contains a research investigation with an unknown owner.");
    const shareAccountIds = new Set(["admin", ...prepared.accounts.filter((account) => ["editor", "editor-pro", "user", "user-pro"].includes(account.role)).map((account) => account.id)]);
    const sharedTagIds = new Set();
    for (const tag of prepared.sharedTags) {
      if (!/^[a-f0-9-]{20,}$/i.test(tag.id) || sharedTagIds.has(tag.id)) throw new Error("Settings backup contains an invalid or duplicate shared tag ID.");
      if (!validAccountIds.has(tag.ownerId) || tag.memberIds.some((id) => !validAccountIds.has(id))) throw new Error("Shared tag " + tag.name + " refers to an unknown account.");
      if (!shareAccountIds.has(tag.ownerId) || tag.memberIds.some((id) => !shareAccountIds.has(id))) throw new Error("Shared tag " + tag.name + " includes a Visitor account.");
      sharedTagIds.add(tag.id);
    }
    if (prepared.passwordHash && !prepared.passwordHash.startsWith("scrypt$")) throw new Error("Settings backup contains an unsupported Admin password hash.");
    if (prepared.passwordHint && prepared.passwordHash && verifyPassword(prepared.passwordHint, "", prepared.passwordHash)) throw new Error("Settings backup contains an Admin password hint that matches the password.");
    if (rotateSessions) {
      prepared.sessionVersion += 1;
      for (const account of prepared.accounts) account.sessionVersion += 1;
    }
    return prepared;
  }

  async replaceSnapshot(input, options = {}) {
    this.data = this.prepareRestore(input, options);
    await this.persist();
    return this.snapshot();
  }

  constructor(filename) {
    this.filename = filename;
    this.data = structuredClone(DEFAULTS);
    this.writeQueue = Promise.resolve();
    transactional(this, ["replaceSnapshot", "changePassword", "revokeSessions", "changeAccountPassword", "setPasswordHintsEnabled", "setPiInsightsShared", "setWeeklyTopics", "setFulltextOnline", "setGuestCatalog", "changePasswordHint", "changeAccountDisplayName", "createFeedback", "deleteFeedback", "createSharedTag", "updateSharedTag", "deleteSharedTag", "removePaperFromSharedTags", "createTagSuggestion", "deleteTagSuggestion", "createAccount", "createSignupApplication", "setPendingVisitorAccess", "approveSignupApplication", "createAccounts", "bulkUpdateAccounts", "updateAccount", "deleteAccount", "recordLogin", "updatePlugin"]);
  }

  async initialize() {
    await fs.mkdir(path.dirname(this.filename), { recursive: true });
    try {
      this.data = normalize(JSON.parse(await fs.readFile(this.filename, "utf8")));
    } catch (error) {
      if (error.code !== "ENOENT") throw new Error(`Cannot load private settings: ${error.message}`);
      await this.persist();
    }
  }

  async changePassword(password) {
    if (this.data.passwordHint && this.data.passwordHint === password) throw new Error("Password hint must not be the password itself.");
    this.data.passwordHash = hashPassword(password);
    this.data.sessionVersion += 1;
    await this.persist();
    return this.data.sessionVersion;
  }

  async revokeSessions(accountId) {
    if (accountId === "admin") {
      this.data.sessionVersion += 1;
    } else {
      const account = this.accountById(accountId);
      if (!account) return false;
      account.sessionVersion += 1;
    }
    await this.persist();
    return true;
  }

  async changeAccountPassword(id, password) {
    const account = this.accountById(id);
    if (!account) return null;
    if (account.passwordHint && account.passwordHint === password) throw new Error("Password hint must not be the password itself.");
    account.passwordHash = hashPassword(password, undefined, ACCOUNT_PASSWORD_MIN_LENGTH);
    account.sessionVersion += 1;
    await this.persist();
    return account.sessionVersion;
  }

  async setPasswordHintsEnabled(enabled) {
    this.data.passwordHintsEnabled = Boolean(enabled);
    await this.persist();
    return this.data.passwordHintsEnabled;
  }

  async setPiInsightsShared(enabled) {
    const previous = this.data.piInsightsShared;
    this.data.piInsightsShared = enabled === true;
    try { await this.persist(); } catch (error) { this.data.piInsightsShared = previous; throw error; }
    return this.data.piInsightsShared;
  }

  async setWriterAgent(change) {
    const previous = this.data.writerAgent;
    this.data.writerAgent = normalizeWriterAgent({ ...previous, ...change });
    try { await this.persist(); } catch (error) { this.data.writerAgent = previous; throw error; }
    return structuredClone(this.data.writerAgent);
  }

  async setWriterTemplates(rows) {
    const previous = this.data.writerTemplates;
    this.data.writerTemplates = normalizeWriterTemplates(rows);
    try { await this.persist(); } catch (error) { this.data.writerTemplates = previous; throw error; }
    return structuredClone(this.data.writerTemplates);
  }

  async setWeeklyTopics(topics, accountId, sources) {
    this.data.weekly = {
      topics: validateWeeklyTopics(topics),
      sources: sources === undefined ? this.data.weekly.sources : validateWeeklySources(sources),
      updatedAt: new Date().toISOString(),
      updatedBy: String(accountId).slice(0, 80),
    };
    await this.persist();
    return this.data.weekly;
  }

  async setFulltextOnline(enabled, doi = this.data.fulltextDoi) {
    this.data.fulltextDoi = doi === true;
    this.data.fulltextOnline = enabled === true;
    await this.persist();
    return this.data.fulltextOnline;
  }

  async setGuestCatalog(policy) {
    const guestCatalog = normalizeGuestCatalog(policy);
    await this.persist({ guestCatalog });
    this.data.guestCatalog = guestCatalog;
    return guestCatalog;
  }

  passwordHintFor(accountId) {
    return accountId === "admin" ? this.data.passwordHint : this.accountById(accountId)?.passwordHint ?? "";
  }

  async changePasswordHint(accountId, value) {
    if (accountId === "admin") {
      this.data.passwordHint = validatedPasswordHint(value, { passwordHash: this.data.passwordHash });
      await this.persist();
      return this.data.passwordHint;
    }
    const account = this.accountById(accountId);
    if (!account) return null;
    account.passwordHint = validatedPasswordHint(value, { passwordHash: account.passwordHash });
    await this.persist();
    return account.passwordHint;
  }

  async changeAccountDisplayName(id, value) {
    const account = this.accountById(id);
    if (!account) return null;
    const displayName = cleanString(value, 80);
    if (!displayName) throw new Error("Display name is required.");
    account.displayName = displayName;
    await this.persist();
    return displayName;
  }

  accountById(id) {
    return this.data.accounts.find((account) => account.id === id) ?? null;
  }

  accountByUsername(username) {
    const normalized = normalizeUsername(username);
    return this.data.accounts.find((account) => account.username === normalized) ?? null;
  }

  listFeedback() {
    return this.data.feedback
      .map((item) => ({ ...item }))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  async createFeedback(input = {}) {
    const rawMessage = typeof input.message === "string" ? input.message.trim() : "";
    if (!rawMessage) throw new Error("Enter your feedback.");
    if (rawMessage.length > 1_000) throw new Error("Feedback must contain at most 1,000 characters.");
    if (this.data.feedback.length >= SETTINGS_LIMITS.feedback) throw new Error("The feedback inbox is full. Contact Admin directly.");
    const item = normalizeFeedback({
      id: crypto.randomUUID(),
      message: rawMessage,
      accountId: input.accountId,
      author: input.author,
      role: input.role,
      createdAt: new Date().toISOString(),
    });
    this.data.feedback.push(item);
    await this.persist();
    return { ...item };
  }

  async deleteFeedback(id) {
    const index = this.data.feedback.findIndex((item) => item.id === id);
    if (index === -1) return null;
    const [item] = this.data.feedback.splice(index, 1);
    await this.persist();
    return { ...item };
  }

  publicAccounts({ includePending = false } = {}) {
    return this.data.accounts
      .filter((account) => includePending || account.approvalStatus === "approved")
      .map(({ passwordHash, ...account }) => ({ ...account, passwordConfigured: Boolean(passwordHash) }));
  }

  listTagSuggestions(accountId = "") {
    return this.data.tagSuggestions
      .filter((suggestion) => !accountId || suggestion.accountId === accountId)
      .map((suggestion) => ({ ...suggestion }));
  }

  listSharedTags(accountId, { includeAll = false } = {}) {
    return this.data.sharedTags
      .filter((tag) => includeAll || tag.ownerId === accountId || tag.memberIds.includes(accountId))
      .map((tag) => structuredClone(tag));
  }

  sharedTagById(id) {
    return this.data.sharedTags.find((tag) => tag.id === id) ?? null;
  }

  async createSharedTag(input = {}) {
    const tag = normalizeSharedTag(input);
    if (!tag.name) throw new Error("Enter a shared tag name.");
    if (this.data.sharedTags.length >= SETTINGS_LIMITS.sharedTags) throw new Error("The shared tag limit (10,000) has been reached. Delete unused shared tags first.");
    this.data.sharedTags.push(tag);
    await this.persist();
    return structuredClone(tag);
  }

  async updateSharedTag(id, input = {}) {
    const tag = this.sharedTagById(id);
    if (!tag) return null;
    if (Object.hasOwn(input, "name")) tag.name = cleanString(input.name, 100);
    if (Object.hasOwn(input, "memberIds")) tag.memberIds = cleanIdList(input.memberIds, 100).filter((memberId) => memberId !== tag.ownerId);
    if (Object.hasOwn(input, "paperIds")) tag.paperIds = cleanIdList(input.paperIds);
    if (!tag.name) throw new Error("Enter a shared tag name.");
    tag.updatedAt = new Date().toISOString();
    await this.persist();
    return structuredClone(tag);
  }

  async deleteSharedTag(id) {
    const index = this.data.sharedTags.findIndex((tag) => tag.id === id);
    if (index === -1) return null;
    const [tag] = this.data.sharedTags.splice(index, 1);
    await this.persist();
    return structuredClone(tag);
  }

  cleanupSharedTagsForAccount(id) {
    for (const tag of this.data.sharedTags) {
      if (tag.ownerId === id) tag.ownerId = "admin";
      tag.memberIds = tag.memberIds.filter((memberId) => memberId !== id && memberId !== tag.ownerId);
      tag.updatedAt = new Date().toISOString();
    }
  }

  async removePaperFromSharedTags(paperId) {
    let changed = false;
    for (const tag of this.data.sharedTags) {
      const paperIds = tag.paperIds.filter((id) => id !== paperId);
      if (paperIds.length === tag.paperIds.length) continue;
      tag.paperIds = paperIds;
      tag.updatedAt = new Date().toISOString();
      changed = true;
    }
    if (changed) await this.persist();
    return changed;
  }

  tagSuggestionById(id) {
    return this.data.tagSuggestions.find((suggestion) => suggestion.id === id) ?? null;
  }

  async createTagSuggestion(input = {}) {
    const suggestion = normalizeTagSuggestion(input);
    const normalizedName = suggestion.name.toLocaleLowerCase();
    if (!suggestion.name) throw new Error("Enter a public tag name.");
    if (!suggestion.paperId) throw new Error("Choose a paper for this public tag suggestion.");
    if (this.data.tagSuggestions.length >= SETTINGS_LIMITS.tagSuggestions) throw new Error("The public tag suggestion queue is full. Ask Admin or an Editor to review suggestions.");
    if (this.data.tagSuggestions.some((item) => item.paperId === suggestion.paperId && item.name.toLocaleLowerCase() === normalizedName)) {
      throw new Error("That public tag has already been suggested for this paper.");
    }
    this.data.tagSuggestions.push(suggestion);
    await this.persist();
    return { ...suggestion };
  }

  async deleteTagSuggestion(id) {
    const index = this.data.tagSuggestions.findIndex((suggestion) => suggestion.id === id);
    if (index === -1) return null;
    const [suggestion] = this.data.tagSuggestions.splice(index, 1);
    await this.persist();
    return { ...suggestion };
  }

  async createAccount(input = {}) {
    return (await this.createAccounts([input]))[0];
  }

  async createSignupApplication(input = {}) {
    if (this.data.accounts.filter((account) => account.approvalStatus === "pending").length >= SETTINGS_LIMITS.pendingApplications || this.data.accounts.length >= SETTINGS_LIMITS.accounts) throw new Error("The application queue is full. Contact Admin.");
    const username = normalizeUsername(input.username);
    const displayName = cleanString(input.displayName, 80);
    const email = validatedEmail(input.email);
    const password = String(input.password ?? "");
    const passwordHint = validatedPasswordHint(input.passwordHint ?? "", { password });
    if (!/^[a-z0-9._-]{3,40}$/.test(username) || username === "admin") throw new Error("Username must be 3-40 lowercase letters, numbers, dots, dashes, or underscores.");
    if (password.length < ACCOUNT_PASSWORD_MIN_LENGTH) throw new Error(`Password must contain at least ${ACCOUNT_PASSWORD_MIN_LENGTH} characters.`);
    const passwordHash = hashPassword(password, undefined, ACCOUNT_PASSWORD_MIN_LENGTH);
    if (this.data.accounts.some((account) => account.username === username)) throw new Error(`Username @${username} already exists.`);
    const now = new Date().toISOString();
    const account = normalizeAccount({
      id: crypto.randomUUID(),
      username,
      displayName,
      email,
      role: "visitor",
      enabled: true,
      passwordHash,
      passwordHint,
      approvalStatus: "pending",
      requestedAt: now,
      sessionVersion: 1,
      createdAt: now,
    });
    this.data.accounts.push(account);
    await this.persist();
    const { passwordHash: storedHash, ...safeAccount } = account;
    return { ...safeAccount, passwordConfigured: Boolean(storedHash) };
  }

  listSignupApplications() {
    return this.publicAccounts({ includePending: true }).filter((account) => account.approvalStatus === "pending");
  }

  async setPendingVisitorAccess(enabled) {
    this.data.signup.pendingVisitorAccess = Boolean(enabled);
    await this.persist();
    return this.data.signup.pendingVisitorAccess;
  }

  async approveSignupApplication(id, role) {
    const account = this.accountById(id);
    if (!account || account.approvalStatus !== "pending") return null;
    if (!["editor", "editor-pro", "user", "user-pro", "visitor"].includes(role)) throw new Error("Choose Editor Pro, Editor, User Pro, User, or Visitor.");
    account.role = role;
    account.approvalStatus = "approved";
    account.enabled = true;
    account.sessionVersion += 1;
    await this.persist();
    const { passwordHash, ...safeAccount } = account;
    return { ...safeAccount, passwordConfigured: Boolean(passwordHash) };
  }

  async createAccounts(inputs = []) {
    if (!Array.isArray(inputs) || !inputs.length) throw new Error("Add at least one account.");
    if (inputs.length > 200) throw new Error("Create at most 200 accounts at once.");
    if (this.data.accounts.length + inputs.length > SETTINGS_LIMITS.accounts) throw new Error(`LitraLib supports at most ${SETTINGS_LIMITS.accounts.toLocaleString("en-US")} accounts. Delete unused accounts first.`);
    const existingUsernames = new Set(this.data.accounts.map(({ username }) => username));
    existingUsernames.add("admin");
    const batchUsernames = new Set();
    const validated = inputs.map((input, index) => {
      const label = inputs.length > 1 ? `Account ${index + 1}: ` : "";
      if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error(`${label}expected an account object.`);
      const username = normalizeUsername(input.username);
      if (!/^[a-z0-9._-]{3,40}$/.test(username) || username === "admin") throw new Error(`${label}username must be 3-40 lowercase letters, numbers, dots, dashes, or underscores.`);
      if (existingUsernames.has(username) || batchUsernames.has(username)) throw new Error(`${label}username @${username} already exists.`);
      batchUsernames.add(username);
      const role = cleanString(input.role, 20).toLocaleLowerCase() || "user";
      if (!["editor", "editor-pro", "user", "user-pro", "visitor"].includes(role)) throw new Error(`${label}role must be editor-pro, editor, user-pro, user, or visitor.`);
      const password = String(input.password ?? "");
      const email = validatedEmail(input.email, label + "email");
      if (["editor", "editor-pro", "user", "user-pro"].includes(role) && !password) throw new Error(`${label}${role.startsWith("editor") ? "Editor / Editor Pro" : "User / User Pro"} accounts require a password.`);
      if (password && password.length < ACCOUNT_PASSWORD_MIN_LENGTH) throw new Error(`${label}password must contain at least ${ACCOUNT_PASSWORD_MIN_LENGTH} characters.`);
      if (Object.hasOwn(input, "enabled") && typeof input.enabled !== "boolean") throw new Error(`${label}enabled must be true or false.`);
      const passwordHint = validatedPasswordHint(input.passwordHint ?? "", { password, label: label + "password hint" });
      return { username, displayName: input.displayName, email, role, password, passwordHint, enabled: input.enabled !== false };
    });
    const createdAt = new Date().toISOString();
    const accounts = validated.map((input) => normalizeAccount({
      id: crypto.randomUUID(),
      username: input.username,
      displayName: input.displayName,
      email: input.email,
      role: input.role,
      enabled: input.enabled,
      passwordHash: input.password ? hashPassword(input.password, undefined, ACCOUNT_PASSWORD_MIN_LENGTH) : "",
      passwordHint: input.passwordHint,
      sessionVersion: 1,
      createdAt,
    }));
    this.data.accounts.push(...accounts);
    await this.persist();
    return accounts.map(({ passwordHash, ...account }) => ({ ...account, passwordConfigured: Boolean(passwordHash) }));
  }

  async bulkUpdateAccounts(ids = [], action = "", password = "") {
    const uniqueIds = [...new Set(Array.isArray(ids) ? ids.map((id) => cleanString(id, 80)).filter(Boolean) : [])];
    if (!uniqueIds.length) throw new Error("Select at least one account.");
    if (uniqueIds.length > 200) throw new Error("Update at most 200 accounts at once.");
    if (!["enable", "disable", "reset-password", "delete"].includes(action)) throw new Error("Choose a valid bulk action.");
    const accounts = uniqueIds.map((id) => this.accountById(id));
    if (accounts.some((account) => !account)) throw new Error("One or more selected accounts no longer exist. Refresh and try again.");
    if (action === "reset-password" && String(password).length < ACCOUNT_PASSWORD_MIN_LENGTH) throw new Error(`Temporary password must contain at least ${ACCOUNT_PASSWORD_MIN_LENGTH} characters.`);
    if (action === "reset-password" && accounts.some((account) => account.passwordHint && account.passwordHint === String(password))) throw new Error("Temporary password must not match a selected account password hint.");
    if (action === "delete") {
      const selected = new Set(uniqueIds);
      this.data.accounts = this.data.accounts.filter((account) => !selected.has(account.id));
      this.data.researchWorkspaces = (this.data.researchWorkspaces ?? []).filter(item => !selected.has(item.ownerId));
      for (const id of selected) this.cleanupSharedTagsForAccount(id);
    } else {
      for (const account of accounts) {
        if (action === "enable") account.enabled = true;
        if (action === "disable") account.enabled = false;
        if (action === "reset-password") account.passwordHash = hashPassword(String(password), undefined, ACCOUNT_PASSWORD_MIN_LENGTH);
        account.sessionVersion += 1;
      }
    }
    await this.persist();
    return { action, updated: accounts.length };
  }

  async updateAccount(id, input = {}) {
    const original = this.accountById(id);
    if (!original) return null;
    // Validate every field before publishing role/password changes to live sessions.
    const account = structuredClone(original);
    const nextRole = Object.hasOwn(input, "role") ? input.role : account.role;
    if (!["editor", "editor-pro", "user", "user-pro", "visitor"].includes(nextRole)) throw new Error("Role must be editor-pro, editor, user-pro, user, or visitor.");
    const replacementPassword = Object.hasOwn(input, "password") ? String(input.password) : "";
    if (["editor", "editor-pro", "user", "user-pro"].includes(nextRole) && !account.passwordHash && !replacementPassword) throw new Error(`${nextRole.startsWith("editor") ? "Editor / Editor Pro" : "User / User Pro"} accounts require a password.`);
    if (Object.hasOwn(input, "displayName")) account.displayName = cleanString(input.displayName, 80) || account.username;
    if (Object.hasOwn(input, "email")) account.email = validatedEmail(input.email);
    if (Object.hasOwn(input, "passwordHint")) account.passwordHint = validatedPasswordHint(input.passwordHint, { password: replacementPassword, passwordHash: replacementPassword ? "" : account.passwordHash });
    account.role = nextRole;
    if (Object.hasOwn(input, "enabled")) account.enabled = Boolean(input.enabled);
    if (replacementPassword) account.passwordHash = hashPassword(replacementPassword, undefined, ACCOUNT_PASSWORD_MIN_LENGTH);
    account.sessionVersion += 1;
    Object.assign(original, account);
    if (nextRole === "visitor") this.cleanupSharedTagsForAccount(account.id);
    await this.persist();
    const { passwordHash, ...safeAccount } = account;
    return { ...safeAccount, passwordConfigured: Boolean(passwordHash) };
  }

  async deleteAccount(id) {
    const index = this.data.accounts.findIndex((account) => account.id === id);
    if (index === -1) return null;
    const [account] = this.data.accounts.splice(index, 1);
    this.cleanupSharedTagsForAccount(account.id);
    this.data.researchWorkspaces = (this.data.researchWorkspaces ?? []).filter(item => item.ownerId !== account.id);
    await this.persist();
    const { passwordHash, ...safeAccount } = account;
    return safeAccount;
  }

  accountLabel(id) {
    if (!id || id === "admin") return "Admin";
    return this.accountById(id)?.displayName || "Former user";
  }

  activityFor(accountId) {
    return accountId === "admin" ? this.data.adminActivity : this.accountById(accountId);
  }

  async recordLogin(accountId) {
    const activity = this.activityFor(accountId);
    if (!activity) return;
    const now = new Date().toISOString();
    activity.lastLoginAt = now;
    activity.lastSeenAt = now;
    await this.persist();
  }

  recordSeen(accountId) {
    const activity = this.activityFor(accountId);
    if (!activity) return;
    const previous = new Date(activity.lastSeenAt || 0).getTime();
    if (Date.now() - previous < 60_000) return;
    activity.lastSeenAt = new Date().toISOString();
    this.persist().catch((error) => console.error(`Cannot persist account activity: ${error.message}`));
  }

  async updatePlugin(id, input = {}) {
    const plugin = this.data.plugins[id];
    if (!plugin) return null;
    if (Object.hasOwn(input, "enabled")) plugin.enabled = Boolean(input.enabled);
    if (id === "crossref" && Object.hasOwn(input, "email")) plugin.email = cleanString(input.email, 320);
    if (["semanticScholar", "openAlex", "github"].includes(id) && Object.hasOwn(input, "apiKey")) plugin.apiKey = cleanString(input.apiKey, 500);
    await this.persist();
    return plugin;
  }

  publicPluginSettings() {
    return {
      crossref: {
        enabled: this.data.plugins.crossref.enabled,
        email: this.data.plugins.crossref.email,
      },
      semanticScholar: {
        enabled: this.data.plugins.semanticScholar.enabled,
        apiKeyConfigured: Boolean(this.data.plugins.semanticScholar.apiKey),
      },
      openAlex: {
        enabled: this.data.plugins.openAlex.enabled,
        apiKeyConfigured: Boolean(this.data.plugins.openAlex.apiKey),
      },
      dblp: {
        enabled: this.data.plugins.dblp.enabled,
      },
      arxiv: {
        enabled: this.data.plugins.arxiv.enabled,
      },
      github: {
        enabled: this.data.plugins.github.enabled,
        apiKeyConfigured: Boolean(this.data.plugins.github.apiKey),
      },
      googleScholar: {
        enabled: this.data.plugins.googleScholar.enabled,
      },
    };
  }

  persist({ guestCatalog } = {}) {
    this.writeQueue = this.writeQueue.catch(() => undefined).then(async () => {
      const temporary = `${this.filename}.${process.pid}.tmp`;
      const snapshot = guestCatalog ? { ...this.data, guestCatalog } : this.data;
      await fs.writeFile(temporary, `${JSON.stringify(snapshot, null, 2)}\n`, { mode: 0o600 });
      await fs.rename(temporary, this.filename);
    });
    return this.writeQueue;
  }
}
