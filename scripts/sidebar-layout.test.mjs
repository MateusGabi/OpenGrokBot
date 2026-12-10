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

test('block headings do not scale on hover either, keeping the list free of horizontal overflow', () => {
  assert.doesNotMatch(styles, /\.section-toggle:hover\s*\{[^}]*\btransform\s*:/, 'Hover scaling creates horizontal overflow')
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

test('sidebar footer is separated by the same hairline as other column footers', () => {
  const bottom = rule('.sidebar-bottom')
  assert.match(bottom, /border-top:\s*1px solid var\(--border\)/, 'footer needs the token hairline')
  assert.match(bottom, /padding-top:\s*8px/, 'footer spacing follows the 8pt grid, like .offices-footer')
  assert.doesNotMatch(bottom, /#[0-9a-fA-F]{3,8}\b|rgb\(/, 'footer colors come from tokens only')
})

test('hover blur stays scoped to the conversation list, never the footer (MGM-156)', () => {
  assert.match(
    styles,
    /\.conversation-list:has\(\.conversation:hover\)\s+\.conversation:not\(:hover\)/,
    'blur must only apply to rows inside the conversation list',
  )
  assert.doesNotMatch(styles, /\.sidebar-user[^{]*\{[^}]*blur/, 'the user footer must not be blurred')
  assert.doesNotMatch(styles, /\.sidebar:has\([^{]*\{[^}]*blur/, 'hovering the footer must not blur the list')
})
