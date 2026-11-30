import { useCallback, useEffect, useState } from 'react'
import * as api from '../backend/api'
import { errorMessage } from '../backend/pb'
import { browserLabel, formatExact, saveDetailLines, saveSummary } from '../utils/activityFormat'
import { btn, Z } from '../utils/ui'

const field =
  'border border-line bg-white rounded-lg px-3 py-1.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent/25 focus:border-accent/50'

const PER_PAGE = 100

/** Kategorien = Präfix der Aktion (server/pb_hooks/audit.pb.js). */
const CATEGORIES: [string, string][] = [
  ['', 'Alles'],
  ['login', 'Anmeldungen'],
  ['project', 'Projekte'],
  ['version', 'Versionen'],
  ['member', 'Freigaben'],
  ['share', 'Betrachter-Links'],
  ['team', 'Teams'],
  ['account', 'Accounts'],
]

const ROLE = (r: unknown) => ({ owner: 'Eigentümer', editor: 'Bearbeiten', viewer: 'Nur ansehen', leader: 'Leitung', member: 'Mitglied', admin: 'Admin', user: 'Normal', superadmin: 'Super-Admin' })[String(r)] ?? String(r ?? '–')

/** Kurzer deutscher Text zu einem Eintrag. */
function describe(e: api.AuditEntry): string {
  const d = (e.details ?? {}) as Record<string, unknown>
  const t = e.targetName ? `„${e.targetName}“` : ''
  switch (e.action) {
    case 'login':
      return 'hat sich angemeldet'
    case 'login_failed':
      return 'Anmeldung fehlgeschlagen' + (e.actorId ? '' : ` (${e.targetName || 'unbekannte Adresse'})`)
    case 'invite_accepted':
      return 'hat die Einladung angenommen und ein Passwort festgelegt'
    case 'password_reset':
      return 'hat ein neues Passwort per Link festgelegt'
    case 'project_created':
      return `hat Projekt ${t} angelegt`
    case 'project_saved': {
      const sum = saveSummary(e)
      return `hat ${t} bearbeitet${sum ? ` (${sum})` : ''}`
    }
    case 'project_opened':
      return `hat ${t} geöffnet`
    case 'project_renamed':
      return `hat „${d.from}“ in „${d.to}“ umbenannt`
    case 'project_deleted':
      return `hat Projekt ${t} gelöscht`
    case 'project_team':
      return d.to ? `hat ${t} ins Team „${d.teamName}“ verschoben` : `hat ${t} wieder privat gemacht`
    case 'version_created':
      return `hat in ${t} den Stand „${d.version}“ gespeichert`
    case 'version_deleted':
      return `hat in ${t} den Stand „${d.version}“ gelöscht`
    case 'member_set':
      return `hat ${t} mit ${d.userName} geteilt (${ROLE(d.to)})`
    case 'member_removed':
      return `hat ${d.userName} aus ${t} entfernt`
    case 'member_left':
      return `hat sich aus ${t} ausgetragen`
    case 'share_link_created':
      return `hat einen Betrachter-Link für ${t} erstellt (${d.days ? `${d.days} Tage` : 'unbegrenzt'})`
    case 'share_link_revoked':
      return `hat einen Betrachter-Link für ${t} widerrufen`
    case 'team_created':
      return `hat das Team ${t} angelegt`
    case 'team_renamed':
      return `hat das Team „${d.from}“ in „${d.to}“ umbenannt`
    case 'team_deleted':
      return `hat das Team ${t} gelöscht`
    case 'team_member_set':
      return d.from ? `hat ${d.userName} in ${t} zu ${ROLE(d.to)} gemacht` : `hat ${d.userName} zu ${t} hinzugefügt (${ROLE(d.to)})`
    case 'team_member_removed':
      return `hat ${d.userName} aus dem Team ${t} entfernt`
    case 'team_left':
      return `hat das Team ${t} verlassen`
    case 'account_created':
      return `hat den Account ${t} angelegt`
    case 'account_invited':
      return `hat ${t} eingeladen${d.emailSent ? ' (per E-Mail)' : ''}`
    case 'account_reset_link':
      return `hat einen Passwort-Link für ${t} erstellt`
    case 'account_transfer':
      return `hat die Projekte von ${t} an ${d.toName} übertragen (${d.projects} Projekte)`
    case 'account_disabled':
      return `hat ${t} gesperrt`
    case 'account_enabled':
      return `hat ${t} entsperrt`
    case 'account_role':
      return `hat die Rolle von ${t} auf ${ROLE(d.to)} geändert`
    case 'account_password':
      return `hat das Passwort von ${t} geändert`
    case 'account_renamed':
      return `hat ${t} umbenannt in „${d.to}“`
    case 'account_deleted':
      return `hat den Account ${t} gelöscht`
    default:
      return `${e.action} ${t}`
  }
}

