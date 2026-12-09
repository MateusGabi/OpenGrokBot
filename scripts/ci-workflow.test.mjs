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
