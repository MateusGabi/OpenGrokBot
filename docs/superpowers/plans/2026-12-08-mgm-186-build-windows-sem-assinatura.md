# MGM-186 — Build Windows sem assinatura — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Destravar o release do OpenGrokBot voltando o instalável Windows a sair sem assinatura, com CI cobrindo a geração do artefato de verdade e o caminho pronto para plugar um certificado depois.

**Architecture:** O mecanismo de auto-detect de certificado em `desktop/build.cjs` fica intacto; o que muda é o workflow, que para de injetar o secret inválido. Testes estáticos existentes são invertidos para exigir o comportamento sem assinatura, e um teste unitário novo prova `forceCodeSigning` desligado sem certificado. Um job `desktop` no CI roda `npm run build:desktop` em `windows-latest`.

**Tech Stack:** electron-builder 26, GitHub Actions, node:test (TS compilado via `tsc -p tsconfig.server.json` + `.mjs` em `scripts/`).

**Spec:** `docs/superpowers/specs/2026-12-08-mgm-186-build-windows-sem-assinatura-design.md`

## Global Constraints

- Nenhuma etapa de code signing pode rodar no pipeline (critério de aceite do card).
- Auto-detect de `WIN_CSC_LINK`/`CSC_LINK` em `desktop/build.cjs` preservado (plug-ready para MGM-187).
- Fluxo de release existente intacto: bump, sync de manifests, tag, `gh release create`.
- Fora do escopo: distribuição, plataformas novas, MGM-176, aviso de dependências duplicadas do electron-builder.
- `author` exato: `"Mateus Moreira <mateusgabimoreira@gmail.com>"`.
- Ciclo de teste TS: `npx tsc -p tsconfig.server.json && node --test dist/server/<arquivo>.test.js`. Testes de workflow: `node --test scripts/<arquivo>.test.mjs`. Suite completa: `npm test`.
- Commits no padrão do repo (conventional commits, ex.: `fix: ...`, `ci: ...`, `test: ...`).
- Regex de testes sobre YAML usam `\r?\n` (arquivos podem ter CRLF).

## Review Focus

1. **Secret `WIN_CSC_LINK` continua cadastrado no repo com o PFX inválido** → o workflow não pode mais lê-lo; teste do Task 2 proíbe qualquer referência a `secrets.WIN_CSC_LINK`/`WIN_CSC_KEY_PASSWORD`.
2. **Checagem de artefato passar só com `latest.yml`/`builder-debug.yml`** → a checagem do CI deve casar `OpenGrokBot Setup *.exe`, não qualquer arquivo; teste do Task 4 pina isso.
3. **`CSC_LINK` presente no ambiente por outro motivo** → build assinaria sem querer; teste unitário do Task 3 prova `forceCodeSigning: false` sem certificado e `true` com, e o README documenta o auto-detect.
4. **`npm ci --ignore-scripts` não baixa o Electron no postinstall** → electron-builder precisa baixar sozinho; o job `desktop` do Task 4 exercita exatamente esse caminho (o run falho original já provou que o download funciona no runner).
5. **Nome do instalável contém espaços (`OpenGrokBot Setup 0.13.1.exe`)** → aspas/quoting em todos os comandos (checagem do CI, smoke, upload); Tasks 4 e 6 usam caminhos quoted.

---

### Task 1: `author` no package.json

**Files:**
- Modify: `package.json` (após a linha `"description"`)
- Test: `server/desktop-build-config.test.ts`
- Commit também: `docs/superpowers/specs/2026-12-08-mgm-186-build-windows-sem-assinatura-design.md` (spec aprovado, ainda untracked)

**Interfaces:**
- Consumes: nada.
- Produces: `pkg.author` preenchido (consumido pelo electron-builder como metadado/publisher do instalável).

- [ ] **Step 1: Escrever o teste que falha**

Em `server/desktop-build-config.test.ts`, adicionar `author?: string` ao type cast de `pkg` e o teste:

```ts
test('package.json declares an author', () => {
  assert.ok(pkg.author, 'electron-builder warns and package metadata is incomplete without author')
  assert.match(pkg.author!, /<[^>]+@[^>]+>/, 'author must include an email')
})
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx tsc -p tsconfig.server.json && node --test dist/server/desktop-build-config.test.js`
Expected: FAIL — "electron-builder warns and package metadata is incomplete without author".

- [ ] **Step 3: Implementar**

Em `package.json`, após a linha `"description": "..."`, adicionar:

```json
"author": "Mateus Moreira <mateusgabimoreira@gmail.com>",
```

- [ ] **Step 4: Rodar e ver passar**

Run: `npx tsc -p tsconfig.server.json && node --test dist/server/desktop-build-config.test.js`
Expected: PASS (todos os testes do arquivo).

- [ ] **Step 5: Commit**

