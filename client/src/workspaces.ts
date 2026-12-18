import type { OfficeInfo, OfficesApi } from './offices'

/** The small inline flows the workspaces popover can show. */
export type WorkspacesView =
  | { kind: 'list' }
  | { kind: 'create'; name: string }
  | { kind: 'add'; dir: string; name: string }
  | { kind: 'rename'; id: string; name: string }
  | { kind: 'delete'; id: string; deleteData: boolean }

export type WorkspacesAction =
  | { type: 'create' }
  | { type: 'add' }
  | { type: 'rename'; office: OfficeInfo }
  | { type: 'delete'; office: OfficeInfo }
  | { type: 'name'; name: string }
  | { type: 'dir'; dir: string }
  | { type: 'deleteData'; value: boolean }
  | { type: 'list' }

export const initialWorkspacesView: WorkspacesView = { kind: 'list' }

/** One view at a time: opening a flow replaces the list, cancelling returns to it. */
export function workspacesReducer(view: WorkspacesView, action: WorkspacesAction): WorkspacesView {
  switch (action.type) {
    case 'create':
      return { kind: 'create', name: '' }
    case 'add':
      return { kind: 'add', dir: '', name: '' }
    case 'rename':
      return { kind: 'rename', id: action.office.id, name: action.office.name }
    case 'delete':
      return { kind: 'delete', id: action.office.id, deleteData: false }
    case 'name':
      return view.kind === 'create' || view.kind === 'add' || view.kind === 'rename' ? { ...view, name: action.name } : view
    case 'dir':
      return view.kind === 'add' ? { ...view, dir: action.dir } : view
    case 'deleteData':
      return view.kind === 'delete' ? { ...view, deleteData: action.value } : view
    case 'list':
      return { kind: 'list' }
  }
}

const MARK_COLORS = ['#2f7ef5', '#f59e0b', '#3ecf8e', '#a855f7', '#e6396b', '#14b8a6', '#8b5cf6', '#ec4899']

/** Stable mark color per workspace, so the same row looks the same between opens. */
export function workspaceColor(id: string): string {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.codePointAt(0)!) >>> 0
  return MARK_COLORS[hash % MARK_COLORS.length] ?? MARK_COLORS[0]!
}

/** The letter inside the colored square. */
export function workspaceInitial(name: string): string {
  return [...name.trim()][0]?.toUpperCase() ?? '•'
}

/** The name suggested for "Add existing folder": the folder's own name. */
export function folderName(dir: string): string {
  const parts = dir.trim().split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? 'Workspace'
}

/** The profile button (and the popover itself) are part of the widget, so clicking them does not dismiss it. */
export function shouldDismissWorkspaces(target: EventTarget | null): boolean {
  const element = target as { closest?: (selector: string) => unknown } | null
  return !element?.closest?.('.workspaces-pop, .sidebar-user')
}

/* ---------- the API calls behind each inline flow ---------- */

export function createWorkspace(api: Pick<OfficesApi, 'create'>, name: string): Promise<OfficeInfo> {
  return api.create(name.trim())
}

export function addWorkspace(api: Pick<OfficesApi, 'add'>, dir: string, name: string): Promise<OfficeInfo> {
  return api.add(dir.trim(), name.trim() || folderName(dir))
}

export function renameWorkspace(api: Pick<OfficesApi, 'rename'>, id: string, name: string): Promise<boolean> {
  return api.rename(id, name.trim())
}

export function removeWorkspace(api: Pick<OfficesApi, 'remove'>, id: string, deleteData: boolean): Promise<boolean> {
  return api.remove(id, deleteData)
}

/** Switching is one call; only after it succeeds does the popover close. */
export async function switchWorkspace(api: Pick<OfficesApi, 'open'>, id: string, close: () => void): Promise<void> {
  await api.open(id)
  close()
}
