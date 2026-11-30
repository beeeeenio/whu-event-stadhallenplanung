/// <reference path="../../pb_data/types.d.ts" />
// Aktivitätsprotokoll (audit_log, Migration 1791159100_teams_and_audit.js): Helfer für alle Hooks.
// Fehler beim Protokollieren brechen die eigentliche Aktion nie ab.

const RETENTION_DAYS = 365
// Automatisches Speichern passiert ständig: pro Person und Projekt höchstens ein Eintrag in diesem Abstand.
const SAVE_THROTTLE_MINUTES = 15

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

module.exports = { RETENTION_DAYS, SAVE_THROTTLE_MINUTES, nameOf, log, recentlyLogged, describe }
