/// <reference path="../../pb_data/types.d.ts" />
// Aktivitätsprotokoll (audit_log, Migration 1791159100_teams_and_audit.js): Helfer für alle Hooks.
// Fehler beim Protokollieren brechen die eigentliche Aktion nie ab.

const RETENTION_DAYS = 365
// Automatisches Speichern passiert ständig: Speichervorgänge einer Person an einem Projekt mit weniger als
// dieser Pause dazwischen landen in einem Eintrag („Bearbeitungssitzung“) samt allen Änderungen.
const SESSION_GAP_MINUTES = 10
// Eine Sitzung endet spätestens nach dieser Dauer, damit lange Arbeitstage in mehrere Einträge zerfallen.
const SESSION_MAX_MINUTES = 60
const OPEN_THROTTLE_MINUTES = 30

function nameOf(record) {
  if (!record) return ""
  return record.getString("name") || (record.email ? record.email() : "")
}

/**
 * Schreibt einen Eintrag. `e` ist das Request-Event (für Person, IP, Browser) oder null.
 * `target`: { type, id, name }. `actor` überschreibt die angemeldete Person (z. B. beim Login).
 */
function log(app, e, action, target, details, actor) {
  try {
    const who = actor || (e && e.auth) || null
    const record = new Record(app.findCollectionByNameOrId("audit_log"))
    record.set("action", action)
    record.set("actorId", who ? who.id : "")
    record.set("actorName", who ? nameOf(who) : "")
    if (target) {
      record.set("targetType", target.type || "")
      record.set("targetId", target.id || "")
      record.set("targetName", String(target.name || "").slice(0, 300))
    }
    if (details) record.set("details", details)
    if (e) {
      try {
        record.set("ip", e.realIP())
      } catch {}
      try {
        // requestInfo() gibt es auch bei Record-Hooks (dort ist e.request nicht erreichbar).
        record.set("userAgent", String(e.requestInfo().headers["user_agent"] || "").slice(0, 400))
      } catch {}
    }
    app.save(record)
  } catch (err) {
    console.log("Protokoll-Eintrag fehlgeschlagen: " + err)
  }
}

/** Gab es von dieser Person zu diesem Ziel in den letzten Minuten schon einen Eintrag dieser Art? */
function recentlyLogged(app, actorId, action, targetId, minutes) {
  try {
    const since = new Date(Date.now() - minutes * 60000).toISOString().replace("T", " ")
    app.findFirstRecordByFilter("audit_log", "actorId = {:a} && action = {:act} && targetId = {:t} && created >= {:s}", {
      a: actorId,
      act: action,
      t: targetId,
      s: since,
    })
    return true
  } catch {
    return false
  }
}

function sqlTime(ms) {
  return new Date(ms).toISOString().replace("T", " ")
}

/**
 * Speichern eines Plans protokollieren: Änderungen gegenüber dem vorherigen Stand ermitteln und in die
 * laufende Bearbeitungssitzung dieser Person einrechnen (oder eine neue beginnen).
 */
function logSave(app, e, target, oldData, newData, version) {
  try {
    const plandiff = require(`${__hooks}/lib/plandiff.js`)
    const d = plandiff.diff(oldData, newData)
    const now = Date.now()
    let current = null
    try {
      const rows = app.findRecordsByFilter(
        "audit_log",
        "actorId = {:a} && action = 'project_saved' && targetId = {:t} && created >= {:s}",
        "-created",
        1,
        0,
        { a: e.auth.id, t: target.id, s: sqlTime(now - SESSION_MAX_MINUTES * 60000) },
      )
      current = rows.length ? rows[0] : null
    } catch {}
    if (current) {
      let details = {}
      try {
        details = JSON.parse(current.getString("details") || "{}") || {}
      } catch {}
      const last = Date.parse(String(details.until || current.getString("created")).replace(" ", "T"))
      if (!isNaN(last) && now - last <= SESSION_GAP_MINUTES * 60000) {
        const merged = plandiff.merge(details, d)
        merged.saves = (details.saves || 1) + 1
        merged.version = version
        merged.until = sqlTime(now)
        current.set("details", merged)
        current.set("targetName", String(target.name || "").slice(0, 300))
        app.save(current)
        return
      }
    }
    const details = plandiff.merge({}, d)
    details.saves = 1
    details.version = version
    details.until = sqlTime(now)
    log(app, e, "project_saved", target, details)
  } catch (err) {
    console.log("Protokoll (Speichern) fehlgeschlagen: " + err)
  }
}

function describe(r) {
  return {
    id: r.id,
    created: r.getString("created"),
    action: r.getString("action"),
    actorId: r.getString("actorId"),
    actorName: r.getString("actorName"),
    targetType: r.getString("targetType"),
    targetId: r.getString("targetId"),
    targetName: r.getString("targetName"),
    details: r.get("details"),
    ip: r.getString("ip"),
    userAgent: r.getString("userAgent"),
  }
}

module.exports = { RETENTION_DAYS, SESSION_GAP_MINUTES, OPEN_THROTTLE_MINUTES, nameOf, log, logSave, recentlyLogged, describe }
