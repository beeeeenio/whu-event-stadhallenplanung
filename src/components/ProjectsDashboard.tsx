import { useCallback, useEffect, useRef, useState } from 'react'
import { useProjectsStore, type ProjectMeta } from '../store/projectsStore'
import { errorMessage, isAdmin, pb, useCurrentUser } from '../backend/pb'
import { migrateLegacyData, pendingLegacyData } from '../backend/legacyImport'
import { btn } from '../utils/ui'
import { exportAllProjects, generateExportFilename } from '../utils/exportProject'
import { importAllProjects } from '../utils/importProject'
import ExportImportDialog from './ExportImportDialog'
import ShareDialog from './ShareDialog'
import UsersDialog from './UsersDialog'
import TeamsDialog from './TeamsDialog'
import ActivityDialog from './ActivityDialog'
import * as api from '../backend/api'
import BrandLogo from './BrandLogo'

function formatDate(ts: number) {
  return new Date(ts).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })
}

const MEMBERSHIP_BADGE: Record<ProjectMeta['role'], string | null> = {
  owner: null,
  editor: 'Geteilt · Bearbeiten',
  viewer: 'Geteilt · Nur ansehen',
}

function badge(p: ProjectMeta, inTeamSection: boolean): string | null {
  if (inTeamSection) return null
  if (p.teamName) return `Team: ${p.teamName}`
  if (p.membership) return MEMBERSHIP_BADGE[p.membership]
  if (p.ownerName) return `Backup · Eigentümer: ${p.ownerName}`
  // Eigentümer, den man nicht sehen darf (Super-Admin), bleibt ungenannt.
  return p.hasOwner ? 'Backup' : 'Backup · ohne Eigentümer'
}

