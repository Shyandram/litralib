import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const exec = promisify(execFile);
const sourceDir = path.dirname(fileURLToPath(import.meta.url));
export function sandboxEnvironment(workdir) {
  return { PATH: "/usr/bin:/bin", HOME: workdir, TMPDIR: workdir, LANG: "C.UTF-8", LC_ALL: "C.UTF-8", NO_COLOR: "1" };
}
export async function assertPiSandbox(config) {
  try { await exec(config.piSandboxCommand, ["--check"], { timeout: 5000, env: sandboxEnvironment("/tmp"), maxBuffer: 1000 }); }
  catch { throw Object.assign(new Error("Pi isolation is unavailable. Build the sandbox before enabling Pi; unisolated execution is disabled."), { status: 503, code: "PI_SANDBOX_UNAVAILABLE" }); }
}
export async function sandboxArgs({ executable, readable = [], writable = [], offline = false }) {
  const broad = new Set(["/", "/home", "/mnt", "/tmp", "/etc", "/usr", "/var", "/proc", "/run"]);
  if (!path.isAbsolute(executable) || [...readable, ...writable].some(item => !path.isAbsolute(item) || broad.has(path.resolve(item)))) throw new Error("Pi sandbox requires narrow absolute paths.");
  const args = offline ? ["--offline"] : [];
  // Runtime libraries only, never the host's /, /home, /mnt or /proc.
  const libraries = ["/usr/lib", "/lib", "/lib64"];
  const support = ["/etc/ld.so.cache", "/etc/resolv.conf", "/etc/hosts", "/etc/nsswitch.conf", "/etc/ssl/openssl.cnf", "/etc/ssl/certs", "/usr/share/ca-certificates", "/dev/urandom", "/dev/random"];
  for (const item of [...libraries, ...support]) if (await fs.stat(item).catch(() => null)) args.push("--read", item);
  args.push("--exec", "/lib64/ld-linux-x86-64.so.2");
  for (const item of readable) args.push("--read", item);
  for (const item of writable) args.push("--write", item);
  args.push("--write", "/dev/null", "--exec", executable, "--");
  return args;
}
export function piWorkerFiles() {
  return [path.join(sourceDir, "pi-worker.mjs"), path.join(sourceDir, "pi-agent-worker.mjs"), path.join(sourceDir, "pi-agent-files.mjs"), path.join(sourceDir, "pi-usage.mjs"), path.join(sourceDir, "pi-allowance.mjs"), path.join(sourceDir, "pi-language.mjs"), path.resolve(sourceDir, "../public/pi-permissions.js"), path.resolve(sourceDir, "../package.json")];
}
