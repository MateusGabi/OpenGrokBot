/// <reference types="node" />
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Attachment } from '../../../shared/types'
import { FileCard } from './Preview'

const features = readFileSync(new URL('../features.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const settings = readFileSync(new URL('../settings.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n')

/** The body of a top-level rule, located by its full selector. */
function rule(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`)
  assert.notEqual(start, -1, `missing rule "${selector}"`)
  const end = css.indexOf('\n}', start)
  assert.notEqual(end, -1, `unterminated rule "${selector}"`)
  return css.slice(start, end)
}

/* MGM-239: expanding a card or the preview panel used to animate `width`, which reflowed
   the chat on every frame. The expansion now interpolates a grid track instead. */

test('the file card grows through a grid track, never an animated width', () => {
  const card = rule(features, '.file-card')
  assert.doesNotMatch(card, /transition:[^;]*\bwidth\b/)
  assert.match(card, /grid-template-columns:\s*minmax\(0, 340px\)/)
  assert.match(card, /transition:\s*grid-template-columns 0\.25s/)
  assert.match(rule(features, '.file-card.is-expanded'), /grid-template-columns:\s*minmax\(0, 760px\)/)
})

test('the preview panel grows through a grid track, never an animated width', () => {
  const panel = rule(features, '.preview')
  assert.doesNotMatch(panel, /transition:[^;]*\bwidth\b/)
  assert.match(panel, /grid-template-columns:\s*minmax\(0, 320px\)/)
  assert.match(panel, /transition:\s*grid-template-columns 0\.25s/)
  assert.match(rule(features, '.preview.is-expanded'), /grid-template-columns:\s*minmax\(0, 760px\)/)
})

test('the settings progress bar keeps its width animation', () => {
  assert.match(rule(settings, '.bar-fill'), /transition:\s*width 0\.4s/)
})

test('a file card is collapsed by default and carries the grid shell', () => {
  const a: Attachment = { name: 'shot.png', path: 'C:\\tmp\\shot.png', mime: 'image/png', size: 10 }
  const html = renderToStaticMarkup(createElement(FileCard, { a }))
  assert.match(html, /class="file-card is-image"/)
  assert.doesNotMatch(html, /is-expanded/)
  assert.match(html, /class="file-body"/)
})
