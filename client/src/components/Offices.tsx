import { useEffect, useReducer, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { officesApi, type OfficeInfo } from '../offices'
import {
  addWorkspace,
  createWorkspace,
  folderName,
  initialWorkspacesView,
  removeWorkspace,
  renameWorkspace,
  shouldDismissWorkspaces,
  switchWorkspace,
  workspaceColor,
  workspaceInitial,
  workspacesReducer,
  type WorkspacesAction,
  type WorkspacesView,
} from '../workspaces'

interface WorkspacesPopoverProps {
  onClose: () => void
  onSettings: () => void
}

interface WorkspacesPopoverViewProps {
  offices: OfficeInfo[]
  activeId: string | null
  view: WorkspacesView
  status: string
  busy: boolean
  loaded: boolean
  apiAvailable: boolean
  onPick: (office: OfficeInfo) => void
  onNew: () => void
  onAddExisting: () => void
  onSettings: () => void
  onAction: (action: WorkspacesAction) => void
  onCreate: () => void
  onAdd: () => void
  onRename: () => void
  onDelete: () => void
  onKeyDown?: (event: ReactKeyboardEvent<HTMLDivElement>) => void
}

/** The workspaces menu, anchored above the profile at the foot of the sidebar. */
export function WorkspacesPopover({ onClose, onSettings }: WorkspacesPopoverProps) {
  const api = officesApi()
  const [offices, setOffices] = useState<OfficeInfo[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [view, dispatch] = useReducer(workspacesReducer, initialWorkspacesView)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    let alive = true
    if (!api) {
      setLoaded(true)
      return
    }
    api
      .list()
      .then((state) => {
        if (!alive) return
        setOffices(state.offices)
        setActiveId(state.activeId)
        setLoaded(true)
      })
      .catch((err: unknown) => {
        if (!alive) return
        setStatus(err instanceof Error ? err.message : String(err))
        setLoaded(true)
      })
    return () => {
      alive = false
    }
  }, [api])

  // Clicking anywhere outside the popover (or its profile trigger) dismisses it.
  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (shouldDismissWorkspaces(event.target)) onClose()
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [onClose])

  const refresh = async (): Promise<void> => {
    if (!api) return
    const state = await api.list()
    setOffices(state.offices)
    setActiveId(state.activeId)
  }

  const run = async (action: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true)
    setStatus('')
    try {
      await action()
      await refresh()
      return true
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err))
      return false
    } finally {
      setBusy(false)
    }
  }

  const pick = async (office: OfficeInfo): Promise<void> => {
    if (!api || busy) return
    setBusy(true)
    setStatus('')
    try {
      await switchWorkspace(api, office.id, onClose)
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  const create = async (): Promise<void> => {
    if (!api || view.kind !== 'create') return
    const name = view.name.trim()
    if (!name) return
    if (await run(() => createWorkspace(api, name))) dispatch({ type: 'list' })
  }

  const add = async (): Promise<void> => {
    if (!api || view.kind !== 'add') return
    const dir = view.dir.trim()
    if (!dir) return
    if (await run(() => addWorkspace(api, dir, view.name))) dispatch({ type: 'list' })
  }

  const rename = async (): Promise<void> => {
    if (!api || view.kind !== 'rename') return
    const name = view.name.trim()
    if (!name) return
    if (await run(() => renameWorkspace(api, view.id, name))) dispatch({ type: 'list' })
  }

  const remove = async (): Promise<void> => {
    if (!api || view.kind !== 'delete') return
    if (await run(() => removeWorkspace(api, view.id, view.deleteData))) dispatch({ type: 'list' })
  }

  const action = (next: WorkspacesAction): void => {
    setStatus('')
    dispatch(next)
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape' || view.kind === 'list') return
    event.preventDefault()
    event.stopPropagation()
    action({ type: 'list' })
  }

  return (
    <WorkspacesPopoverView
      offices={offices}
      activeId={activeId}
      view={view}
      status={status}
      busy={busy}
      loaded={loaded}
      apiAvailable={api !== null}
      onPick={(office) => void pick(office)}
      onNew={() => action({ type: 'create' })}
      onAddExisting={() => action({ type: 'add' })}
      onSettings={() => {
        onSettings()
        onClose()
      }}
      onAction={action}
      onCreate={() => void create()}
      onAdd={() => void add()}
      onRename={() => void rename()}
      onDelete={() => void remove()}
      onKeyDown={onKeyDown}
    />
  )
}

/** The popover markup for one moment in time. Kept hook-free so each state can be rendered in tests. */
export function WorkspacesPopoverView({
  offices,
  activeId,
  view,
  status,
  busy,
  loaded,
  apiAvailable,
  onPick,
  onNew,
  onAddExisting,
  onSettings,
  onAction,
  onCreate,
  onAdd,
  onRename,
  onDelete,
  onKeyDown,
}: WorkspacesPopoverViewProps) {
  const target = view.kind === 'delete' || view.kind === 'rename' ? offices.find((office) => office.id === view.id) : undefined

  return (
    <div className={`workspaces-pop${apiAvailable ? '' : ' is-unavailable'}`} role="dialog" aria-label="Workspaces" onKeyDown={onKeyDown}>
      {view.kind !== 'delete' && <div className="workspaces-label">Workspaces</div>}

      {!apiAvailable && <p className="workspaces-empty">Workspace management is available in the desktop app.</p>}

      {apiAvailable && view.kind === 'create' && (
        <form
          className="workspaces-new"
          onSubmit={(event) => {
            event.preventDefault()
            onCreate()
          }}
        >
          <input
            autoFocus
            value={view.name}
            onChange={(event) => onAction({ type: 'name', name: event.target.value })}
            maxLength={60}
            placeholder="Name…  (Enter cria · Esc cancela)"
            aria-label="New workspace name"
          />
          <div className="workspaces-hint">A pasta é criada em data/offices/&lt;slug&gt; automaticamente.</div>
        </form>
      )}

      {apiAvailable && view.kind === 'add' && (
        <form
          className="workspaces-new"
          onSubmit={(event) => {
            event.preventDefault()
            onAdd()
          }}
        >
          <input
            autoFocus
            value={view.dir}
            onChange={(event) => onAction({ type: 'dir', dir: event.target.value })}
            placeholder="Folder with team.json…  (Enter adiciona · Esc cancela)"
            aria-label="Existing folder path"
          />
          <input
            value={view.name}
            onChange={(event) => onAction({ type: 'name', name: event.target.value })}
            maxLength={60}
            placeholder={view.dir.trim() ? `Name… (default: ${folderName(view.dir)})` : 'Name… (optional)'}
            aria-label="Workspace name"
          />
          <div className="workspaces-hint">The folder must contain team.json. Leave the name empty to use the folder name.</div>
        </form>
      )}

      {apiAvailable && (view.kind === 'list' || view.kind === 'rename') && (
        <div className="workspaces-list" role="list" aria-label="Your workspaces">
          {offices.map((office) => {
            const editing = view.kind === 'rename' && view.id === office.id
            const active = office.id === activeId
            return (
              <div
                key={office.id}
                className={`workspaces-row${active ? ' is-active' : ''}${editing ? ' is-editing' : ''}`}
                role="button"
                tabIndex={0}
                aria-current={active ? 'true' : undefined}
                aria-label={`${office.name}${active ? ' (active)' : ''}`}
                onClick={() => {
                  if (!editing) onPick(office)
                }}
                onKeyDown={(event) => {
                  if (editing || (event.key !== 'Enter' && event.key !== ' ')) return
                  event.preventDefault()
                  onPick(office)
                }}
              >
                <span className="workspaces-mark" style={{ background: workspaceColor(office.id) }} aria-hidden="true">
                  {workspaceInitial(office.name)}
                </span>
                {editing && view.kind === 'rename' ? (
                  <input
                    autoFocus
                    className="workspaces-rename"
                    value={view.name}
                    maxLength={60}
                    aria-label={`Rename ${office.name}`}
                    onClick={(event) => event.stopPropagation()}
                    onChange={(event) => onAction({ type: 'name', name: event.target.value })}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        event.stopPropagation()
                        onRename()
                      } else if (event.key === 'Escape') {
                        event.preventDefault()
                        event.stopPropagation()
                        onAction({ type: 'list' })
                      }
                    }}
                  />
                ) : (
                  <span className="workspaces-name">{office.name}</span>
                )}
                {active && !editing && <span className="workspaces-check" aria-label="Active workspace">✓</span>}
                {!editing && (
                  <span className="workspaces-ops">
                    <button
                      type="button"
                      className="workspaces-op"
                      title="Rename"
                      aria-label={`Rename ${office.name}`}
                      onClick={(event) => {
                        event.stopPropagation()
                        onAction({ type: 'rename', office })
                      }}
                    >
                      <PencilIcon />
                    </button>
                    {office.id !== 'default' && (
                      <button
                        type="button"
                        className="workspaces-op is-danger"
                        title="Delete"
                        aria-label={`Delete ${office.name}`}
                        onClick={(event) => {
                          event.stopPropagation()
                          onAction({ type: 'delete', office })
                        }}
                      >
                        <TrashIcon />
                      </button>
                    )}
                  </span>
                )}
              </div>
            )
          })}
          {!loaded && <p className="workspaces-empty">Loading…</p>}
          {loaded && offices.length === 0 && <p className="workspaces-empty">No workspaces yet.</p>}
        </div>
      )}

      {apiAvailable && view.kind === 'delete' && (
        <div className="workspaces-delete" role="alertdialog" aria-label="Delete workspace">
          <h3>Excluir “{target?.name ?? ''}”?</h3>
          <p>Ele sai da lista. Os arquivos continuam no disco.</p>
          <label>
            <input type="checkbox" checked={view.deleteData} onChange={(event) => onAction({ type: 'deleteData', value: event.target.checked })} />
            Apagar a pasta do disco também (irreversível)
          </label>
          <div className="workspaces-delete-row">
            <button type="button" className="workspaces-button is-ghost" onClick={() => onAction({ type: 'list' })}>
              Cancelar
            </button>
            <button type="button" className="workspaces-button is-danger" disabled={busy} onClick={onDelete}>
              Excluir
            </button>
          </div>
        </div>
      )}

      {apiAvailable && view.kind !== 'delete' && (
        <div className="workspaces-foot">
          <div className="workspaces-sep" />
          <button type="button" className="workspaces-act" onClick={onNew}>
            <PlusIcon /> New workspace…
          </button>
          <button type="button" className="workspaces-act" onClick={onAddExisting}>
            <ArrowIcon /> Add existing folder…
          </button>
          <button type="button" className="workspaces-act" onClick={onSettings}>
            <GearIcon /> Settings
          </button>
        </div>
      )}

      {status && (
        <p className="workspaces-status" role="alert">
          {status}
        </p>
      )}
    </div>
  )
}

function PencilIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 2.5 13.5 5 6 12.5 3 13l.5-3z" />
    </svg>
  )
}

function TrashIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 5h10M6.5 5V3.5h3V5M5 5l.5 8h5L11 5" />
    </svg>
  )
}

function PlusIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
      <path d="M8 3v10M3 8h10" />
    </svg>
  )
}

function ArrowIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 8h12M10 4l4 4-4 4" />
    </svg>
  )
}

function GearIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
      <circle cx="8" cy="8" r="2.2" />
      <path d="M8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6l1.4 1.4M11 11l1.4 1.4M12.4 3.6 11 5M5 11l-1.4 1.4" strokeLinecap="round" />
    </svg>
  )
}
