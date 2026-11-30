# Design: provider `opencode` via CLI (`opencode run`)

## Intent

Hoje o provider `kind: 'opencode'` chama a API OpenAI-compatible (`POST /chat/completions`)
em `provider.baseUrl` e injeta os MCPs do `team.json` como ferramentas. Queremos que ele
execute o CLI local `opencode run` para gerar as respostas, usando o login/configuração do
próprio OpenCode.

## Goals

- `runOpencodeTurn` executa `opencode run --format json ...` com o prompt por stdin.
- Streaming de texto, atividade de ferramentas, sessionID e uso de tokens/custo são lidos
  dos eventos NDJSON do CLI.
- Sessão é resumível via `--session`, como Claude/Codex.
- Status do provider verifica a presença do CLI, não uma URL de API.
- `baseUrl` deixa de ser obrigatório para `kind: 'opencode'`; continua obrigatório para
  `kind: 'openai'`.

## Non-goals

- Não injetar os MCPs do `team.json` no OpenCode. Opção A aprovada: MCP se configura no
  `opencode.json` global/do projeto, não no OpenGrokBot.
- Não alterar o provider `kind: 'openai'` nem os outros providers.
- Não mudar o formato de `team.json` além de permitir `baseUrl` ausente em `opencode`.

## Constraints

- Windows: prompt sempre por stdin (argumentos com texto não-ASCII são corrompidos); usar
  `runCli` existente.
- Eventos observados do CLI v2.4.1: `step_start`, `text`, `tool_use`, `step_finish`, cada
  um com `sessionID` e `part` com `text` / `tool` / `tokens` / `cost`.
- `--session <id>` cria ou continua uma sessão; o ID volta nos eventos.
- `--model` aceita `provider/model`; se vazio, o CLI usa o default.
- `--auto` só quando o funcionário tem auto-approve ou permissão irrestrita.
- Arquivos já modificados no working tree (formatação) devem ser preservados.

## Approaches

1. **CLI puro (escolhido)** — trocar o runner, manter persona/sessão/uso via prompt e eventos;
   MCP passa a ser responsabilidade da config do OpenCode. Simples e sem efeitos colaterais
   no workspace.
2. Gerar `opencode.json` temporário espelhando `team.mcpServers` — preservaria MCP, mas
   exigiria gravar config no workspace ou um mecanismo de config não confiável, e foi
   rejeitado.

## Builder calls

- Manter o id `opencode2` existente em presets/exemplo, mas renomear rótulo/hint para CLI.
- `MODEL_SUGGESTIONS.opencode` continua vazio (modelo é texto livre `provider/model`).
- Avisar no README que MCP do OpenGrokBot não se aplica ao provider `opencode`.
