import { parseDate } from '../backend/pb'

/** Grobe Browser- und Systemangabe aus dem User-Agent. */
export function browserLabel(ua: string): string {
  if (!ua) return ''
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : ua.split(' ')[0]
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  return os ? `${browser} · ${os}` : browser
}

export function formatExact(iso: string): string {
  if (!iso) return ''
  return new Date(parseDate(iso)).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'medium' })
}

function names(list: unknown, count: unknown, max = 6): string {
  const arr = Array.isArray(list) ? list.map(String) : []
  const total = typeof count === 'number' ? count : arr.length
  const shown = arr.slice(0, max).join(', ')
  return total > Math.min(arr.length, max) ? `${shown} … (${total})` : shown
}

/** Uhrzeit (ohne Datum) eines Server-Zeitstempels. */
export function formatTime(iso: string): string {
  if (!iso) return ''
  return new Date(parseDate(iso)).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
}

/** Einzelne Zeilen zu einer Bearbeitungssitzung (project_saved): was wurde am Plan geändert. */
export function saveDetailLines(details: Record<string, unknown> | null): string[] {
  const d = details ?? {}
  const lines: string[] = []
  const list = (key: string) => (Array.isArray(d[key]) ? (d[key] as unknown[]).map(String) : [])
  if (list('added').length) lines.push(`Hinzugefügt: ${names(d.added, d.addedCount)}`)
  if (list('removed').length) lines.push(`Entfernt: ${names(d.removed, d.removedCount)}`)
  if (list('moved').length) lines.push(`Verschoben/gedreht: ${names(d.moved, d.movedCount)}${list('movedIn').length ? ` (Phase ${list('movedIn').join(', ')})` : ''}`)
  if (list('changed').length) lines.push(`Geändert: ${names(d.changed, d.changedCount)}${list('fields').length ? ` – ${list('fields').join(', ')}` : ''}`)
  if (list('phasesAdded').length) lines.push(`Neue Phase: ${list('phasesAdded').join(', ')}`)
  if (list('phasesRemoved').length) lines.push(`Phase gelöscht: ${list('phasesRemoved').join(', ')}`)
  if (list('phasesRenamed').length) lines.push(`Phase umbenannt: ${list('phasesRenamed').join(', ')}`)
  if (list('phaseNotes').length) lines.push(`Phasen-Notiz geändert: ${list('phaseNotes').join(', ')}`)
  return lines
}

/** Kurzfassung einer Bearbeitungssitzung in einer Zeile (für die Liste und den CSV-Export). */
export function saveSummary(e: { created: string; details: Record<string, unknown> | null }): string {
  const d = e.details ?? {}
  const parts: string[] = []
  const n = (key: string) => (typeof d[`${key}Count`] === 'number' ? (d[`${key}Count`] as number) : Array.isArray(d[key]) ? (d[key] as unknown[]).length : 0)
  if (n('added')) parts.push(`${n('added')} hinzugefügt`)
  if (n('removed')) parts.push(`${n('removed')} entfernt`)
  if (n('moved')) parts.push(`${n('moved')} verschoben`)
  if (n('changed')) parts.push(`${n('changed')} geändert`)
  const until = typeof d.until === 'string' ? formatTime(d.until) : ''
  const start = formatTime(e.created)
  const span = until && until !== start ? `${start}–${until} Uhr` : ''
  const saves = typeof d.saves === 'number' && d.saves > 1 ? `${d.saves}× gespeichert` : ''
  return [parts.join(', '), span, saves].filter(Boolean).join(' · ')
}