/** Aufklappbare Einzelheiten einer Bearbeitungssitzung. */
function SaveDetails({ details }: { details: Record<string, unknown> | null }) {
  const [open, setOpen] = useState(false)
  const lines = saveDetailLines(details)
  if (lines.length === 0) return null
  return (
    <span className="block">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="text-xs text-accent hover:underline">
        {open ? 'Details ausblenden' : 'Details'}
      </button>
      {open && (
        <ul className="mt-1 mb-0.5 pl-3 border-l-2 border-line text-xs text-ink2 space-y-0.5">
          {lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      )}
    </span>
  )
}

function csvCell(v: string): string {
  return /[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
}

/**
 * Aktivitätsprotokoll für Admins: wer hat wann was gemacht, mit IP und Browser bei Anmeldungen.
 * Einträge älter als ein Jahr löscht der Server.
 */
export default function ActivityDialog({ onClose, initialActor }: { onClose: () => void; initialActor?: string }) {
  const [accounts, setAccounts] = useState<api.AccountOverview[]>([])
  const [actor, setActor] = useState(initialActor ?? '')
  const [category, setCategory] = useState('')
  const [q, setQ] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [items, setItems] = useState<api.AuditEntry[] | null>(null)
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api.accountsOverview().then(setAccounts, () => {})
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const query = useCallback((p: number): api.AuditQuery => ({ page: p, perPage: PER_PAGE, actor, action: category, q: q.trim(), from, to }), [actor, category, q, from, to])

  // Bei geänderten Filtern neu laden (Suche leicht verzögert).
  useEffect(() => {
    let active = true
    const timer = setTimeout(() => {
      setLoading(true)
      setError(null)
      api
        .listAudit(query(1))
        .then((res) => {
          if (!active) return
          setItems(res.items)
          setHasMore(res.hasMore)
          setPage(1)
        }, (err) => active && setError(errorMessage(err)))
        .finally(() => active && setLoading(false))
    }, 250)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [query])

  const more = async () => {
    setLoading(true)
    try {
      const res = await api.listAudit(query(page + 1))
      setItems((prev) => [...(prev ?? []), ...res.items])
      setHasMore(res.hasMore)
      setPage(page + 1)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  const exportCsv = async () => {
    setLoading(true)
    try {
      const all: api.AuditEntry[] = []
      for (let p = 1; p <= 50; p++) {
        const res = await api.listAudit({ ...query(p), perPage: 200 })
        all.push(...res.items)
        if (!res.hasMore) break
      }
      const rows = [['Zeitpunkt', 'Person', 'Aktion', 'Beschreibung', 'Details', 'Ziel', 'IP', 'Browser']]
      for (const e of all) rows.push([formatExact(e.created), e.actorName, e.action, describe(e), e.action === 'project_saved' ? saveDetailLines(e.details).join(' | ') : '', e.targetName, e.ip, e.userAgent])
      const blob = new Blob(['﻿' + rows.map((r) => r.map((c) => csvCell(c ?? '')).join(';')).join('\n')], { type: 'text/csv;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `Aktivitaet_${new Date().toISOString().slice(0, 10)}.csv`
      a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center px-4" style={{ zIndex: Z.modals }} onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label="Aktivität"
        className="bg-white rounded-2xl shadow-xl w-full max-w-5xl p-5 h-[92vh] flex flex-col"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-semibold text-ink">Aktivität</h2>
            <p className="text-xs text-ink3">
              Wer hat wann was gemacht – Anmeldungen mit IP-Adresse und Browser, Projekte, Freigaben, Teams und Accounts. Einträge werden ein Jahr aufbewahrt.
            </p>
          </div>
          <button onClick={onClose} className={btn('ghost', 'icon', 'text-base')} title="Schließen">
            ×
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 mb-2">
          <select value={actor} onChange={(e) => setActor(e.target.value)} className={field} aria-label="Person">
            <option value="">Alle Personen</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name || a.email}
              </option>
            ))}
          </select>
          <input type="search" placeholder="Suchen (Name, Projekt, IP)" value={q} onChange={(e) => setQ(e.target.value)} className={`${field} flex-1 min-w-[160px]`} aria-label="Suchen" />
          <label className="text-xs text-ink3 flex items-center gap-1">
            von <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={field} />
          </label>
          <label className="text-xs text-ink3 flex items-center gap-1">
            bis <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={field} />
          </label>
          <button onClick={() => void exportCsv()} disabled={loading} className={btn('outline', 'sm')} title="Alle gefilterten Einträge als CSV herunterladen">
            CSV
          </button>
        </div>
        <div className="flex flex-wrap gap-1 mb-3" role="group" aria-label="Kategorie">
          {CATEGORIES.map(([id, label]) => (
            <button key={id} onClick={() => setCategory(id)} aria-pressed={category === id} className={btn(category === id ? 'dark' : 'outline', 'sm')}>
              {label}
            </button>
          ))}
        </div>

        {error && <p className="mb-2 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}

        <div className="flex-1 overflow-y-auto border-t border-line">
          {items === null && loading && <p className="py-3 text-sm text-ink3">Lade…</p>}
          {items?.length === 0 && <p className="py-6 text-sm text-ink3 text-center">Keine Einträge für diese Auswahl.</p>}
          <ul className="divide-y divide-line">
            {items?.map((e) => (
              <li key={e.id} className="py-2 px-1 grid grid-cols-1 md:grid-cols-[150px_minmax(0,1fr)_200px] gap-x-3 gap-y-0.5 text-sm">
                <span className="text-xs text-ink3 tabular-nums">{formatExact(e.created)}</span>
                <span className={`min-w-0 ${e.action === 'login_failed' ? 'text-minus' : 'text-ink'}`}>
                  <button className="font-medium hover:underline" onClick={() => e.actorId && setActor(e.actorId)} title="Nur diese Person anzeigen">
                    {e.actorName || 'Unbekannt'}
                  </button>{' '}
                  {describe(e)}
                  {e.action === 'project_saved' && <SaveDetails details={e.details} />}
                </span>
                <span className="text-xs text-ink3 truncate" title={e.userAgent}>
                  {[e.ip, browserLabel(e.userAgent)].filter(Boolean).join(' · ')}
                </span>
              </li>
            ))}
          </ul>
          {hasMore && (
            <div className="py-3 text-center">
              <button onClick={() => void more()} disabled={loading} className={btn('outline', 'sm')}>
                {loading ? 'Lade…' : 'Ältere Einträge laden'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
