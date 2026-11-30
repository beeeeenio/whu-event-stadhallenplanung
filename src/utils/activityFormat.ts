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
