import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

test('sidebar hover leaves the other conversations sharp (MGM-237)', async () => {
  const css = await readFile(new URL('../client/src/styles.css', import.meta.url), 'utf8')

  assert.doesNotMatch(css, /filter:\s*blur\(/, 'hover must not blur conversation rows')
  assert.doesNotMatch(
    css,
    /\.conversation-list:has\(\.conversation:(?:hover|focus-visible)\)/,
    'hover or focus must not target the sibling rows',
  )
  assert.doesNotMatch(css, /\.conversation\s*\{[^}]*\bfilter\b/, 'no stale filter transition remains on conversation rows')
  assert.match(css, /\.conversation:hover\s*\{[^}]*background:\s*var\(--bg-hover\)/, 'the hovered row keeps its background highlight')
  assert.match(
    css,
    /@media \(hover: hover\)\s*\{[\s\S]*?\.conversation:hover \.avatar-eyes\s*\{[^}]*transform:\s*translate\(/,
    'the avatar keeps looking toward the pointer',
  )
})
