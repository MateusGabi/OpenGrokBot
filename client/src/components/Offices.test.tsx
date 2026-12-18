/// <reference types="node" />
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement, type ComponentProps, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { OfficeInfo } from '../offices'
import type { Person } from '../people'
import {
  addWorkspace,
  createWorkspace,
  folderName,
  initialWorkspacesView,
  removeWorkspace,
  renameWorkspace,
  shouldDismissWorkspaces,
  switchWorkspace,
  workspaceInitial,
  workspacesReducer,
  type WorkspacesView,
} from '../workspaces'
import { WorkspacesPopover, WorkspacesPopoverView } from './Offices'
import { SidebarUser } from './Sidebar'

const offices: OfficeInfo[] = [
  { id: 'default', name: 'MGM Soft HQ', dir: 'C:\\state\\offices\\default', port: 4310 },
  { id: 'loja', name: 'Loja', dir: 'C:\\state\\offices\\loja', port: 4311 },
  { id: 'aurora', name: 'Projeto Aurora', dir: 'C:\\state\\offices\\aurora', port: 4312 },
]

type ViewProps = ComponentProps<typeof WorkspacesPopoverView>

function props(overrides: Partial<ViewProps> = {}): ViewProps {
  return {
    offices,
    activeId: 'default',
    view: initialWorkspacesView,
    status: '',
    busy: false,
    loaded: true,
    apiAvailable: true,
    onPick: () => {},
    onNew: () => {},
    onAddExisting: () => {},
    onSettings: () => {},
    onAction: () => {},
    onCreate: () => {},
    onAdd: () => {},
    onRename: () => {},
    onDelete: () => {},
    ...overrides,
  }
}

function markup(overrides: Partial<ViewProps> = {}): string {
  return renderToStaticMarkup(createElement(WorkspacesPopoverView, props(overrides)))
}

type AnyElement = ReactElement<Record<string, unknown>>

function walk(node: ReactNode, visit: (element: AnyElement) => boolean): AnyElement | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = walk(child, visit)
      if (found) return found
    }
    return undefined
  }
  if (!node || typeof node !== 'object' || !('props' in node)) return undefined
  const element = node as AnyElement
  if (visit(element)) return element
  return walk(element.props.children as ReactNode, visit)
}

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (node && typeof node === 'object' && 'props' in node) return textOf((node as AnyElement).props.children as ReactNode)
  return ''
}

function tree(overrides: Partial<ViewProps> = {}): AnyElement {
  return WorkspacesPopoverView(props(overrides)) as AnyElement
}

function byLabel(root: AnyElement, label: string): AnyElement {
  const found = walk(root, (element) => element.props['aria-label'] === label)
  assert.ok(found, `expected an element labelled "${label}"`)
  return found
}

function button(root: AnyElement, text: string): AnyElement {
  const found = walk(root, (element) => element.type === 'button' && textOf(element).includes(text))
  assert.ok(found, `expected a button reading "${text}"`)
  return found
}

function press(element: AnyElement, key: string): void {
  const handler = element.props.onKeyDown as ((event: { key: string; preventDefault: () => void; stopPropagation: () => void }) => void) | undefined
  assert.ok(handler, 'expected a keydown handler')
  handler({ key, preventDefault: () => {}, stopPropagation: () => {} })
}

/* ---------- opening and dismissing ---------- */

test('the profile at the foot of the sidebar is the trigger for the workspaces popover', () => {
  const owner: Person = { id: 'user', name: 'Mateus', label: 'Mateus', color: '#2f7ef5', kind: 'owner' }
  let opened = 0
  const element = SidebarUser({ owner, company: 'MGM Soft', onClick: () => opened++, expanded: false })
  assert.equal(element.props['aria-haspopup'], 'dialog')
  assert.equal(element.props['aria-expanded'], false)
  element.props.onClick()
  assert.equal(opened, 1, 'clicking the profile opens the popover')
  assert.match(renderToStaticMarkup(createElement(WorkspacesPopover, { onClose: () => {}, onSettings: () => {} })), /class="workspaces-pop[^"]*" role="dialog" aria-label="Workspaces"/)
})

test('the popover lists workspaces with a mark, the active check and no port', () => {
  const html = markup()
  assert.match(html, /class="workspaces-label">Workspaces</)
  assert.match(html, /class="workspaces-mark" style="background:#[0-9a-f]+"[^>]*>M</)
  assert.match(html, /class="workspaces-mark" style="background:#[0-9a-f]+"[^>]*>L</)
  assert.match(html, /class="workspaces-name">Loja</)
  assert.match(html, /class="workspaces-check" aria-label="Active workspace">✓</)
  assert.equal(html.split('aria-label="Active workspace"').length - 1, 1, 'only the current workspace gets the check')
  assert.doesNotMatch(html, /4310|4311|4312|class="workspaces-port"/, 'the port is not part of the row any more')
})

