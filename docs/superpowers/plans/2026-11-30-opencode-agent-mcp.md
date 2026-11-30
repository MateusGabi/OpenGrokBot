# Opencode per-agent MCP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fazer o provider `opencode` injetar, por turno, apenas os MCPs selecionados no perfil de cada funcionário, via config temporária do OpenCode.

**Architecture:** Um módulo novo traduz `agent.mcpServers` + `team.mcpServers` para `mcp.servers` do OpenCode, com segredos substituídos por `{env:...}` e gravados num diretório temporário único. `runOpencodeTurn` passa `OPENCODE_CONFIG` e `--standalone` ao CLI e remove o diretório no `finally`. UI e docs passam a oferecer MCP também para `opencode`.

**Tech Stack:** TypeScript (NodeNext), `node:test`, CLI OpenCode v2.4.1, React.

**Spec:** `docs/superpowers/specs/2026-11-30-opencode-agent-mcp-design.md`

## Global Constraints

- `OPENCODE_CONFIG` vale um caminho de arquivo e só é honrado com `--standalone`.
- Nenhuma config do usuário (`opencode.json` global/projeto) é modificada.
- Segredos nunca aparecem no arquivo de config: usar `"{env:OGB_MCP_<i>_<j>}"` e passar valores no `env` do `spawn`.
- Nomes de servidores injetados são prefixados com `ogb_`.
- Sem MCPs selecionados, o comportamento atual do runner permanece idêntico (sem `--standalone`, sem `OPENCODE_CONFIG`).
- Diretório temporário único por turno, removido inclusive em abort/erro.
- Não alterar Claude, Codex, Gemini, `kind: 'openai'` nem o formato de `team.json`.

## Review Focus

- Agente B com só `mcp2` não recebe `mcp1`/`mcp3` → teste de seleção no Task 1 Step 1.
- Chave de API de MCP não é gravada no arquivo temporário → teste no Task 1 Step 1.
- Dois turnos concorrentes não compartilham config → teste de caminhos distintos no Task 1 Step 1.
- Abort/erro do CLI ainda remove a config temporária → teste no Task 2 Step 1.
- Sem MCPs, nenhum `--standalone`/`OPENCODE_CONFIG` aparece → teste no Task 2 Step 1.
- `tool_use` de um servidor injetado continua virando atividade no chat → teste no Task 2 Step 1.

---

### Task 1: Gerador de config MCP por funcionário

**Files:**
- Create: `server/providers/opencode-mcp.ts`
- Test: `server/providers/opencode-mcp.test.ts`

**Interfaces:**
- Consumes: `Team`, `Agent`, `McpServerDef` de `../../shared/types.js`.
- Produces: `opencodeMcpConfig(team, agent): { config: Record<string, unknown>; secrets: Record<string, string> }` e `prepareOpencodeMcp(team, agent): Promise<{ args: string[]; env: NodeJS.ProcessEnv; dispose: () => Promise<void> } | undefined>`.

- [ ] **Step 1: Escrever testes que falham**

Em `server/providers/opencode-mcp.test.ts`, importar as duas funções via cast (`as unknown as`) para o RED ser de asserção, e afirmar:
  - `team.mcpServers` com `mcp1` (stdio, `command: 'node'`, `args: ['srv.mjs']`, `env: { TOKEN: 'super-secret' }`), `mcp2` (http, `url`, `headers: { Authorization: 'Bearer abc' }`) e `mcp3` (sse); agente com `mcpServers: ['mcp1', 'mcp2']`. `config.mcp.servers` contém só `ogb_mcp1` e `ogb_mcp2`; `ogb_mcp1` é `{ type: 'local', command: ['node', 'srv.mjs'], environment: { TOKEN: '{env:OGB_MCP_0_0}' } }`; `ogb_mcp2` é `{ type: 'remote', url, headers: { Authorization: '{env:OGB_MCP_1_0}' } }`; `secrets` é `{ OGB_MCP_0_0: 'super-secret', OGB_MCP_1_0: 'Bearer abc' }`; `JSON.stringify(config)` não contém `super-secret` nem `Bearer abc`.
  - Agente sem `mcpServers`: `config` é `{}`, `secrets` é `{}` e `prepareOpencodeMcp` retorna `undefined`.
  - `prepareOpencodeMcp` com dois MCPs: retorna `args: ['--standalone']`, `env.OPENCODE_CONFIG` aponta para `<dir>/opencode.json`, o arquivo contém o JSON esperado, e duas chamadas retornam diretórios diferentes; após `dispose()` o diretório não existe.

- [ ] **Step 2: Rodar o teste e ver falhar**

Run: `npm test`
Expected: FAIL — funções ausentes.

- [ ] **Step 3: Implementar `server/providers/opencode-mcp.ts`**

`opencodeMcpConfig` filtra `agent.mcpServers` pelos nomes presentes em `team.mcpServers`, mapeia `stdio` → `local` e `http`/`sse` → `remote`, gera chaves `OGB_MCP_<i>_<j>` (índices 0-based do servidor selecionado e da entrada de env/headers) e devolve os valores reais em `secrets`. `prepareOpencodeMcp` usa `mkdtemp(path.join(os.tmpdir(), 'ogb-opencode-'))`, grava `opencode.json` com `JSON.stringify(config)` e devolve `dispose` que chama `rm(dir, { recursive: true, force: true })`.

