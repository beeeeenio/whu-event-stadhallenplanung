/// <reference path="../../pb_data/types.d.ts" />
// Vergleicht zwei Plan-Stände (projects.data) fürs Aktivitätsprotokoll: welche Objekte und Phasen
// hinzugekommen, entfernt, verschoben oder geändert wurden. Nur Namen und Zähler, keine Inhalte.

const MAX_NAMES = 25

function parse(raw) {
  if (!raw) return null
  if (typeof raw === "object") return raw
  try {
    return JSON.parse(String(raw))
  } catch {
    return null
  }
}

function labelOf(item) {
  if (!item) return "?"
  return String(item.label || item.letterText || item.type || "Objekt").slice(0, 80)
}

function same(a, b) {
  return JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b)
}

// Felder eines Objekts, die nicht die Lage betreffen (Lage steckt in phaseData).
function propsOf(item) {
  const out = {}
  for (const k in item) if (k !== "phaseData" && k !== "id") out[k] = item[k]
  return out
}

const FIELD_LABELS = {
  label: "Name",
  width: "Größe",
  height: "Größe",
  seats: "Plätze",
  color: "Farbe",
  level: "Geschoss",
  grid: "Reihen",
  note: "Notiz",
  nivtecData: "Podest",
  visiovaFrames: "Rahmen",
  frameHeight: "Höhe",
  heightM: "Höhe",
  forexPrints: "Druck",
  printImage: "Druck",
  letterText: "Text",
  locked: "Sperre",
  type: "Typ",
}

/** Ergebnis: { added, removed, moved, changed, fields, phasesAdded, phasesRemoved, phasesRenamed, phaseNotes, renamedEvent } – leere Teile fehlen. */
function diff(oldRaw, newRaw) {
  const a = parse(oldRaw) || {}
  const b = parse(newRaw) || {}
  const ai = a.items || {}
  const bi = b.items || {}
  const phaseName = {}
  for (const p of a.phases || []) phaseName[p.id] = p.name
  for (const p of b.phases || []) phaseName[p.id] = p.name

  const r = { added: [], removed: [], moved: [], changed: [], fields: [], movedIn: [] }
  const fields = {}
  const movedIn = {}
  for (const id in bi) {
    const n = bi[id]
    const o = ai[id]
    if (!o) {
      r.added.push(labelOf(n))
      continue
    }
    const pa = o.phaseData || {}
    const pb = n.phaseData || {}
    let moved = false
    const keys = {}
    for (const k in pa) keys[k] = true
    for (const k in pb) keys[k] = true
    for (const k in keys) {
      if (!same(pa[k], pb[k])) {
        moved = true
        if (phaseName[k]) movedIn[phaseName[k]] = true
      }
    }
    if (moved) r.moved.push(labelOf(n))
    const po = propsOf(o)
    const pn = propsOf(n)
    const pk = {}
    for (const k in po) pk[k] = true
    for (const k in pn) pk[k] = true
    let changed = false
    for (const k in pk) {
      if (!same(po[k], pn[k])) {
        changed = true
        fields[FIELD_LABELS[k] || k] = true
      }
    }
    if (changed) r.changed.push(labelOf(n))
  }
  for (const id in ai) if (!bi[id]) r.removed.push(labelOf(ai[id]))
  r.fields = Object.keys(fields)
  r.movedIn = Object.keys(movedIn)

  const pa = {}
  for (const p of a.phases || []) pa[p.id] = p
  const pbm = {}
  for (const p of b.phases || []) pbm[p.id] = p
  r.phasesAdded = []
  r.phasesRemoved = []
  r.phasesRenamed = []
  r.phaseNotes = []
  for (const id in pbm) {
    if (!pa[id]) r.phasesAdded.push(pbm[id].name)
    else {
      if (pa[id].name !== pbm[id].name) r.phasesRenamed.push(`${pa[id].name} → ${pbm[id].name}`)
      if ((pa[id].note || "") !== (pbm[id].note || "")) r.phaseNotes.push(pbm[id].name)
    }
  }
  for (const id in pa) if (!pbm[id]) r.phasesRemoved.push(pa[id].name)
  if (a.eventName !== undefined && b.eventName !== undefined && a.eventName !== b.eventName) r.renamedEvent = true

  const out = {}
  for (const k in r) {
    if (Array.isArray(r[k])) {
      if (r[k].length) out[k] = r[k]
    } else if (r[k]) out[k] = r[k]
  }
  return out
}

/**
 * Listen sammeln: Namen zusammenführen (eindeutig, gekürzt) und zählen. `cumulative`: jedes Vorkommen
 * zählt (Hinzufügen/Entfernen); sonst nur neue Namen (dasselbe Objekt zweimal verschoben = 1).
 */
function addNames(target, key, names, cumulative) {
  if (!names || !names.length) return
  const list = target[key] || []
  let count = target[key + "Count"] || list.length
  for (const n of names) {
    const known = list.indexOf(n) >= 0
    if (cumulative || !known) count++
    if (!known && list.length < MAX_NAMES) list.push(n)
  }
  target[key] = list
  target[key + "Count"] = count
}

function addSet(target, key, names) {
  if (!names || !names.length) return
  const list = target[key] || []
  for (const n of names) if (list.indexOf(n) < 0) list.push(n)
  target[key] = list
}

/** Neue Änderungen in die Details eines bestehenden Eintrags einrechnen. */
function merge(details, d) {
  const out = Object.assign({}, details || {})
  addNames(out, "added", d.added, true)
  addNames(out, "removed", d.removed, true)
  addNames(out, "moved", d.moved, false)
  addNames(out, "changed", d.changed, false)
  for (const k of ["fields", "movedIn", "phasesAdded", "phasesRemoved", "phasesRenamed", "phaseNotes"]) addSet(out, k, d[k])
  if (d.renamedEvent) out.renamedEvent = true
  return out
}

function isEmpty(d) {
  return Object.keys(d).length === 0
}

module.exports = { diff, merge, isEmpty }
