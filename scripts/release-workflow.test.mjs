import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const workflow = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8')

test('release workflow serializes runs', () => {
  assert.match(workflow, /concurrency:\s*\r?\n\s*group: release\s*\r?\n\s*cancel-in-progress: false/)
})

test('release workflow always syncs the lockfile', () => {
  assert.match(workflow, /npm version "\$VERSION" --no-git-tag-version --allow-same-version/)
})

test('release workflow signs the Windows installer with repository secrets', () => {
  assert.match(workflow, /WIN_CSC_LINK:\s*\$\{\{\s*secrets\.WIN_CSC_LINK\s*\}\}/)
  assert.match(workflow, /WIN_CSC_KEY_PASSWORD:\s*\$\{\{\s*secrets\.WIN_CSC_KEY_PASSWORD\s*\}\}/)
  assert.match(workflow, /WIN_CSC_LINK secret is required to sign the Windows installer/, 'missing certificate must fail before publishing')
  assert.match(workflow, /Build signed Windows installer/)
})