- [ ] **Step 4: Rodar o teste e ver passar**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

`git add server/providers/opencode-mcp.ts server/providers/opencode-mcp.test.ts docs/superpowers/specs/2026-11-30-opencode-agent-mcp-design.md && git commit -m "feat: build per-agent opencode MCP config"`

### Task 2: Integrar a config no runner

**Files:**
- Modify: `server/providers/opencode.ts`
- Test: `server/providers/opencode.test.ts`

**Interfaces:**
- Consumes: `prepareOpencodeMcp` da Task 1, `runCli` de `./cli.js`, `opencodeArgs`/`applyOpencodeLine` existentes.
- Produces: `runOpencodeTurn(params, run?)` continua com a mesma assinatura externa; quando há MCPs, `args` inclui `--standalone` e `env` inclui `OPENCODE_CONFIG` + segredos; `dispose` sempre chamado.

- [ ] **Step 1: Escrever testes que falham**

Em `server/providers/opencode.test.ts`, estender o stub para capturar também `env`. Afirmar:
  - Com `team.mcpServers.notion` e agente com `mcpServers: ['notion']`: `args` contém `--standalone`, `env.OPENCODE_CONFIG` é definido, o prompt contém `MCP tools from: notion`, e o diretório temporário não existe após o turno.
  - Sem MCPs: `args` não contém `--standalone` e `env.OPENCODE_CONFIG` é `undefined`.
  - Com `result: { aborted: true }` e MCP configurado: o diretório temporário ainda é removido.
  - Um `tool_use` com `tool: 'mcp__ogb_notion__ping'` gera `onActivity` com o nome da ferramenta.

- [ ] **Step 2: Rodar os testes e ver falhar**

Run: `npm test`
Expected: FAIL — asserções de `--standalone`/`OPENCODE_CONFIG`/nota do prompt.

- [ ] **Step 3: Ajustar `runOpencodeTurn`**

Chamar `prepareOpencodeMcp(team, agent)` antes de montar o stdin; concatenar `setup?.args ?? []` em `opencodeArgs(...)`; mesclar `setup?.env ?? {}` no `env` passado ao `run`; trocar `mcpNote` para ` You also have MCP tools from: ${agent.mcpServers.join(', ')}.` quando houver servidores (senão string vazia); chamar `setup?.dispose()` em um `finally` que envolva a chamada ao `run`.

- [ ] **Step 4: Rodar os testes e ver passar**

Run: `npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

`git add server/providers/opencode.ts server/providers/opencode.test.ts && git commit -m "feat: inject per-agent MCPs into opencode run"`

### Task 3: UI e documentação

**Files:**
- Modify: `client/src/components/Profile.tsx:293`, `shared/catalog.ts:25`, `README.md`, `server/provider-kinds.test.ts`

**Interfaces:**
- Consumes: `PROVIDER_KINDS` de `shared/catalog.ts`.
- Produces: MCP checkbox visível para `opencode`; hint do catálogo e README refletindo MCP por funcionário.

- [ ] **Step 1: Escrever teste que falha**

Em `server/provider-kinds.test.ts`, afirmar que `PROVIDER_KINDS.find((k) => k.id === 'opencode')?.hint` contém `MCP`.

- [ ] **Step 2: Rodar o teste e ver falhar**

Run: `npm test`
Expected: FAIL — hint não menciona MCP.

- [ ] **Step 3: Atualizar UI e docs**

`Profile.tsx`: condição da seção **MCP servers** passa a `kind === 'claude' || kind === 'opencode'`. `catalog.ts`: hint de `opencode` passa a citar MCP por funcionário, mantendo "sem API key/base URL". `README.md`: tabela de providers (linha Tools do Opencode CLI), lista de Providers/Marketplace e nota de `agents[].mcpServers` passam a dizer que MCP funciona em `claude` e `opencode`; remover a frase de que MCP do OpenGrokBot não se aplica ao provider opencode.

- [ ] **Step 4: Rodar testes, typecheck e build**

Run: `npm test && npm run typecheck && npm run build`
Expected: PASS.

- [ ] **Step 5: Commit**

`git add client/src/components/Profile.tsx shared/catalog.ts README.md server/provider-kinds.test.ts docs/superpowers/plans/2026-11-30-opencode-agent-mcp.md && git commit -m "docs: enable per-agent MCP for opencode provider"`

## Self-Review

- Spec coverage: mapeamento/seleção e segredos (Task 1), integração/cleanup/prompt (Task 2), perfil e docs (Task 3). Nenhum requisito do spec sem task.
- Review Focus: todos os seis itens têm teste ownership explícito.
- Type consistency: `prepareOpencodeMcp` é consumido só no Task 2 com o mesmo nome e forma; `opencodeArgs`/`applyOpencodeLine` inalterados.
- Proportion: o plano fica bem menor que o código que descreve; nenhum corpo de algoritmo ditado além do formato de chaves `OGB_MCP_<i>_<j>`.
