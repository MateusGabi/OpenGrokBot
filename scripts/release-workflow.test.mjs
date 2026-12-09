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

test('release workflow builds the Windows installer without code signing', () => {
  assert.doesNotMatch(workflow, /secrets\.WIN_CSC_LINK/, 'job must not depend on a certificate secret (MGM-186)')
  assert.doesNotMatch(workflow, /secrets\.WIN_CSC_KEY_PASSWORD/, 'job must not depend on a certificate password secret')
  assert.doesNotMatch(workflow, /Verify code-signing secret/, 'no signing gate may block the release')
  assert.match(workflow, /- name: Build Windows installer\r?\n\s*run: npm run build:desktop/)
})
