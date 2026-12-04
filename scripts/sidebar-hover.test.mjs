import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

test('sidebar rows blur siblings when one is hovered or keyboard-focused', async () => {
  const css = await readFile(new URL('../client/src/styles.css', import.meta.url), 'utf8')

  assert.match(css, /\.conversation-list:has\(\.conversation:hover\)[\s\S]*\.conversation:not\(:hover\)/)
  assert.match(css, /\.conversation-list:has\(\.conversation:focus-visible\)[\s\S]*\.conversation:not\(:focus-visible\)/)
  assert.match(css, /filter:\s*blur\(1\.25px\)/)
})
