/// <reference types="node" />
import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Conversation, Team } from '../../../shared/types'
import { personFor } from '../people'
import type { Theme } from '../theme'
import { Sidebar, SidebarUser } from './Sidebar'

const LONG_NAME = 'Mateus Gabriel Moreira da Silva e Souza Albuquerque'
const LONG_COMPANY = 'International Consulting Group of Very Long Company Names Ltda'

const team = {
  company: LONG_COMPANY,
  owner: { id: 'user', name: LONG_NAME, title: 'Founder' },
  agents: [{ id: 'ana', name: 'Ana', role: 'Engineer', color: '#2f7ef5', shape: 'blob', muted: false }],
} as unknown as Team

const dm: Conversation = {
  id: 'dm-ana',
  kind: 'dm',
  name: '',
  memberIds: ['user', 'ana'],
  messages: [{ id: 'm1', conversationId: 'dm-ana', authorId: 'ana', text: 'Tudo pronto por aqui.', createdAt: 1700000000000, status: 'done' }],
  sessions: {},
}

function renderSidebar(theme: Theme): string {
  return renderToStaticMarkup(
    createElement(Sidebar, {
      team,
      conversations: [dm],
      activeId: 'dm-ana',
      busy: new Set<string>(),
      working: new Map(),
      approvals: [],
      readTick: 0,
      tasks: [],
      onSelect: () => {},
      onMenu: () => {},
      onSettings: () => {},
      onNewChat: () => {},
      onSearch: () => {},
      onOpenTask: () => {},
      theme,
      onToggleTheme: () => {},
    }),
  )
}

/** Everything after the footer's opening tag; the footer is the sidebar's last block. */
function footerOf(html: string): string {
  const parts = html.split('class="sidebar-bottom"')
  assert.equal(parts.length, 2, 'expected exactly one sidebar footer')
  return parts[1] ?? ''
}

test('the user footer is a conversation-style item: avatar plus two truncating lines', () => {
  const footer = footerOf(renderSidebar('dark'))
  assert.match(footer, /<button type="button" class="conversation sidebar-user"/)
  assert.match(footer, /class="conversation-avatar"/)
  assert.match(footer, /class="conversation-body"/)
  assert.match(footer, /class="conversation-title"/)
  assert.match(footer, /class="conversation-preview"/)
  assert.ok(footer.includes(LONG_NAME), 'the full name renders; CSS truncates it')
  assert.ok(footer.includes(LONG_COMPANY), 'the company subtitle renders on the second line')
})

test('the footer avatar matches the DM conversation avatar size', () => {
  const html = renderSidebar('dark')
  const footer = footerOf(html)
  assert.match(footer, /class="avatar avatar-owner"/)
  assert.match(footer, /width:44px;height:44px/)
  assert.match(html, /<svg class="avatar" width="44" height="44"/)
})

test('long names render identically in both themes, with colors only from tokens', () => {
  const dark = footerOf(renderSidebar('dark'))
  const light = footerOf(renderSidebar('light'))
  assert.equal(light, dark, 'theme switches tokens, not footer markup')
  assert.doesNotMatch(dark, /#[0-9a-fA-F]{3,8}\b/, 'no raw hex colors in the footer')
  assert.doesNotMatch(dark, /rgb\(/, 'no raw rgb colors in the footer')
  assert.doesNotMatch(dark, /style="[^"]*(color|background)/, 'no inline colors in the footer')
})

test('the footer sits outside the conversation list, not as one of its rows', () => {
  const html = renderSidebar('dark')
  const nav = html.indexOf('class="conversation-list"')
  const navEnd = html.indexOf('</nav>')
  const user = html.indexOf('sidebar-user')
  assert.ok(nav >= 0 && navEnd > nav, 'expected a conversation list')
  assert.ok(user > navEnd, 'the user footer must be a sibling of the list, not a row inside it')
})

test('clicking the user area still triggers the settings handler it is given', () => {
  let clicked = 0
  // SidebarUser is pure (no hooks), so calling it returns the button element directly.
  const button = SidebarUser({ owner: personFor(team, 'user'), company: team.company, onClick: () => clicked++ }) as ReactElement<{
    className?: string
    onClick?: () => void
  }>
  assert.equal(button.props.className, 'conversation sidebar-user')
  button.props.onClick?.()
  assert.equal(clicked, 1)
})
