import { buildSystemPrompt, buildTurnPrompt, stripSkip } from "../prompt.js";
import { runCli } from "./cli.js";
import { prepareOpencodeMcp } from "./opencode-mcp.js";
import { emptyUsage, type RunTurnParams, type TurnResult, type TurnHandlers } from "./types.js";
import type { Agent, MessageUsage } from "../../shared/types.js";

type AgentLike = Pick<Agent, "model" | "autoApproveTools" | "permissionMode">;

interface OpencodePart {
  type?: string;
  text?: string;
  tool?: string;
  state?: { status?: string; title?: string; input?: Record<string, unknown> };
  cost?: number;
  tokens?: {
    input?: number;
    output?: number;
    reasoning?: number;
    cache?: { read?: number; write?: number };
  };
}

interface OpencodeEvent {
  type?: string;
  sessionID?: string;
  part?: OpencodePart;
  error?: string | { message?: string };
  message?: string;
}

export interface OpencodeAccumulator {
  text: string;
  sessionId?: string;
  error?: string;
  usage: MessageUsage;
}

/** Headless invocation. The prompt goes on stdin so non-ASCII text survives Windows shells. */
export function opencodeArgs(agent: AgentLike, sessionId?: string): string[] {
  const args = ["run", "--format", "json"];
  // The CLI only accepts `provider/model`; bare ids and "default" are rejected.
  // Omitting the flag lets it use the model configured in opencode.json.
  if (agent.model && agent.model !== "default" && agent.model.includes("/")) args.push("--model", agent.model);
  if (sessionId) args.push("--session", sessionId);
  if (agent.autoApproveTools || agent.permissionMode === "bypassPermissions") args.push("--auto");
  return args;
}

/** Translates one NDJSON line from `opencode run --format json` into chat deltas and stats. */
export function applyOpencodeLine(line: string, acc: OpencodeAccumulator, handlers: TurnHandlers): void {
  if (!line.trim().startsWith("{")) return;
  let ev: OpencodeEvent;
  try {
    ev = JSON.parse(line) as OpencodeEvent;
  } catch {
    return;
  }
  if (!ev || typeof ev !== "object") return;

  if (ev.sessionID && acc.sessionId === undefined) {
    acc.sessionId = ev.sessionID;
    handlers.onSession(ev.sessionID);
  }

  if (ev.type === "error") {
    const msg = typeof ev.error === "string" ? ev.error : ev.error?.message ?? ev.message;
    acc.error = msg || "Opencode reported an error.";
    return;
  }

  const part = ev.part;
  if (!part) return;

  if (ev.type === "text" && typeof part.text === "string" && part.text.length > 0) {
    const chunk = acc.text.length > 0 && !acc.text.endsWith("\n\n") ? `\n\n${part.text}` : part.text;
    acc.text += chunk;
    handlers.onDelta(chunk);
  } else if (ev.type === "tool_use" && typeof part.tool === "string") {
    handlers.onActivity(part.state?.title ?? part.tool);
  } else if (ev.type === "step_finish" && part.tokens) {
    acc.usage.inputTokens += part.tokens.input ?? 0;
    // MessageUsage has no separate reasoning bucket; reasoning tokens are generated output.
    acc.usage.outputTokens += (part.tokens.output ?? 0) + (part.tokens.reasoning ?? 0);
    acc.usage.cacheReadTokens += part.tokens.cache?.read ?? 0;
    acc.usage.cacheCreationTokens += part.tokens.cache?.write ?? 0;
    acc.usage.costUsd += part.cost ?? 0;
  }
}

/** Opencode CLI in headless mode, using the login and config of the local OpenCode install. */
export async function runOpencodeTurn(params: RunTurnParams, run: typeof runCli = runCli): Promise<TurnResult> {
  const { team, conversation, agent, sessionId, signal, handlers, note, notes } = params;
  const started = Date.now();
  const cwd = agent.cwd ?? team.workspace;
  const setup = await prepareOpencodeMcp(team, agent);
  try {
    const selectedMcp = agent.mcpServers.filter((name) => name in team.mcpServers);
    const missingMcp = agent.mcpServers.filter((name) => !(name in team.mcpServers));
    const mcpNote = selectedMcp.length > 0
      ? ` You also have MCP tools from: ${selectedMcp.join(", ")}.`
      : missingMcp.length > 0
        ? ` MCP servers ${missingMcp.join(", ")} are not configured in this team.`
        : "";
    const stdin = `<system>\n${buildSystemPrompt(team, conversation, agent, mcpNote, notes ?? "")}\n</system>\n\n${buildTurnPrompt(team, conversation, agent, sessionId !== undefined, note)}`;
    const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: "1", ...setup?.env };
    const acc: OpencodeAccumulator = { text: "", usage: emptyUsage(agent.model) };

    const result = await run("opencode", [...opencodeArgs(agent, sessionId), ...(setup?.args ?? [])], {
      cwd,
      env,
      stdin,
      signal,
      onLine: (line) => applyOpencodeLine(line, acc, handlers),
    });

    acc.usage.durationMs = Date.now() - started;
    if (result.aborted) {
      acc.error = "Stopped.";
    } else {
      if (result.exitCode !== 0 && !acc.error) {
        const tail = result.stderr.trim().split("\n").slice(-3).join(" ").trim();
        acc.error = tail || `opencode exited with code ${result.exitCode}`;
      }
      // Auth failures can arrive as an NDJSON error event instead of stderr.
      if (acc.error && /login|auth|credential/i.test(acc.error) && !/opencode auth login/i.test(acc.error)) {
        acc.error = `Opencode is not signed in. Run \`opencode auth login\` in a terminal. (${acc.error})`;
      }
    }

    const out: TurnResult = { text: acc.error ? acc.text.trim() : stripSkip(acc.text), usage: acc.usage };
    if (acc.error) out.error = acc.error;
    if (acc.sessionId) out.sessionId = acc.sessionId;
    return out;
  } finally {
    // Cleanup must not replace the turn result with a filesystem error.
    try {
      await setup?.dispose();
    } catch (err) {
      console.warn("[opencode] could not remove temporary MCP config:", err);
    }
  }
}
