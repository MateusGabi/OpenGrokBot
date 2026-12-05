# Opencode CLI Runner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fazer o provider `kind: 'opencode'` gerar respostas com `opencode run` em vez da API OpenAI-compatible.

**Architecture:** `runOpencodeTurn` monta argumentos, envia persona + transcript por stdin via `runCli` e traduz os eventos NDJSON do CLI em deltas, atividade, sessão e uso. Status e validação deixam de exigir `baseUrl`; UI e docs passam a descrever um provider CLI.

**Tech Stack:** TypeScript (NodeNext), `node:test`, CLI `opencode` v2.4.1, React (UI).

**Spec:** `docs/superpowers/specs/2026-11-30-opencode-cli-runner-design.md`

## Global Constraints

- Prompt por stdin, nunca por argumento de linha de comando.
- Preservar as mudanças já existentes em `server/providers/opencode.ts`, `server/providers/index.ts` e `client/src/components/Providers.tsx`.
- Não alterar o comportamento de `kind: 'openai'`.

## Review Focus

- Texto não-ASCII e com quebras de linha no prompt → continua indo por stdin.
- Múltiplos blocos `text` em uma mesma resposta → deltas separados por blank line, sem duplicar.
- `--session` ausente na primeira vez e presente depois → sessionID do evento é propagado e reutilizado.
- CLI não instalado ou não autenticado → status e erro claros, sem stack trace.
- MCPs do `team.json` → documentados como não suportados neste provider; nenhuma injeção silenciosa.

---

### Task 1: Runner `opencode run` e leitura de eventos

**Files:**
- Modify: `server/providers/opencode.ts`
- Test: `server/providers/opencode.test.ts`

**Interfaces:**
- Consumes: `runCli` de `./cli.js`, `buildSystemPrompt`/`buildTurnPrompt`/`stripSkip` de `../prompt.js`, `emptyUsage`, `RunTurnParams`, `TurnResult`, `TurnHandlers`.
- Produces: `opencodeArgs(agent, sessionId): string[]`, `applyOpencodeLine(line, acc, handlers): void`, `runOpencodeTurn(params): Promise<TurnResult>`.

- [ ] **Step 1: Escrever teste que falha para argumentos do CLI**

Em `server/providers/opencode.test.ts`, importar `opencodeArgs` e afirmar:
`opencodeArgs({ model: 'anthropic/claude-sonnet-4-5', autoApproveTools: false, permissionMode: 'dontAsk' } as Agent, undefined)` começa com `['run', '--format', 'json']`, contém `--model` com o valor, não contém `--session` nem `--auto`; com sessão `ses_1` contém `--session`, `ses_1`; com `autoApproveTools: true` contém `--auto`.

- [ ] **Step 2: Rodar o teste e ver falhar**

Run: `npm test` (ou `npm run typecheck && npm test`)
Expected: FAIL — `opencodeArgs` não existe.

- [ ] **Step 3: Implementar `opencodeArgs`**

Assinatura exata acima. Retornar array. `--model` só se `agent.model` não vazio; `--auto` se `agent.autoApproveTools || agent.permissionMode === 'bypassPermissions'`.

- [ ] **Step 4: Rodar o teste e ver passar**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Escrever teste que falha para eventos NDJSON**

Afirmar que `applyOpencodeLine` com linha real de `text` acumula texto e chama `onDelta`; linha de `tool_use` chama `onActivity` com o nome da ferramenta; `step_finish` soma tokens (`input`, `output`, `reasoning`, `cache.read/write`) e `cost`; qualquer evento com `sessionID` chama `onSession` uma vez; linha não-JSON é ignorada.

- [ ] **Step 6: Rodar o teste e ver falhar**

Run: `npm test`
Expected: FAIL — `applyOpencodeLine` não existe.

- [ ] **Step 7: Implementar `applyOpencodeLine` e `runOpencodeTurn`**

`applyOpencodeLine(line, acc, handlers)` faz parse JSON e atualiza `acc`/handlers. `runOpencodeTurn` monta stdin `<system>\n${buildSystemPrompt(...)}\n</system>\n\n${buildTurnPrompt(team, conversation, agent, !!sessionId, note)}`, chama `runCli('opencode', opencodeArgs(...), { cwd: agent.cwd ?? team.workspace, env: {...process.env, NO_COLOR:'1'}, stdin, signal, onLine })`, trata abort/exit != 0 com mensagem de login quando aplicável, e devolve `stripSkip(text)` com `usage` e `sessionId`.

