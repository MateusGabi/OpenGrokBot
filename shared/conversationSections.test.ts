import assert from 'node:assert/strict'
import { test } from 'node:test'
import { channelName, sectionOf, splitIntoSections } from './conversationSections.js'
import type { Conversation } from './types.js'

function chat(id: string, kind: 'dm' | 'group', bots: string[]): Conversation {
  return { id, kind, name: id, memberIds: ['user', ...bots], messages: [], sessions: {} }
}

test('a conversation with one bot is a direct chat', () => {
  assert.equal(sectionOf(chat('dm-ana', 'dm', ['ana'])), 'directs')
})

test('a conversation with two or more bots is a group', () => {
  assert.equal(sectionOf(chat('g-dev', 'group', ['ana', 'bo'])), 'groups')
  assert.equal(sectionOf(chat('group', 'group', ['ana', 'bo', 'cia'])), 'groups')
})

test('the bot count decides the block, not the kind saved with the conversation', () => {
  // A "group" edited down to a single member reads as a direct chat...
  assert.equal(sectionOf(chat('g-solo', 'group', ['ana'])), 'directs')
  // ...and a "dm" that gained a second bot reads as a group.
  assert.equal(sectionOf(chat('dm-duo', 'dm', ['ana', 'bo'])), 'groups')
})

test('the same bot listed twice is still one bot', () => {
  assert.equal(sectionOf(chat('g-twice', 'group', ['ana', 'ana'])), 'directs')
})

test('a group left with no bots is not a direct chat', () => {
  assert.equal(sectionOf(chat('g-empty', 'group', [])), 'groups')
})

test('a group name reads like a channel: "#" plus a hyphenated lowercase slug', () => {
  assert.equal(channelName('Launch room'), '#launch-room')
  assert.equal(channelName('  Product   war room '), '#product-war-room')
  assert.equal(channelName('Team'), '#team')
})

test('conversations split into both blocks without losing or repeating any', () => {
  const dmBo = chat('dm-bo', 'dm', ['bo'])
  const gLaunch = chat('g-launch', 'group', ['ana', 'bo'])
  const dmAna = chat('dm-ana', 'dm', ['ana'])
  const gQuiet = chat('g-quiet', 'group', ['bo', 'cia'])

  const sections = splitIntoSections([dmBo, gLaunch, dmAna, gQuiet])

  assert.deepEqual(sections.directs.map((c) => c.id), ['dm-bo', 'dm-ana'], 'each block keeps the order it is given')
  assert.deepEqual(sections.groups.map((c) => c.id), ['g-launch', 'g-quiet'])
})
