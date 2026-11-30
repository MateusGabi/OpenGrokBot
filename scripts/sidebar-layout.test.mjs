import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const styles = readFileSync(new URL('../client/src/styles.css', import.meta.url), 'utf8')

function rule(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = styles.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))
  assert.ok(match, `Missing CSS rule: ${selector}`)
  return match[1]
}

test('conversation hover does not scale rows beyond the sidebar scrollport', () => {
  assert.doesNotMatch(styles, /\.conversation:hover\s*\{[^}]*\btransform\s*:/, 'Hover scaling creates horizontal overflow')
})

test('conversation list clips horizontal overflow while retaining vertical scrolling', () => {
  const list = rule('.conversation-list')
  assert.match(list, /overflow-y:\s*auto/)
  assert.match(list, /overflow-x:\s*hidden/)
})

test('long conversation titles and previews can shrink and truncate', () => {
  for (const selector of ['.conversation-title', '.conversation-preview']) {
    const text = rule(selector)
    assert.match(text, /min-width:\s*0/, `${selector} must be allowed to shrink`)
    assert.match(text, /overflow:\s*hidden/, `${selector} must clip overflow`)
    assert.match(text, /text-overflow:\s*ellipsis/, `${selector} must show truncation`)
  }
})