- [ ] **Step 8: Rodar os testes e ver passar**

Run: `npm test`
Expected: PASS (suite completa).

- [ ] **Step 9: Commit**

`git add server/providers/opencode.ts server/providers/opencode.test.ts && git commit -m "feat: run opencode provider through opencode run CLI"`

### Task 2: Status, sessão e validação

**Files:**
- Modify: `server/providers/index.ts`, `server/team.ts`, `server/provider-kinds.test.ts`, `server/providers/opencode.test.ts`

**Interfaces:**
- Consumes: `cliVersion` de `./cli.js`, `runOpencodeTurn` da Task 1.
- Produces: `providerKeepsSession('opencode') === true`; `probe` usa CLI para `opencode`; `parseTeam` aceita `opencode` sem `baseUrl`.

- [ ] **Step 1: Escrever testes que falham**

Em `opencode.test.ts`: `providerKeepsSession('opencode') === true`. Em `provider-kinds.test.ts`: `parseTeam` com `opencode2: { kind: 'opencode' }` sem `baseUrl` não lança.

- [ ] **Step 2: Rodar os testes e ver falhar**

Run: `npm test`
Expected: FAIL — sessão não é mantida e `parseTeam` exige `baseUrl`.

- [ ] **Step 3: Ajustar `index.ts` e `team.ts`**

Em `probe`, separar `case 'opencode'` do `case 'openai'`: usar `cliVersion('opencode')`, com aviso de instalação/login quando ausente. Em `team.ts`, exigir `baseUrl` apenas para `kind === 'openai'`. Em `providerKeepsSession`, incluir `'opencode'`.

- [ ] **Step 4: Rodar os testes e ver passar**

Run: `npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

`git add server/providers/index.ts server/team.ts server/provider-kinds.test.ts server/providers/opencode.test.ts && git commit -m "feat: check opencode CLI status and keep its session"`

### Task 3: Catálogo, UI e documentação

**Files:**
- Modify: `shared/catalog.ts`, `client/src/components/Providers.tsx`, `client/src/components/Profile.tsx`, `team.example.json`, `README.md`, `server/provider-kinds.test.ts`

**Interfaces:**
- Consumes: `PROVIDER_KINDS`, `API_PRESETS` de `shared/catalog.ts`.
- Produces: preset `opencode2` sem `baseUrl`; UI não pede `baseUrl`/API key para `kind: 'opencode'`; MCP oculto para `opencode`.

- [ ] **Step 1: Atualizar teste do preset para falhar**

Em `provider-kinds.test.ts`, trocar `assert.ok(preset.baseUrl)` por `assert.equal(preset.baseUrl, '')` e renomear o teste para descrever provider CLI.

- [ ] **Step 2: Rodar o teste e ver falhar**

Run: `npm test`
Expected: FAIL — preset ainda tem `baseUrl`.

- [ ] **Step 3: Atualizar catálogo, UI e docs**

`PROVIDER_KINDS.opencode`: rótulo `Opencode CLI`, hint citando `opencode run` e login do OpenCode. Preset `opencode2`: `baseUrl: ''`. `Providers.tsx`: não exigir `baseUrl` para `opencode`, não mostrar campo de API key/base URL para ele, mostrar `st.detail`. `Profile.tsx`: mostrar MCP apenas para `claude`. README/team.example: substituir descrição de API+MCP por CLI, avisar que MCP vem do `opencode.json`.

- [ ] **Step 4: Rodar testes, typecheck e build**

Run: `npm test && npm run typecheck && npm run build`
Expected: PASS.

- [ ] **Step 5: Commit**

`git add shared/catalog.ts client/src/components/Providers.tsx client/src/components/Profile.tsx team.example.json README.md server/provider-kinds.test.ts && git commit -m "docs: describe opencode provider as CLI"`

## Self-Review

- Spec coverage: runner (Task 1), status/sessão/validação (Task 2), UI/docs/MCP (Task 3).
- Review Focus: stdin (Task 1 step 7), múltiplos textos (Task 1 step 5), sessão (Tasks 1/2), CLI ausente (Task 2 step 3), MCP (Task 3 step 3).