export default function ProjectsDashboard() {
  const projects = useProjectsStore((s) => s.projects)
  const loading = useProjectsStore((s) => s.loading)
  const error = useProjectsStore((s) => s.error)
  const refresh = useProjectsStore((s) => s.refresh)
  const clearError = useProjectsStore((s) => s.clearError)
  const createProject = useProjectsStore((s) => s.createProject)
  const openProject = useProjectsStore((s) => s.openProject)
  const renameProject = useProjectsStore((s) => s.renameProject)
  const deleteProject = useProjectsStore((s) => s.deleteProject)
  const duplicateProject = useProjectsStore((s) => s.duplicateProject)
  const logout = useProjectsStore((s) => s.logout)
  const user = useCurrentUser()
  const [newName, setNewName] = useState('')
  const [creating, setCreating] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null)
  const [sharing, setSharing] = useState<ProjectMeta | null>(null)
  const [managingUsers, setManagingUsers] = useState(false)
  // Projekte anderer Accounts, die Admins nur über ihre Admin-Rechte sehen, erst auf Klick zeigen.
  const [showBackups, setShowBackups] = useState(false)
  const [features, setFeatures] = useState<api.ServerFeatures | null>(null)
  const [teams, setTeams] = useState<api.Team[]>([])
  const [newTeamId, setNewTeamId] = useState('')
  const [managingTeams, setManagingTeams] = useState(false)
  /** Aktivitätsprotokoll offen; Wert = vorausgewählte Person ('' = alle). */
  const [activityFor, setActivityFor] = useState<string | null>(null)
  const [movingId, setMovingId] = useState<string | null>(null)

  const loadTeams = useCallback(async () => {
    const f = await api.serverFeatures()
    setFeatures(f)
    if (f?.teams) {
      try {
        setTeams(await api.listTeams())
      } catch {
        // Teams sind Zusatz: ohne sie funktioniert die Übersicht trotzdem.
      }
    }
  }, [])
  useEffect(() => {
    if (!user) return
    const timer = setTimeout(() => void loadTeams(), 0)
    return () => clearTimeout(timer)
  }, [user, loadTeams])

  const fileInputRef = useRef<HTMLInputElement>(null)
  const [exportLoading, setExportLoading] = useState(false)
  const [importLoading, setImportLoading] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const [mergeDialogOpen, setMergeDialogOpen] = useState(false)
  const [mergeDuplicates, setMergeDuplicates] = useState<{ projectId: string; name: string }[]>([])
  const [mergePendingCallback, setMergePendingCallback] = useState<
    ((strategy: 'overwrite' | 'keepBoth' | 'cancel') => void) | null
  >(null)

  // Liste laden und aktuell halten, wenn andere Projekte anlegen, teilen oder ändern.
  useEffect(() => {
    void refresh()
    let timer: ReturnType<typeof setTimeout> | undefined
    let unsubscribe: (() => Promise<void>) | undefined
    let active = true
    pb.collection('projects')
      .subscribe('*', () => {
        clearTimeout(timer)
        timer = setTimeout(() => void refresh(), 300)
      })
      .then((fn) => (active ? (unsubscribe = fn) : void fn()))
      .catch(() => {})
    return () => {
      active = false
      clearTimeout(timer)
      void unsubscribe?.()
    }
  }, [refresh])

  const handleCreate = async () => {
    setCreating(true)
    await createProject(newName.trim() || 'Neues Projekt', newTeamId || undefined)
    setNewName('')
    setCreating(false)
  }

  const startRename = (id: string, currentName: string) => {
    setRenamingId(id)
    setRenameValue(currentName)
  }

  const commitRename = (id: string) => {
    const project = projects.find((p) => p.id === id)
    if (renameValue.trim() && renameValue.trim() !== project?.name) void renameProject(id, renameValue.trim())
    setRenamingId(null)
  }

  const handleExport = async () => {
    setExportLoading(true)
    try {
      const blob = await exportAllProjects()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = generateExportFilename('Kongresshalle')
      a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      alert('Export fehlgeschlagen: ' + errorMessage(err))
    } finally {
      setExportLoading(false)
    }
  }

  const handleImport = async (file: File) => {
    setImportLoading(true)
    setImportError(null)
    try {
      const result = await importAllProjects(file, async (duplicates) => {
        setMergeDuplicates(duplicates)
        setMergeDialogOpen(true)

        return new Promise((resolve) => {
          setMergePendingCallback(() => (strategy: 'overwrite' | 'keepBoth' | 'cancel') => {
            setMergeDialogOpen(false)
            resolve(strategy)
          })
        })
      })

      if (result.imported.length > 0 || result.skipped.length > 0) {
        const msg =
          `Import abgeschlossen: ${result.imported.length} Projekte importiert, ` +
          `${result.skipped.length} übersprungen, ${result.templateCount} Templates.`
        alert(msg)
      } else {
        setImportError('Keine Projekte zum Importieren gefunden')
      }
    } catch (err) {
      const msg = errorMessage(err)
      setImportError(msg)
      alert('Import fehlgeschlagen: ' + msg)
    } finally {
      setImportLoading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
      void refresh()
    }
  }

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      handleImport(file)
    }
  }

  // Teams, in denen man selbst ist: eigene Abschnitte. Team-Projekte fremder Teams sehen Admins als Backup.
  const myTeams = teams.filter((t) => t.myRole)
  const myTeamIds = new Set(myTeams.map((t) => t.id))
  const ownProjects = projects.filter((p) => p.membership !== null && !(p.teamId && myTeamIds.has(p.teamId)))
  const backupProjects = projects.filter((p) => p.membership === null)
  const backupGroups = groupBackups(backupProjects)
  // Wohin ein Projekt verschoben werden kann: eigene Teams, Admins alle.
  const moveTargets = isAdmin() ? teams : myTeams

  const moveProject = async (p: ProjectMeta, teamId: string) => {
    setMovingId(null)
    if ((p.teamId ?? '') === teamId) return
    try {
      await api.setProjectTeam(p.id, teamId)
    } catch (err) {
      alert('Verschieben fehlgeschlagen: ' + errorMessage(err))
    }
    void refresh()
    void loadTeams()
  }

  const card = (p: ProjectMeta, inTeamSection = false) => (
    <li
      key={p.id}
      className="bg-white border border-line rounded-2xl p-4 hover:shadow-md hover:border-line transition-all"
    >
      {renamingId === p.id ? (
        <input
          autoFocus
          value={renameValue}
          onChange={(e) => setRenameValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitRename(p.id)
            if (e.key === 'Escape') setRenamingId(null)
          }}
          onBlur={() => commitRename(p.id)}
          className="w-full border border-brand rounded-md px-2 py-1 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-brand/30"
        />
      ) : (
        <button onClick={() => openProject(p.id)} className="text-left w-full">
          <div className="font-medium text-ink truncate">{p.name}</div>
          <div className="text-xs text-ink3 mt-1">
            Zuletzt bearbeitet: {formatDate(p.updatedAt)}{p.lastEditorName ? ` von ${p.lastEditorName}` : ''}
            {badge(p, inTeamSection) && <span className="ml-2 text-accent">{badge(p, inTeamSection)}</span>}
          </div>
        </button>
      )}

      {confirmingDeleteId === p.id ? (
        <div className="flex flex-wrap items-center gap-2 mt-3 text-xs">
          <span className="text-ink2">Für alle löschen?</span>
          <button
            onClick={() => {
              void deleteProject(p.id)
              setConfirmingDeleteId(null)
            }}
            className={btn('danger', 'sm')}
          >
            Ja, löschen
          </button>
          <button onClick={() => setConfirmingDeleteId(null)} className={btn('outline', 'sm')}>
            Abbrechen
          </button>
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap gap-1.5">
            <button onClick={() => openProject(p.id)} className={btn('dark', 'sm', 'whitespace-nowrap')}>
              Öffnen
            </button>
            {user && (
              <button onClick={() => setSharing(p)} className={btn('outline', 'sm', 'whitespace-nowrap')}>
                {p.role === 'owner' ? 'Teilen' : 'Mitglieder'}
              </button>
            )}
            {p.role !== 'viewer' && (
              <button onClick={() => startRename(p.id, p.name)} className={btn('outline', 'sm', 'whitespace-nowrap')}>
                Umbenennen
              </button>
            )}
            <button onClick={() => void duplicateProject(p.id)} className={btn('outline', 'sm', 'whitespace-nowrap')}>
              Duplizieren
            </button>
            {features?.teams && p.role === 'owner' && (moveTargets.length > 0 || p.teamId) && (
              movingId === p.id ? (
                <select
                  autoFocus
                  value={p.teamId ?? ''}
                  onChange={(e) => void moveProject(p, e.target.value)}
                  onBlur={() => setMovingId(null)}
                  className="text-xs border border-line rounded-md px-1.5 py-1 bg-white text-ink2"
                  aria-label="Bereich wählen"
                >
                  <option value="">Privat (nur Eigentümer und Freigaben)</option>
                  {moveTargets.map((t) => (
                    <option key={t.id} value={t.id}>
                      Team: {t.name}
                    </option>
                  ))}
                  {p.teamId && !moveTargets.some((t) => t.id === p.teamId) && <option value={p.teamId}>Team: {p.teamName}</option>}
                </select>
              ) : (
                <button onClick={() => setMovingId(p.id)} className={btn('outline', 'sm', 'whitespace-nowrap')} title="Projekt in einen Team-Bereich verschieben oder privat machen">
                  Verschieben
                </button>
              )
            )}
          </div>
          {p.role === 'owner' && (
            <button onClick={() => setConfirmingDeleteId(p.id)} className={btn('dangerOutline', 'sm')}>
              Löschen
            </button>
          )}
        </div>
      )}
    </li>
  )

  return (
    <div className="h-screen w-screen overflow-y-auto bg-ground">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10">
        <BrandLogo className="h-12 mb-6" />
        <div className="flex items-start justify-between gap-4 mb-8">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold text-ink mb-1">Kongresshalle Vallendar – Event-Planungstool</h1>
            <p className="text-sm text-ink2">Projekte verwalten und Hallenpläne bearbeiten</p>
          </div>
          {user && (
            <div className="flex items-center gap-2 shrink-0 pt-1">
              <span className="text-xs text-ink3 hidden sm:inline">{user.email}</span>
              {features?.teams && (isAdmin() || teams.length > 0) && (
                <button onClick={() => setManagingTeams(true)} className={btn('outline', 'sm')}>
                  Teams
                </button>
              )}
              {isAdmin() && features?.audit && (
                <button onClick={() => setActivityFor('')} className={btn('outline', 'sm')}>
                  Aktivität
                </button>
              )}
              {isAdmin() && (
                <button onClick={() => setManagingUsers(true)} className={btn('outline', 'sm')}>
                  Benutzer
                </button>
              )}
              <button onClick={logout} className={btn('outline', 'sm')}>
                Abmelden
              </button>
            </div>
          )}
        </div>

        <LegacyImportBanner onDone={refresh} />

        {error && (
          <div className="flex items-center gap-3 mb-6 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            <span className="flex-1">{error}</span>
            <button onClick={clearError} className="text-red-700 hover:underline text-xs shrink-0">
              Ausblenden
            </button>
          </div>
        )}

        <div className="flex gap-2 mb-8">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !creating && handleCreate()}
            placeholder="Name des neuen Projekts (z. B. Gala-Dinner Mittwoch)"
            className="flex-1 border border-line rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/25 focus:border-accent/50"
          />
          {myTeams.length > 0 && (
            <select value={newTeamId} onChange={(e) => setNewTeamId(e.target.value)} className="border border-line rounded-md px-2 py-2 text-sm bg-white text-ink2" aria-label="Bereich für das neue Projekt">
              <option value="">Privat</option>
              {myTeams.map((t) => (
                <option key={t.id} value={t.id}>
                  Team: {t.name}
                </option>
              ))}
            </select>
          )}
          <button onClick={handleCreate} disabled={creating} className={btn('primary', 'md')}>
            + Neues Projekt
          </button>
        </div>

        {loading ? (
          <div className="text-center text-ink3 text-sm py-16">Projekte werden geladen…</div>
        ) : (
          <>
            {ownProjects.length === 0 ? (
              <div className="text-center text-ink3 text-sm py-16 border border-dashed border-line rounded-lg">
                {backupProjects.length > 0
                  ? 'Noch keine eigenen oder für Sie freigegebenen Projekte.'
                  : 'Noch keine Projekte vorhanden. Legen Sie oben Ihr erstes Projekt an.'}
              </div>
            ) : (
              <ul className="grid grid-cols-1 lg:grid-cols-2 gap-3">{ownProjects.map((p) => card(p))}</ul>
            )}

            {myTeams.map((t) => {
              const list = projects.filter((p) => p.teamId === t.id)
              return (
                <section key={t.id} className="mt-8">
                  <div className="flex items-baseline gap-2 mb-3">
                    <h2 className="text-sm font-semibold text-ink">Team: {t.name}</h2>
                    <span className="text-xs text-ink3">
                      {t.members.length} {t.members.length === 1 ? 'Person' : 'Personen'}
                      {t.myRole === 'leader' ? ' · du leitest das Team' : ''}
                    </span>
                  </div>
                  {list.length === 0 ? (
                    <div className="text-center text-ink3 text-sm py-6 border border-dashed border-line rounded-lg">
                      Noch keine Projekte im Team. Wähle beim Anlegen oben „Team: {t.name}“ oder verschiebe ein Projekt hierher.
                    </div>
                  ) : (
                    <ul className="grid grid-cols-1 lg:grid-cols-2 gap-3">{list.map((p) => card(p, true))}</ul>
                  )}
                </section>
              )
            })}

            {backupProjects.length > 0 && (
              <section className="mt-8">
                <div className="flex flex-wrap items-center gap-3">
                  <button onClick={() => setShowBackups((v) => !v)} aria-expanded={showBackups} className={btn('outline', 'sm')}>
                    {showBackups ? 'Backups ausblenden' : `Backups anzeigen (${backupProjects.length})`}
                  </button>
                  <span className="text-xs text-ink3">Projekte anderer Accounts, auf die Sie als Admin Zugriff haben.</span>
                </div>
                {showBackups && (
                  <div className="mt-3 space-y-5">
                    {backupGroups.map((g) => (
                      <div key={g.key}>
                        <h3 className="text-xs font-semibold uppercase tracking-wide text-ink3 mb-2">
                          {g.label} <span className="font-normal normal-case">({g.projects.length})</span>
                        </h3>
                        <ul className="grid grid-cols-1 lg:grid-cols-2 gap-3">{g.projects.map((p) => card(p, g.key.startsWith('team:')))}</ul>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </>
        )}

        <div className="flex gap-3 mt-8 pt-6 border-t border-line">
          <button
            onClick={handleExport}
            disabled={exportLoading}
            className={btn('primary', 'md')}
          >
            {exportLoading ? 'Exporting...' : '⬇ Export'}
          </button>
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={importLoading}
            className={btn('primary', 'md')}
          >
            {importLoading ? 'Importing...' : '⬆ Import'}
          </button>
          {importError && <div className="text-red-500 text-sm flex items-center">{importError}</div>}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".zip"
          className="hidden"
          onChange={handleFileSelected}
        />
      </div>

      <ExportImportDialog
        isOpen={mergeDialogOpen}
        duplicateCount={mergeDuplicates.length}
        duplicateProjects={mergeDuplicates}
        onMergeStrategy={(strategy) => {
          if (mergePendingCallback) {
            mergePendingCallback(strategy)
          }
        }}
      />

      {managingUsers && (
        <UsersDialog
          onClose={() => setManagingUsers(false)}
          onShowActivity={(id) => {
            setManagingUsers(false)
            setActivityFor(id)
          }}
        />
      )}
      {managingTeams && (
        <TeamsDialog
          onClose={() => setManagingTeams(false)}
          onChanged={() => {
            void loadTeams()
            void refresh()
          }}
        />
      )}
      {activityFor !== null && <ActivityDialog initialActor={activityFor || undefined} onClose={() => setActivityFor(null)} />}

      {sharing && (
        <ShareDialog
          projectId={sharing.id}
          projectName={sharing.name}
          myRole={sharing.role}
          onClose={() => setSharing(null)}
          onLeft={() => {
            setSharing(null)
            void refresh()
          }}
        />
      )}
    </div>
  )
}

/** Backups nach Team bzw. Eigentümer gruppieren (Teams zuerst, dann Personen alphabetisch). */
function groupBackups(list: ProjectMeta[]): { key: string; label: string; projects: ProjectMeta[] }[] {
  const groups = new Map<string, { key: string; label: string; projects: ProjectMeta[] }>()
  for (const p of list) {
    const key = p.teamId ? `team:${p.teamId}` : `owner:${p.ownerId ?? ''}`
    const label = p.teamId
      ? `Team: ${p.teamName ?? 'unbekannt'}`
      : p.ownerName
        ? p.ownerName
        : p.hasOwner
          ? 'Super-Admin'
          : 'Ohne Eigentümer'
    if (!groups.has(key)) groups.set(key, { key, label, projects: [] })
    groups.get(key)!.projects.push(p)
  }
  return [...groups.values()].sort((a, b) => {
    const ta = a.key.startsWith('team:') ? 0 : 1
    const tb = b.key.startsWith('team:') ? 0 : 1
    return ta - tb || a.label.localeCompare(b.label, 'de')
  })
}

/** Hinweis auf Projekte, die vor dem Backend nur in diesem Browser gespeichert wurden. */
function LegacyImportBanner({ onDone }: { onDone: () => Promise<void> }) {
  const [pending, setPending] = useState(pendingLegacyData)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  if (result) {
    return (
      <div className="flex items-center gap-3 mb-6 text-sm text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
        <span className="flex-1">{result}</span>
        <button onClick={() => setResult(null)} className="text-emerald-800 hover:underline text-xs shrink-0">
          Ausblenden
        </button>
      </div>
    )
  }
  if (pending.projects === 0 && pending.templates === 0) return null

  const migrate = async () => {
    setBusy(true)
    setError(null)
    try {
      const r = await migrateLegacyData()
      setResult(
        `Übernommen: ${r.projects} Projekte, ${r.versions} Versionen, ${r.templates} Vorlagen. ` +
          'Eine Sicherung bleibt zusätzlich in diesem Browser.',
      )
      await onDone()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setPending(pendingLegacyData())
      setBusy(false)
    }
  }

  const parts = [
    pending.projects > 0 && `${pending.projects} ${pending.projects === 1 ? 'Projekt' : 'Projekte'}`,
    pending.templates > 0 && `${pending.templates} ${pending.templates === 1 ? 'Vorlage' : 'Vorlagen'}`,
  ].filter(Boolean)

  return (
    <div className="mb-6 bg-accent-soft border border-accent/20 rounded-2xl px-4 py-3">
      <p className="text-sm text-ink">
        In diesem Browser liegen noch {parts.join(' und ')} von vor der Umstellung auf den Server.
      </p>
      <p className="text-xs text-ink2 mt-0.5">
        Übernehmen Sie sie, damit sie auf allen Geräten verfügbar sind und geteilt werden können.
      </p>
      {error && <p className="text-xs text-red-700 mt-2">{error}</p>}
      <button onClick={migrate} disabled={busy} className={btn('primary', 'sm', 'mt-3')}>
        {busy ? 'Wird übernommen…' : 'Auf den Server übernehmen'}
      </button>
    </div>
  )
}