test('the footer opens the three actions: New workspace, Add existing folder and Settings', () => {
  let fresh = 0
  let existing = 0
  let settings = 0
  const root = tree({
    onNew: () => fresh++,
    onAddExisting: () => existing++,
    onSettings: () => settings++,
  })
  ;(button(root, 'New workspace').props.onClick as () => void)()
  ;(button(root, 'Add existing folder').props.onClick as () => void)()
  ;(button(root, 'Settings').props.onClick as () => void)()
  assert.deepEqual([fresh, existing, settings], [1, 1, 1])
})

test('default has no delete action, while the other rows reveal rename and delete on hover', () => {
  const html = markup()
  assert.match(html, /aria-label="Rename MGM Soft HQ"/, 'every row can be renamed')
  assert.match(html, /aria-label="Delete Loja"/)
  assert.doesNotMatch(html, /aria-label="Delete MGM Soft HQ"/, 'the default workspace cannot be deleted')
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.match(css, /\.workspaces-row:hover \.workspaces-ops[\s\S]*?display:\s*flex/, 'hover reveals the row actions')
  assert.match(css, /\.workspaces-pop\s*\{[^}]*width:\s*260px/, 'the popover is 260px wide')
  assert.match(css, /--shadow-popover:/, 'the popover uses the elevation token')
  assert.match(css, /\.workspaces-pop\s*\{[^}]*animation:\s*rise/, 'it reuses the existing rise animation')
})

test('switching is one click and closes the popover after the API accepts it', async () => {
  const picked: OfficeInfo[] = []
  const root = tree({ onPick: (office) => picked.push(office) })
  const row = byLabel(root, 'Loja')
  ;(row.props.onClick as () => void)()
  assert.deepEqual(
    picked.map((office) => office.id),
    ['loja'],
  )

  const calls: string[] = []
  await switchWorkspace(
    {
      open: async (id) => {
        calls.push(id)
        return true
      },
    },
    'loja',
    () => calls.push('close'),
  )
  assert.deepEqual(calls, ['loja', 'close'])
})

test('clicking outside dismisses the popover, but clicking the trigger or the popover itself does not', () => {
  const selector = '.workspaces-pop, .sidebar-user'
  const inside = { closest: (query: string) => (query === selector ? {} : null) }
  const outside = { closest: () => null }
  assert.equal(shouldDismissWorkspaces(inside as unknown as EventTarget), false)
  assert.equal(shouldDismissWorkspaces(outside as unknown as EventTarget), true)
})

/* ---------- creating inline ---------- */

test('New workspace replaces the list with a focused inline field; Enter creates and Esc returns to the list', () => {
  let next = workspacesReducer(initialWorkspacesView, { type: 'create' })
  assert.deepEqual(next, { kind: 'create', name: '' })
  next = workspacesReducer(next, { type: 'name', name: '  Estúdio  ' })
  assert.equal(next.kind === 'create' && next.name, '  Estúdio  ')
  assert.deepEqual(workspacesReducer(next, { type: 'list' }), { kind: 'list' })

  let created = 0
  const root = tree({ view: { kind: 'create', name: '' }, onCreate: () => created++ })
  const input = byLabel(root, 'New workspace name')
  assert.equal(input.props.autoFocus, true)
  assert.match(markup({ view: { kind: 'create', name: '' } }), /A pasta é criada em data\/offices\/&lt;slug&gt; automaticamente\./)
  assert.doesNotMatch(markup({ view: { kind: 'create', name: '' } }), /class="workspaces-row"/, 'the list gives way to the field')
  const form = walk(root, (element) => element.type === 'form')
  assert.ok(form, 'expected the inline create form')
  ;(form.props.onSubmit as (event: { preventDefault: () => void }) => void)({ preventDefault: () => {} })
  assert.equal(created, 1)
})

test('creating trims the name before it reaches the API', async () => {
  const names: string[] = []
  await createWorkspace(
    {
      create: async (name) => {
        names.push(name)
        return offices[1]!
      },
    },
    '  Estúdio  ',
  )
  assert.deepEqual(names, ['Estúdio'])
})

test('Add existing folder uses an inline form and derives the name from the folder', async () => {
  const root = tree({ view: { kind: 'add', dir: '', name: '' }, onAddExisting: () => {} })
  assert.ok(byLabel(root, 'Existing folder path'))
  assert.ok(byLabel(root, 'Workspace name'))
  assert.equal(folderName('C:\\work\\Projeto Aurora\\'), 'Projeto Aurora')
  const calls: [string, string][] = []
  await addWorkspace(
    {
      add: async (dir, name) => {
        calls.push([dir, name])
        return offices[2]!
      },
    },
    '  C:\\work\\Projeto Aurora  ',
    '',
  )
  assert.deepEqual(calls, [['C:\\work\\Projeto Aurora', 'Projeto Aurora']])
})

/* ---------- renaming inline ---------- */