```bash
git add package.json server/desktop-build-config.test.ts docs/superpowers/specs/2026-12-08-mgm-186-build-windows-sem-assinatura-design.md
git commit -m "fix: declare package author (MGM-186)"
```

---

### Task 2: Release workflow sem certificado + README

**Files:**
- Modify: `.github/workflows/release.yml:62-75` (passo "Verify code-signing secret" + passo "Build signed Windows installer")
- Modify: `README.md:103-124` (seção "### Signing the Windows installer")
- Test: `scripts/release-workflow.test.mjs` (substituir o teste `release workflow signs the Windows installer with repository secrets`)

**Interfaces:**
- Consumes: nada.
- Produces: passo do workflow renomeado para `Build Windows installer`, sem bloco `env` (o Task 4 não depende disso; o README referencia o nome exato do passo).

- [ ] **Step 1: Substituir o teste de assinatura pelo teste sem assinatura**

Em `scripts/release-workflow.test.mjs`, trocar o teste existente por:

```js
test('release workflow builds the Windows installer without code signing', () => {
  assert.doesNotMatch(workflow, /secrets\.WIN_CSC_LINK/, 'job must not depend on a certificate secret (MGM-186)')
  assert.doesNotMatch(workflow, /secrets\.WIN_CSC_KEY_PASSWORD/, 'job must not depend on a certificate password secret')
  assert.doesNotMatch(workflow, /Verify code-signing secret/, 'no signing gate may block the release')
  assert.match(workflow, /- name: Build Windows installer\r?\n\s*run: npm run build:desktop/)
})
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `node --test scripts/release-workflow.test.mjs`
Expected: FAIL — o workflow ainda referencia os secrets.

- [ ] **Step 3: Editar o workflow**

Em `.github/workflows/release.yml`, remover o passo inteiro "Verify code-signing secret" (linhas 62-70) e substituir o passo "Build signed Windows installer" (linhas 71-75) por:

```yaml
      - name: Build Windows installer
        run: npm run build:desktop
```

Nada mais muda no workflow (bump, tag, publish intactos).

- [ ] **Step 4: Reescrever a seção do README**

Substituir `### Signing the Windows installer` (linhas 103-124) por:

````markdown
### Code signing (currently disabled)

Releases are built on GitHub Actions and the Windows installer is **unsigned** by decision (MGM-186): there is no code-signing certificate yet. On first run SmartScreen shows "Unknown publisher" — click **More info → Run anyway**. This is expected until a certificate is purchased (MGM-187).

`desktop/build.cjs` auto-detects a certificate from the environment (`WIN_CSC_LINK`/`CSC_LINK`, password in `WIN_CSC_KEY_PASSWORD`/`CSC_KEY_PASSWORD`). With none set, signing is skipped; with one set, `forceCodeSigning` fails the build instead of shipping a broken signature. The release workflow reads no certificate secret today.

To re-enable signing once a valid certificate exists, add the repository secrets under **Settings → Secrets and variables → Actions**:

| Secret | Value |
| --- | --- |
| `WIN_CSC_LINK` | The code-signing certificate (`.pfx`/`.p12`), base64-encoded — electron-builder also accepts a file path or URL |
| `WIN_CSC_KEY_PASSWORD` | The certificate's private-key password — optional if the `.pfx` has none |

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes(".\cert.pfx")) | Set-Clipboard
```

Then restore the `env` block on the "Build Windows installer" step in `.github/workflows/release.yml`:

```yaml
        env:
          WIN_CSC_LINK: ${{ secrets.WIN_CSC_LINK }}
          WIN_CSC_KEY_PASSWORD: ${{ secrets.WIN_CSC_KEY_PASSWORD }}
