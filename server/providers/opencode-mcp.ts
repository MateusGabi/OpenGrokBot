import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Agent, Team } from "../../shared/types.js";

export interface OpencodeMcpSetup {
  args: string[];
  env: NodeJS.ProcessEnv;
  dispose: () => Promise<void>;
}

/** Translate the servers selected by one employee into OpenCode's `mcp.servers`. */
export function opencodeMcpConfig(
  team: Team,
  agent: Agent,
): { config: Record<string, unknown>; secrets: Record<string, string> } {
  const servers: Record<string, unknown> = {};
  const secrets: Record<string, string> = {};

  agent.mcpServers.forEach((name, index) => {
    const def = team.mcpServers[name];
    if (!def) return;

    const key = `ogb_${name}`;
    if (def.type === "stdio") {
      const environment: Record<string, string> = {};
      Object.entries(def.env ?? {}).forEach(([envName, value], i) => {
        const secretKey = `OGB_MCP_${index}_${i}`;
        environment[envName] = `{env:${secretKey}}`;
        secrets[secretKey] = value;
      });
      servers[key] = { type: "local", command: [def.command, ...(def.args ?? [])], environment };
    } else {
      const headers: Record<string, string> = {};
      Object.entries(def.headers ?? {}).forEach(([headerName, value], i) => {
        const secretKey = `OGB_MCP_${index}_${i}`;
        headers[headerName] = `{env:${secretKey}}`;
        secrets[secretKey] = value;
      });
      servers[key] = { type: "remote", url: def.url, headers };
    }
  });

  return { config: Object.keys(servers).length > 0 ? { mcp: { servers } } : {}, secrets };
}

/**
 * Write a private config for one turn. The CLI only honours OPENCODE_CONFIG when it
 * starts its own server, hence `--standalone`. Secrets travel in the child env via
 * `{env:...}` placeholders and never touch disk.
 */
export async function prepareOpencodeMcp(team: Team, agent: Agent): Promise<OpencodeMcpSetup | undefined> {
  const { config, secrets } = opencodeMcpConfig(team, agent);
  if (Object.keys(config).length === 0) return undefined;

  // tmpdir() is the approved scratch area; the random suffix keeps concurrent turns apart.
  const dir = await mkdtemp(join(tmpdir(), `ogb-opencode-${randomUUID().slice(0, 8)}-`));
  try {
    const path = join(dir, "opencode.json");
    await writeFile(path, JSON.stringify(config), "utf8");
    return {
      args: ["--standalone"],
      env: { ...secrets, OPENCODE_CONFIG: path },
      dispose: () => rm(dir, { recursive: true, force: true }),
    };
  } catch (err) {
    await rm(dir, { recursive: true, force: true });
    throw err;
  }
}