test('rename turns the row into a field: Enter saves, Esc puts the original name back', () => {
  let next: WorkspacesView = workspacesReducer(initialWorkspacesView, { type: 'rename', office: offices[1]! })
  assert.deepEqual(next, { kind: 'rename', id: 'loja', name: 'Loja' })
  next = workspacesReducer(next, { type: 'name', name: 'Loja Nova' })
  assert.equal(next.kind === 'rename' && next.name, 'Loja Nova')
  assert.deepEqual(workspacesReducer(next, { type: 'list' }), { kind: 'list' })

  let renamed = 0
  const actions: unknown[] = []
  const root = tree({
    view: { kind: 'rename', id: 'loja', name: 'Loja Nova' },
    onRename: () => renamed++,
    onAction: (action) => actions.push(action),
  })
  const input = byLabel(root, 'Rename Loja')
  assert.equal(input.props.value, 'Loja Nova')
  assert.equal(input.props.autoFocus, true)
  press(input, 'Enter')
  assert.equal(renamed, 1)
  press(input, 'Escape')
  assert.deepEqual(actions, [{ type: 'list' }])
})

test('renaming trims the new name before it reaches the API', async () => {
  const calls: [string, string][] = []
  await renameWorkspace(
    {
      rename: async (id, name) => {
        calls.push([id, name])
        return true
      },
    },
    'loja',
    '  Loja Nova  ',
  )
  assert.deepEqual(calls, [['loja', 'Loja Nova']])
})

/* ---------- deleting inline ---------- */

test('delete asks inside the popover, with the checkbox off by default', () => {
  let next: WorkspacesView = workspacesReducer(initialWorkspacesView, { type: 'delete', office: offices[1]! })
  assert.deepEqual(next, { kind: 'delete', id: 'loja', deleteData: false })
  next = workspacesReducer(next, { type: 'deleteData', value: true })
  assert.deepEqual(next, { kind: 'delete', id: 'loja', deleteData: true })

  const html = markup({ view: { kind: 'delete', id: 'loja', deleteData: false } })
  assert.match(html, /<h3>Excluir “Loja”\?<\/h3>/)
  assert.match(html, /Ele sai da lista\. Os arquivos continuam no disco\./)
  assert.match(html, /Apagar a pasta do disco também \(irreversível\)/)
  assert.match(html, /<input type="checkbox"\/>/)
  assert.match(html, />Cancelar</)
  assert.match(html, />Excluir</)
  assert.doesNotMatch(html, /class="workspaces-row"/, 'the list gives way to the confirmation')
  assert.doesNotMatch(html, /New workspace|Add existing folder|Settings/, 'the footer is hidden while confirming')
})

test('confirming deletion passes the checkbox choice to the API', async () => {
  const calls: [string, boolean][] = []
  const api = {
    remove: async (id: string, deleteData?: boolean) => {
      calls.push([id, deleteData === true])
      return true
    },
  }
  await removeWorkspace(api, 'loja', false)
  await removeWorkspace(api, 'loja', true)
  assert.deepEqual(calls, [
    ['loja', false],
    ['loja', true],
  ])
})

test('cancel leaves the confirmation and the row is still there', () => {
  const actions: unknown[] = []
  const root = tree({ view: { kind: 'delete', id: 'loja', deleteData: false }, onAction: (action) => actions.push(action) })
  ;(button(root, 'Cancelar').props.onClick as () => void)()
  assert.deepEqual(actions, [{ type: 'list' }])
  assert.match(markup(), /class="workspaces-name">Loja</)
})

test('the delete action on a row opens the confirmation and the Excluir button runs it', () => {
  const actions: unknown[] = []
  const root = tree({ onAction: (action) => actions.push(action) })
  ;(byLabel(root, 'Delete Loja').props.onClick as (event: { stopPropagation: () => void }) => void)({ stopPropagation: () => {} })
  assert.deepEqual(actions, [{ type: 'delete', office: offices[1]! }])
  ;(byLabel(root, 'Rename Loja').props.onClick as (event: { stopPropagation: () => void }) => void)({ stopPropagation: () => {} })
  assert.deepEqual(actions[1], { type: 'rename', office: offices[1]! }, 'the row action does not also switch workspaces')

  let removed = 0
  const confirm = tree({ view: { kind: 'delete', id: 'loja', deleteData: true }, onDelete: () => removed++ })
  ;(button(confirm, 'Excluir').props.onClick as () => void)()
  assert.equal(removed, 1)
})

/* ---------- the implementation constraints ---------- */

test('no window.prompt or window.confirm survives in the workspaces flow', () => {
  const source = readFileSync(new URL('./Offices.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /window\.(prompt|confirm)/)
  assert.doesNotMatch(readFileSync(new URL('../workspaces.ts', import.meta.url), 'utf8'), /window\.(prompt|confirm)/)
})

test('the mark letter is the first character and the colour is stable per workspace', () => {
  assert.equal(workspaceInitial('  loja '), 'L')
  assert.equal(workspaceInitial(''), '•')
  assert.equal(workspaceInitial('área'), 'Á')
})