```

Verify a signed artifact with:

```powershell
Get-AuthenticodeSignature ".\release\OpenGrokBot Setup <version>.exe" | Select-Object Status, SignerCertificate
```

> SmartScreen needs reputation as well as a signature. An OV certificate removes the "unknown vendor" label but a fresh certificate can still show a warning until the file earns reputation; an **EV** certificate (or Azure Trusted Signing) gets reputation immediately.
````

- [ ] **Step 5: Rodar e ver passar**

Run: `node --test scripts/release-workflow.test.mjs`
Expected: PASS (4 testes).

- [ ] **Step 6: Commit**

```bash
git add .github/workflows/release.yml README.md scripts/release-workflow.test.mjs
git commit -m "fix: release Windows installer without code signing (MGM-186)"
```

---

### Task 3: Config de assinatura testável em runtime

**Files:**
- Modify: `desktop/build.cjs` (comentário linhas 22-27; export + guard no final)
- Test: `server/desktop-build-config.test.ts`

**Interfaces:**
- Consumes: nada.
- Produces: `module.exports = { windowsSigningConfig }` em `desktop/build.cjs`; `windowsSigningConfig()` retorna `{ signAndEditExecutable: true, forceCodeSigning: boolean, signtoolOptions: { signingHashAlgorithms: ['sha256'] } }`. O teste estático existente (`Windows installer is code-signed when a certificate is available`) permanece válido e intacto.

- [ ] **Step 1: Escrever os testes que falham**

Em `server/desktop-build-config.test.ts`, adicionar no topo:

```ts
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
```

E os testes (restaurar as 4 variáveis de ambiente no `finally` de cada um):

```ts
const signingEnvKeys = ['WIN_CSC_LINK', 'CSC_LINK', 'WIN_CSC_KEY_PASSWORD', 'CSC_KEY_PASSWORD'] as const
function withSigningEnv<T>(vars: Record<string, string | undefined>, fn: () => T): T {
  const saved = Object.fromEntries(signingEnvKeys.map((k) => [k, process.env[k]]))
  for (const k of signingEnvKeys) delete process.env[k]
  Object.assign(process.env, vars)
  try { return fn() } finally {
    for (const k of signingEnvKeys) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
  }
}
const { windowsSigningConfig } = require(path.join(root, 'desktop/build.cjs')) as {
  windowsSigningConfig: () => { forceCodeSigning: boolean; signtoolOptions: { signingHashAlgorithms: string[] } }
}

test('without a certificate the build does not force code signing', () => {
  withSigningEnv({}, () => {
    const cfg = windowsSigningConfig()
    assert.equal(cfg.forceCodeSigning, false)
    assert.deepEqual(cfg.signtoolOptions.signingHashAlgorithms, ['sha256'])
  })
})

