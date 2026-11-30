import { useCallback, useEffect, useState, type FormEvent } from 'react'
import * as api from '../backend/api'
import { errorMessage, isAdmin, pb } from '../backend/pb'
import { btn, Z } from '../utils/ui'

const field =
  'border border-line bg-white rounded-lg px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent/25 focus:border-accent/50'

const ROLE_LABELS: Record<api.TeamRole, string> = { leader: 'Leitung', member: 'Mitglied' }

/**
 * Teams: eigener Bereich für Projekte. Admins legen Teams an und löschen sie, Leitungen und Admins
 * verwalten die Mitglieder. Rechte prüft der Server (server/pb_hooks/teams.pb.js).
 */
export default function TeamsDialog({ onClose, onChanged }: { onClose: () => void; onChanged?: () => void }) {
  const [teams, setTeams] = useState<api.Team[] | null>(null)
  const [accounts, setAccounts] = useState<{ id: string; email: string; name: string }[]>([])
  const [newName, setNewName] = useState('')
  const [newLeader, setNewLeader] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const admin = isAdmin()
  const me = pb.authStore.record?.id

  const reload = useCallback(
    () =>
      api.listTeams().then((list) => {
        setTeams(list)
        setOpenId((id) => id ?? (list.length === 1 ? list[0].id : null))
      }, (err) => setError(errorMessage(err))),
    [],
  )
  useEffect(() => {
    void reload()
    api.listAccounts().then(setAccounts, () => {})
  }, [reload])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
      await reload()
      onChanged?.()
      return true
    } catch (err) {
      setError(errorMessage(err))
      return false
    } finally {
      setBusy(false)
    }
  }

  const create = async (e: FormEvent) => {
    e.preventDefault()
    const ok = await run(async () => {
      const team = await api.createTeam(newName.trim(), newLeader || undefined)
      setOpenId(team.id)
    })
    if (ok) {
      setNewName('')
      setNewLeader('')
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center px-4" style={{ zIndex: Z.modals }} onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label="Teams"
        className="bg-white rounded-2xl shadow-xl w-full max-w-2xl p-5 max-h-[92vh] flex flex-col"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-semibold text-ink">Teams</h2>
            <p className="text-xs text-ink3">
              Projekte im Team-Bereich sehen und bearbeiten alle Mitglieder. Die Leitung fügt Personen hinzu und kann Team-Projekte löschen.
            </p>
          </div>
          <button onClick={onClose} className={btn('ghost', 'icon', 'text-base')} title="Schließen">
            ×
          </button>
        </div>

        {admin && (
          <form onSubmit={create} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 mb-4">
            <input required placeholder="Neues Team (z. B. Technik)" value={newName} onChange={(e) => setNewName(e.target.value)} className={field} />
            <select value={newLeader} onChange={(e) => setNewLeader(e.target.value)} className={field} aria-label="Leitung">
              <option value="">Leitung (optional)…</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.email}>
                  {a.name || a.email}
                </option>
              ))}
            </select>
            <button type="submit" disabled={busy} className={btn('primary', 'md')}>
              Team anlegen
            </button>
          </form>
        )}

        {error && <p className="mb-2 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}

        <div className="overflow-y-auto -mx-1 px-1">
          {teams === null && !error && <p className="py-3 text-sm text-ink3">Lade Teams…</p>}
          {teams?.length === 0 && (
            <p className="py-6 text-center text-sm text-ink3 border border-dashed border-line rounded-lg">
              {admin ? 'Noch keine Teams. Lege oben das erste an.' : 'Du bist in keinem Team. Ein Admin kann dich hinzufügen.'}
            </p>
          )}
          <ul className="space-y-2">
            {teams?.map((t) => (
              <TeamCard
                key={t.id}
                team={t}
                open={openId === t.id}
                onToggle={() => setOpenId(openId === t.id ? null : t.id)}
                accounts={accounts}
                me={me}
                admin={admin}
                busy={busy}
                run={run}
              />
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}

function TeamCard({
  team,
  open,
  onToggle,
  accounts,
  me,
  admin,
  busy,
  run,
}: {
  team: api.Team
  open: boolean
  onToggle: () => void
  accounts: { id: string; email: string; name: string }[]
  me: string | undefined
  admin: boolean
  busy: boolean
  run: (action: () => Promise<unknown>) => Promise<boolean>
}) {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<api.TeamRole>('member')
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState(team.name)
  const canManage = admin || team.myRole === 'leader'
  const memberIds = new Set(team.members.map((m) => m.id))
  const leaders = team.members.filter((m) => m.role === 'leader').length

  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (await run(() => api.setTeamMember(team.id, email.trim(), role))) setEmail('')
  }

  const remove = (m: api.TeamMember) => {
    const self = m.id === me
    const text = self ? `Dich selbst aus „${team.name}“ austragen? Du siehst die Team-Projekte danach nicht mehr.` : `${m.name || m.email} aus „${team.name}“ entfernen?`
    if (window.confirm(text)) void run(() => api.removeTeamMember(team.id, m.id))
  }

  const del = () => {
    const extra = team.projects > 0 ? ` Die ${team.projects} Projekte bleiben erhalten und werden wieder privat (bei ihren Eigentümern).` : ''
    if (window.confirm(`Team „${team.name}“ löschen?${extra}`)) void run(() => api.deleteTeam(team.id))
  }

  return (
    <li className="border border-line rounded-xl">
      <div className="flex items-center gap-2 px-3 py-2.5">
        {renaming ? (
          <form
            className="flex-1 flex gap-2"
            onSubmit={async (e) => {
              e.preventDefault()
              if (await run(() => api.renameTeam(team.id, name.trim()))) setRenaming(false)
            }}
          >
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} className={`${field} flex-1 py-1`} />
            <button type="submit" disabled={busy} className={btn('primary', 'sm')}>
              Speichern
            </button>
            <button type="button" onClick={() => setRenaming(false)} className={btn('outline', 'sm')}>
              Abbrechen
            </button>
          </form>
        ) : (
          <button onClick={onToggle} aria-expanded={open} className="flex-1 text-left min-w-0">
            <div className="text-sm font-medium text-ink truncate">{team.name}</div>
            <div className="text-xs text-ink3">
              {team.members.length} {team.members.length === 1 ? 'Person' : 'Personen'} · {team.projects} {team.projects === 1 ? 'Projekt' : 'Projekte'}
              {team.myRole && <span className="ml-2 text-accent">Du: {ROLE_LABELS[team.myRole]}</span>}
            </div>
          </button>
        )}
        {!renaming && <span className="text-ink3 text-xs">{open ? '▲' : '▼'}</span>}
      </div>

      {open && !renaming && (
        <div className="border-t border-line px-3 py-3 space-y-3">
          <ul className="divide-y divide-line">
            {team.members.length === 0 && <li className="py-2 text-xs text-ink3">Noch niemand im Team.</li>}
            {team.members.map((m) => (
              <li key={m.id} className="py-2 flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <div className="text-sm text-ink truncate">
                    {m.name || m.email}
                    {m.id === me && <span className="text-ink3"> (du)</span>}
                  </div>
                  {m.name && <div className="text-xs text-ink3 truncate">{m.email}</div>}
                </div>
                {canManage ? (
                  <select
                    value={m.role}
                    disabled={busy || (m.role === 'leader' && leaders === 1 && !admin)}
                    onChange={(e) => void run(() => api.setTeamMember(team.id, m.email, e.target.value as api.TeamRole))}
                    className="text-xs border border-line rounded-md px-1.5 py-1 bg-white text-ink2"
                    aria-label={`Rolle von ${m.name || m.email}`}
                    title={m.role === 'leader' && leaders === 1 && !admin ? 'Das Team braucht mindestens eine Leitung' : 'Rolle ändern'}
                  >
                    <option value="member">{ROLE_LABELS.member}</option>
                    <option value="leader">{ROLE_LABELS.leader}</option>
                  </select>
                ) : (
                  <span className="text-xs text-ink2">{ROLE_LABELS[m.role]}</span>
                )}
                {(canManage || m.id === me) && !(m.role === 'leader' && leaders === 1 && !admin) && (
                  <button onClick={() => remove(m)} disabled={busy} title={m.id === me ? 'Austragen' : 'Entfernen'} className={btn('ghost', 'icon', 'hover:text-red-700 hover:bg-red-50')}>
                    ×
                  </button>
                )}
              </li>
            ))}
          </ul>

          {canManage && (
            <form onSubmit={add} className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto] gap-2">
              <input
                required
                type="email"
                list={`team-accounts-${team.id}`}
                placeholder="E-Mail einer Person hinzufügen"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={field}
              />
              <datalist id={`team-accounts-${team.id}`}>
                {accounts
                  .filter((a) => !memberIds.has(a.id))
                  .map((a) => (
                    <option key={a.id} value={a.email}>
                      {a.name}
                    </option>
                  ))}
              </datalist>
              <select value={role} onChange={(e) => setRole(e.target.value as api.TeamRole)} className={field} aria-label="Rolle">
                <option value="member">{ROLE_LABELS.member}</option>
                <option value="leader">{ROLE_LABELS.leader}</option>
              </select>
              <button type="submit" disabled={busy} className={btn('primary', 'md')}>
                Hinzufügen
              </button>
            </form>
          )}

          {canManage && (
            <div className="flex flex-wrap gap-2 pt-1">
              <button onClick={() => setRenaming(true)} className={btn('outline', 'sm')}>
                Umbenennen
              </button>
              {admin && (
                <button onClick={del} disabled={busy} className={btn('dangerOutline', 'sm')}>
                  Team löschen
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </li>
  )
}
