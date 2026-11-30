# Design: MCPs do OpenGrokBot no provider `opencode` via CLI

## Intent

O provider `opencode` hoje executa `opencode run` sem ver os MCPs cadastrados no OpenGrokBot. Queremos que cada funcionário use exatamente os servidores MCP marcados no perfil dele, mantendo o CLI como mecanismo de execução.

## Goals

- `agent.mcpServers` seleciona, por funcionário, quais `team.mcpServers` são injetados no turno.
- Os MCPs do OpenGrokBot viram ferramentas nativas do OpenCode; chamadas aparecem como `tool_use` e, portanto, como atividade no chat.
- Nenhuma config do usuário (`opencode.json` global/projeto) é modificada; os MCPs próprios dele continuam disponíveis.
- Segredos de `env`/`headers` não são gravados no arquivo de config temporário.

## Non-goals

- Não esconder MCPs que o usuário configurou no próprio OpenCode (isso exigiria policies por turno e depende da precedência entre fontes de config).
- Não alterar Claude, Codex, Gemini, `kind: 'openai'` nem o formato de `team.json`.
- Não sincronizar um `opencode.json` no workspace.

## Constraints (validados no CLI v2.4.1)

- `OPENCODE_CONFIG` aceita um **caminho de arquivo** e é mesclado com a config global; `opencode debug config` confirma as fontes.
- Sem `--standalone`, `opencode run` fala com o serviço em background e ignora o `OPENCODE_CONFIG` daquela chamada. Com `--standalone`, a injeção funciona e `--session <id>` continua resumível.
- Substituição `{env:VAR}` funciona dentro de `mcp.servers.<id>.environment` (teste: valor `abc123` chegou ao processo filho).
- Schema aceito: `stdio` → `{ type: 'local', command: [cmd, ...args], environment }`; `http`/`sse` → `{ type: 'remote', url, headers }`.
- Windows: usar o diretório temporário aprovado e remover o arquivo no `finally`, inclusive em abort/erro.

## Approaches

1. **Config efêmera por turno (escolhida)** — um `opencode.json` temporário por execução, montado só com os MCPs do funcionário, passado por `OPENCODE_CONFIG`, com `--standalone` e limpeza no `finally`. Isolado por turno, sem corrida, sem tocar na config do usuário. Custo: servidor privado por turno; o prompt cita nomes de servidores, não IDs de ferramentas.
2. Sincronizar um `opencode.json` real no workspace/global ao salvar o time — mais simples no runner, mas modifica arquivos do usuário, pode sobrescrever config e afeta outras sessões. Rejeitado.
3. Manter a config manual do usuário — zero código, mas não resolve o pedido. Rejeitado.

## Decisions do builder

- Nomes dos servidores injetados são prefixados (`ogb_<name>`) para evitar colisão com servidores do usuário; o prompt usa os nomes originais do `team.json` para o funcionário reconhecer os servidores.
- Valores sensíveis viram `"{env:OGB_MCP_<i>_<j>}"` no arquivo, com os valores reais enviados no `env` do `spawn`; chaves passam a ter nomes estáveis e sanitizados.
- O arquivo temporário é criado com `mkdtemp` e `randomUUID`, e removido recursivamente no `finally` do runner.
- Se `agent.mcpServers` estiver vazio, nenhum `OPENCODE_CONFIG`/`--standalone` é usado: o comportamento atual permanece intacto.

## Left to the builder

- Implementar o gerador de config e o mapeamento de tipos com testes unitários.
- Ajustar `runOpencodeTurn` para passar `OPENCODE_CONFIG`/env e `--standalone` apenas quando há MCPs.
- Reabilitar os checkboxes de MCP no perfil para `opencode` e corrigir README/catálogo/`team.example.json`/nota do prompt.
- Rodar `npm test`, `npm run typecheck`, `npm run build`.