test('a certificate in the environment enables signing (plug-ready for MGM-187)', () => {
  withSigningEnv({ WIN_CSC_LINK: 'dGVzdA==' }, () => {
    assert.equal(windowsSigningConfig().forceCodeSigning, true)
  })
  withSigningEnv({ CSC_LINK: 'dGVzdA==' }, () => {
    assert.equal(windowsSigningConfig().forceCodeSigning, true)
  })
})
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx tsc -p tsconfig.server.json && node --test dist/server/desktop-build-config.test.js`
Expected: FAIL — `windowsSigningConfig is not a function` (módulo não exporta nada).

- [ ] **Step 3: Implementar em `desktop/build.cjs`**

1. Atualizar o comentário das linhas 22-27 para: o CI **não** fornece certificado hoje (MGM-186), o instalável sai sem assinatura por decisão; o auto-detect permanece para plugar o certificado do MGM-187 sem mexer no resto do pipeline; `forceCodeSigning` continua derrubando certificado inválido em vez de publicar assinatura quebrada.
2. Trocar o final do arquivo por:

```js
module.exports = { windowsSigningConfig };

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
```

- [ ] **Step 4: Rodar e ver passar**

Run: `npx tsc -p tsconfig.server.json && node --test dist/server/desktop-build-config.test.js`
Expected: PASS (todos, incluindo os estáticos existentes).

- [ ] **Step 5: Commit**

```bash
git add desktop/build.cjs server/desktop-build-config.test.ts
git commit -m "test: pin unsigned-by-default Windows signing config (MGM-186)"
```

---

### Task 4: Job `desktop` no CI (build de verdade)

**Files:**
- Create: `scripts/ci-workflow.test.mjs`
- Modify: `.github/workflows/ci.yml` (novo job após `check`)

**Interfaces:**
- Consumes: script `build:desktop` existente (`npm run build && node desktop/build.cjs`), que gera `release/OpenGrokBot Setup <version>.exe`.
- Produces: job `desktop` no CI; `npm test` passa a incluir `scripts/ci-workflow.test.mjs` automaticamente (glob `scripts/*.test.mjs`).

- [ ] **Step 1: Escrever o teste que falha**

Criar `scripts/ci-workflow.test.mjs`:

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8')

test('CI builds the Windows installer for real', () => {
  assert.match(workflow, /desktop:\s*\r?\n\s*runs-on: windows-latest/)
  assert.match(workflow, /run: npm run build:desktop/)
})

test('CI artifact check targets the installer, not any release file', () => {
  assert.match(workflow, /OpenGrokBot Setup \*\.exe/, 'latest.yml alone must not pass the check')
})
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `node --test scripts/ci-workflow.test.mjs`
Expected: FAIL — ci.yml não tem job `desktop`.

- [ ] **Step 3: Adicionar o job ao `ci.yml`**

Após o job `check`:

```yaml
  desktop:
    runs-on: windows-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v7
        with:
          node-version: 22
          cache: npm
      - run: npm ci --ignore-scripts
      - run: npm run build:desktop
      - name: Verify installer artifact
        shell: bash
        run: test -n "$(find release -maxdepth 1 -name 'OpenGrokBot Setup *.exe')"
```

- [ ] **Step 4: Rodar e ver passar**

Run: `node --test scripts/ci-workflow.test.mjs`
Expected: PASS (2 testes).

- [ ] **Step 5: Commit**

```bash
git add .github/workflows/ci.yml scripts/ci-workflow.test.mjs
git commit -m "ci: build Windows installer on every PR (MGM-186)"
```

---

### Task 5: Verificação local completa

**Files:** nenhum (verificação; gerar log verde em `C:\Users\Mateus\AppData\Local\Temp\opencode\mgm-186-build-green.log`).

**Interfaces:**
- Consumes: Tasks 1-4 commitados.
- Produces: log verde + artefato `release/OpenGrokBot Setup 0.13.1.exe` para o smoke (Task 6) e anexos do card (Task 7).

- [ ] **Step 1: Suite completa**

Run: `npm test`
Expected: PASS, incluindo `desktop-build-config`, `release-workflow` e `ci-workflow`.

- [ ] **Step 2: Build verde com log capturado**

Run (PowerShell): `npm run build:desktop *>&1 | Tee-Object -FilePath C:\Users\Mateus\AppData\Local\Temp\opencode\mgm-186-build-green.log`
Expected: saída termina com `artifact: ...\release\OpenGrokBot Setup 0.13.1.exe`; linhas "Windows code signing: disabled" e "signing is skipped"; sem aviso de `author`.

- [ ] **Step 3: Confirmar artefato não assinado**

Run: `Get-AuthenticodeSignature ".\release\OpenGrokBot Setup 0.13.1.exe" | Select-Object Status`
Expected: `NotSigned`.

---

### Task 6: Smoke do instalável

**Files:** nenhum (instalação + GUI; registrar resultado para o comentário do Task 7).

**Interfaces:**
- Consumes: artefato do Task 5.
- Produces: resultado do smoke (abrir, listar conversas, enviar mensagem, trocar de aba) + observação do aviso do Windows.

- [ ] **Step 1: Instalar**

Executar `& ".\release\OpenGrokBot Setup 0.13.1.exe"` (instalador oneClick; pode rodar interativo via `orca computer` para observar o SmartScreen → **More info → Run anyway**, ou `/S` para silencioso). Se observar o aviso, registrar o texto exato para o card.

- [ ] **Step 2: Smoke via GUI**

Usar o skill `orca-computer-use` na janela do OpenGrokBot instalado: (a) app abre; (b) lista de conversas visível; (c) enviar uma mensagem e verificar que é processada (se nenhum provedor estiver logado nesta máquina, registrar a limitação explicitamente); (d) trocar de aba e voltar.

- [ ] **Step 3: Registrar**

Anotar resultado de cada item (pass/fail + evidência) para o comentário de conclusão do Task 7. Nenhum commit.

---

### Task 7: PR + fechamento no Linear

**Files:** nenhum (gh + orca linear).

**Interfaces:**
- Consumes: branch com Tasks 1-4, logs `mgm-186-ci-failure.log` e `mgm-186-build-green.log` (temp), resultado do smoke.
- Produces: PR aberto, card com anexos + comentário de conclusão + estado review.

- [ ] **Step 1: Push e PR**

```bash
git push -u origin mateusgabimoreira/mgm-186-bug-geracao-de-build-do-ogb-esta
gh pr create --title "fix: build do Windows volta a sair sem assinatura (MGM-186)" --body "<causa raiz, correção, verificação: build local verde, smoke, CI desktop job; link do run falho 47481728793>"
```

- [ ] **Step 2: Logs como gist anexável**

Run: `gh gist create C:\Users\Mateus\AppData\Local\Temp\opencode\mgm-186-ci-failure.log C:\Users\Mateus\AppData\Local\Temp\opencode\mgm-186-build-green.log --desc "MGM-186: log do CI falho (assinatura) e log do build verde sem assinatura"`
Guardar a URL.

- [ ] **Step 3: Anexos no card**

```bash
orca linear attach --current --url <url-do-pr> --title "PR/MR link" --json
orca linear attach --current --url <url-do-gist> --title "Logs: CI falho + build verde" --json
```

- [ ] **Step 4: Comentário de conclusão (um só, via stdin)**

`orca linear comment add --current --body-file - --json` com: causa raiz (PFX do secret sem `ExtKeyUsageCodeSigning` + `forceCodeSigning`), correção (workflow sem leitura de certificado; auto-detect preservado para MGM-187), comando de verificação (`npm run build:desktop`), aviso do SmartScreen esperado na primeira execução ("Unknown publisher" → More info → Run anyway), resultado do smoke, links do PR e dos logs.

- [ ] **Step 5: Mover para review**

Run: `orca linear status set --current --to "In Review" --json`
Se `linear_invalid_state`: escolher o único estado com "review" no nome e type `started`; se ambíguo, deixar como está e dizer no comentário.
