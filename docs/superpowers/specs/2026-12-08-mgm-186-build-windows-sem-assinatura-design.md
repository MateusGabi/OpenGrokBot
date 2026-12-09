# Design: MGM-186 — build do Windows volta a sair sem assinatura

## Intenção e porquê

O release quebra desde o commit `504003a` (assinatura de código): o secret `WIN_CSC_LINK` contém um PFX com 4 certificados, nenhum com `ExtKeyUsageCodeSigning`, e o `forceCodeSigning` aborta o empacotamento com `InvalidConfigurationError: Cannot extract publisher name from code signing certificate`. Sem artefato novo, nada publica — e o MGM-176 (atualização in-app) fica bloqueado. Decisão do Mateus (5/12): não há certificado válido, então o build volta a ser sem assinatura, como era antes. A compra do certificado é o MGM-187; religar a assinatura será card novo.

**Evidência:** build local sem certificado no ambiente saiu verde em 8/12 (`OpenGrokBot Setup 0.13.1.exe`, todas as etapas "signing is skipped"). Log do run falho captured em `mgm-186-ci-failure.log` (run 47481728793).

## Objetivos

- `npm run build:desktop` verde no runner e local, gerando instalável sem assinatura.
- Workflow de release sem nenhuma leitura de certificado do ambiente.
- Configuração pronta para plugar um certificado depois, sem mexer no resto do pipeline.
- `author` preenchido no `package.json` (fim do aviso).
- CI cobre a geração do artefato com a build de verdade (decisão do Mateus: "RODE A BUILD DE VERDADE").
- Smoke do instalável + causa raiz, correção e logs (falho e verde) registrados no card.

## Não-objetivos / anti-objetivos

- Não mudar a estratégia de distribuição nem adicionar plataforma.
- Não implementar a atualização in-app (MGM-176).
- Não comprar/gerar certificado nem tentar assinar (MGM-187).
- Não resolver o aviso de dependências duplicadas do electron-builder (fora do escopo, explícito no card).
- Anti-objetivo: instalável assinado "por engano" — nenhuma etapa de assinatura pode rodar no pipeline.

## Abordagens

1. **Manter o auto-detect em `desktop/build.cjs`, tirar o certificado do workflow (escolhida).** O `windowsSigningConfig()` já detecta `WIN_CSC_LINK`/`CSC_LINK` do ambiente e só força assinatura quando há certificado. Removendo o passo "Verify code-signing secret" e o bloco `env` do `release.yml`, o runner fica sem certificado → build sem assinatura. Religar no futuro = devolver o env ao workflow (ou exportar as variáveis localmente). Atende "desligar agora" e "pronto para plugar" com a menor mudança possível.
2. Remover toda a config de assinatura do `build.cjs` (revert puro do `504003a`). Mais simples, mas viola "deixar a configuração pronta para plugar um certificado sem mexer no resto do pipeline" — religar exigiria reescrever o wrapper.
3. Flag explícita de opt-in (ex. `OGB_SIGN_WINDOWS=1`). Mais controle, mas adiciona mecanismo que ninguém pediu e quebra o comportamento atual de auto-detect; o MGM-187 pode reavaliar se quiser.

## O que muda (decidido)

- **`release.yml` (job `installer`):** remover o passo "Verify code-signing secret" e o bloco `env` com os dois secrets; renomear o passo para "Build Windows installer". Resto do pipeline (bump, tag, `gh release create`) intacto.
- **`desktop/build.cjs`:** mantém o auto-detect como está; atualizar o comentário do topo para refletir que CI hoje não fornece certificado e o instalável sai sem assinatura por decisão (MGM-186/MGM-187).
- **`package.json`:** adicionar `"author": "Mateus Moreira <mateusgabimoreira@gmail.com>"` (extraído do git log — escolha minha, corrigível).
- **Testes invertidos:**
  - `scripts/release-workflow.test.mjs`: o teste de assinatura passa a exigir que o workflow **não** referencia `secrets.WIN_CSC_LINK`/`WIN_CSC_KEY_PASSWORD` nem o passo de verificação.
  - `server/desktop-build-config.test.ts`: o teste de assinatura passa a exigir o mecanismo plugável (env, sha256, `forceCodeSigning: hasCertificate`) **e** que sem certificado não há força de assinatura; novo teste exige `author` preenchido.
- **`ci.yml`:** novo job `desktop` em `windows-latest` (mesmos triggers do CI: push main + PR): `npm ci --ignore-scripts` → `npm run build:desktop` → checagem de que o instalável existe em `release/`. O job `check` atual fica intacto.
- **README:** seção "Signing the Windows installer" reescrita: releases hoje saem sem assinatura, o aviso do SmartScreen ("Unknown publisher" → More info → Run anyway) é esperado e documentado; como religar quando o MGM-187 entregar o certificado (os dois secrets + env no workflow).

## Verificação (critérios de aceite do card)

1. `npm run build:desktop` verde local (já observado em 8/12) e no runner (job `desktop` do CI + job `installer` do release).
2. Instalável executa e abre o app; aviso do SmartScreen documentado no card como esperado.
3. Smoke do instalável instalado: abrir, listar conversas, enviar mensagem, trocar de aba (automação de GUI via `orca computer` nesta máquina).
4. Causa raiz + comando/correção registrados no card; log original (run 47481728793) e log verde anexados.
5. Nenhuma etapa de assinatura no pipeline (testes estáticos + log "signing is skipped").
6. CI cobre a geração do artefato (job `desktop`).
7. Sem regressão no fluxo de release (bump/tag/publish intactos; testes do workflow passam).

## O que fica para quem executa

- Ordem exata dos edits e mensagens de commit.
- Forma da checagem de artefato no CI (bash/pwsh/node — qualquer uma que falhe se o `.exe` não existir).
- Mecânica do smoke (instalação silenciosa ou assistida, provedor disponível para enviar mensagem).
- Anexar logs e comentário de conclusão no Linear, mover o card para review.
