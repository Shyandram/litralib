import { writingBase, writingOrigin } from "./writing-workspace.mjs";
import { writerSsoSecret } from "./writer-sso.mjs";
import { writerPrivateUrl } from "./writer-sections.mjs";
import crypto from "node:crypto";
import path from "node:path";
import os from "node:os";
import { PI_PROVIDER, PI_MODEL } from "./pi-usage.mjs";
import { validatePublicOrigin } from "./https-policy.mjs";
import { fileURLToPath } from "node:url";
import { DEFAULT_SESSION_HOURS } from "../public/session-policy.js";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function integerEnv(name, fallback, minimum = 0) {
  const value = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(value) && value >= minimum ? value : fallback;
}

export function loadConfig(overrides = {}) {
  const dataDir = path.resolve(overrides.dataDir ?? process.env.PAPERLIB_DATA_DIR ?? path.join(webRoot, "data"));

  return {
    webRoot,
    openUrlResolver: overrides.openUrlResolver ?? process.env.LITRALIB_OPENURL_RESOLVER,
    openAthensDomain: overrides.openAthensDomain ?? process.env.LITRALIB_OPENATHENS_DOMAIN,
    libKeyId: overrides.libKeyId ?? process.env.LITRALIB_LIBKEY_ID,
    elsevierApiKey: overrides.elsevierApiKey ?? process.env.LITRALIB_ELSEVIER_API_KEY,
    publisherSocket: overrides.publisherSocket ?? process.env.LITRALIB_PUBLISHER_SOCKET,
    projectRoot: path.resolve(webRoot, ".."),
    publicDir: path.join(webRoot, "public"),
    dataDir,
    pdfDir: path.resolve(overrides.pdfDir ?? process.env.PAPERLIB_PAPERS_DIR ?? path.join(dataDir, "pdfs")),
    databaseFile: path.join(dataDir, "library.json"),
    autoTagImports: overrides.autoTagImports ?? process.env.PAPERLIB_AUTO_TAG_IMPORTS === "1",
    settingsFile: path.join(dataDir, "settings.json"),
    assistantFile: path.join(dataDir, "codex-sessions.json"),
    piSandboxCommand: overrides.piSandboxCommand ?? process.env.PAPERLIB_PI_SANDBOX_COMMAND ?? path.join(webRoot, "bin/pi-sandbox"),
    typstCommand: overrides.typstCommand ?? process.env.PAPERLIB_TYPST_COMMAND ?? path.resolve(webRoot, "../../tools/typst-0.13.1/typst"),
    piSdkPath: overrides.piSdkPath ?? process.env.PAPERLIB_PI_SDK_PATH ?? path.join(os.homedir(), ".local/share/pi-node/node-v22.23.2-linux-x64/lib/node_modules/@earendil-works/pi-coding-agent/dist/index.js"),
    piNodeCommand: overrides.piNodeCommand ?? process.env.PAPERLIB_PI_NODE_COMMAND ?? path.join(os.homedir(), ".local/share/pi-node/node-v22.23.2-linux-x64/bin/node"),
    manimPython: overrides.manimPython ?? process.env.PAPERLIB_MANIM_PYTHON ?? path.join(os.homedir(), "venvs/manim-ce/bin/python"),
    piAgentDir: overrides.piAgentDir ?? process.env.PAPERLIB_PI_AGENT_DIR ?? path.join(os.homedir(), ".pi/agent"),
    piProvider: PI_PROVIDER,
    piModel: PI_MODEL,
    piTimeoutMs: overrides.piTimeoutMs ?? integerEnv("PAPERLIB_PI_TIMEOUT_MS", 300_000, 10_000),
    codexCommand: overrides.codexCommand ?? process.env.PAPERLIB_CODEX_COMMAND ?? "codex",
    codexTimeoutMs: overrides.codexTimeoutMs ?? integerEnv("PAPERLIB_CODEX_TIMEOUT_MS", 300_000, 10_000),
    host: overrides.host ?? process.env.PAPERLIB_HOST ?? "127.0.0.1",
    port: overrides.port ?? integerEnv("PAPERLIB_PORT", 3210, 0),
    // Writer's base URL, which may include a mount path (https://host/writer/). PAPERLIB_WRITING_ORIGIN is the
    // older origin-only setting and still works when the new one is not set.
    writingBase: writingBase(overrides.writingBase
      ?? (overrides.writingOrigin !== undefined ? writingOrigin(overrides.writingOrigin) : undefined)
      ?? process.env.PAPERLIB_WRITING_URL ?? writingOrigin(process.env.PAPERLIB_WRITING_ORIGIN ?? "")),
    // Shared with Writer for LitraLib sign-in (src/writer-sso.mjs); with writingBase set it turns that sign-in on.
    // Public, read-only folder with Writer's AGPL corresponding source (served at /writer-source/). Unset: 404.
    writerSourceDir: overrides.writerSourceDir ?? process.env.PAPERLIB_WRITER_SOURCE_DIR ?? "",
    // Writer's loopback web port for "Used in Writer" on research maps (src/writer-sections.mjs). Unset: hidden.
    writerPrivateUrl: writerPrivateUrl(overrides.writerPrivateUrl ?? process.env.PAPERLIB_WRITER_PRIVATE_URL ?? ""),
    writerSsoSecret: writerSsoSecret(overrides.writerSsoSecret ?? process.env.PAPERLIB_WRITER_SSO_SECRET ?? ""),
    // End-to-end fixture only: lets the Writing page import a file:// repository under this folder (see importRemote).
    writerGitTestRoot: overrides.writerGitTestRoot ?? process.env.PAPERLIB_WRITER_GIT_TEST_ROOT ?? "",
    publicOrigin: validatePublicOrigin(overrides.publicOrigin ?? process.env.PAPERLIB_PUBLIC_ORIGIN ?? ""),
    password: overrides.password ?? process.env.PAPERLIB_PASSWORD ?? "",
    passwordHash: overrides.passwordHash ?? process.env.PAPERLIB_PASSWORD_HASH ?? "",
    sessionSecret:
      overrides.sessionSecret ?? process.env.PAPERLIB_SESSION_SECRET ?? crypto.randomBytes(32).toString("hex"),
    sessionHours: overrides.sessionHours ?? integerEnv("PAPERLIB_SESSION_HOURS", DEFAULT_SESSION_HOURS, 1),
    cookieSecure:
      overrides.cookieSecure ?? ["1", "true", "yes"].includes((process.env.PAPERLIB_COOKIE_SECURE ?? "").toLowerCase()),
    pdfUploadEnabled:
      overrides.pdfUploadEnabled ?? ["1", "true", "yes"].includes((process.env.PAPERLIB_PDF_UPLOAD_ENABLED ?? "").toLowerCase()),
    maxJsonBytes: overrides.maxJsonBytes ?? integerEnv("PAPERLIB_MAX_JSON_BYTES", 10 * 1024 * 1024, 1024),
    maxBackupBytes: overrides.maxBackupBytes ?? integerEnv("PAPERLIB_MAX_BACKUP_BYTES", 50 * 1024 * 1024, 1024),
    maxPdfBytes: overrides.maxPdfBytes ?? integerEnv("PAPERLIB_MAX_PDF_BYTES", 10 * 1024 * 1024 - 1, 1024),
  };
}
