// Isolated SDK worker: no project discovery, extensions, tools, or disk sessions.
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PI_PROVIDER, PI_MODEL, assistantTokenUsage } from "./pi-usage.mjs";
import { systemPromptFor } from "./pi-language.mjs";

let input = "";
for await (const chunk of process.stdin) {
  input += chunk;
  if (input.length > 500_000) process.exit(1);
}
let session;
try {
  const { prompt, sdkPath, agentDir, provider = PI_PROVIDER, model = PI_MODEL, language } = JSON.parse(input);
  if (![PI_PROVIDER, "openai", "anthropic", "google"].includes(provider) || typeof model !== "string" || model.length > 200) throw new Error("PI_CONNECTION_INVALID");
  if (language !== undefined && (typeof language !== "string" || language.length > 40)) throw new Error("PI_LANGUAGE_INVALID");
  const { createAgentSession, DefaultResourceLoader, SettingsManager, SessionManager, ModelRuntime } = await import(pathToFileURL(sdkPath).href);
  const settingsManager = SettingsManager.inMemory({
    defaultProvider: provider,
    defaultModel: model,
    defaultThinkingLevel: "medium",
    autoCompaction: false,
  });
  const loader = new DefaultResourceLoader({
    cwd: process.cwd(), agentDir, settingsManager,
    noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
    systemPrompt: systemPromptFor(language),
  });
  await loader.reload();
  const modelRuntime = await ModelRuntime.create({ authPath: path.join(agentDir, "auth.json"), modelsPath: path.join(agentDir, "models.json"), allowModelNetwork: false, signal: AbortSignal.timeout(30_000) });
  const selectedModel = modelRuntime.getModel(provider, model);
  if (!selectedModel) throw new Error("PI_SELECTED_MODEL_UNAVAILABLE");
  ({ session } = await createAgentSession({
    cwd: process.cwd(), agentDir, settingsManager, modelRuntime, resourceLoader: loader,
    sessionManager: SessionManager.inMemory(), noTools: "all", tools: [], model: selectedModel, thinkingLevel: "medium",
  }));
  if (session.model?.provider !== provider || session.model?.id !== model) throw new Error("PI_MODEL_MISMATCH");
  await session.prompt(prompt);
  const message = session.messages.filter((item) => item.role === "assistant").at(-1);
  if (!message || message.stopReason === "error" || message.stopReason === "aborted") throw new Error("PI_MODEL_FAILED");
  const answer = message.content.filter((item) => item.type === "text").map((item) => item.text).join("\n");
  if (!answer.trim()) throw new Error("PI_EMPTY_RESULT");
  process.stdout.write(JSON.stringify({ answer, provider: session.model?.provider, model: session.model?.id, tokens: assistantTokenUsage(session.messages) }));
} catch {
  const tokens = assistantTokenUsage(session?.messages);
  if (tokens) process.stdout.write(JSON.stringify({ tokens }));
  // Never expose provider errors: they can contain credentials or request bodies.
  process.stderr.write("Pi could not complete the request. Check the server's Pi login and model configuration.");
  process.exitCode = 1;
} finally { session?.dispose(); }
