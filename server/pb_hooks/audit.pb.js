/// <reference path="../pb_data/types.d.ts" />
// Aktivitätsprotokoll (30.11.2026): wer hat wann was gemacht. Lesen nur Admins.
// Tabelle: pb_migrations/1791159100_teams_and_audit.js. Helfer: lib/audit.js.
// Aktionen aus eigenen Routen (Einladen, Teams, Freigaben …) protokollieren die Routen selbst.

// ---------- Anmeldungen ----------

// Fehlgeschlagene Anmeldungen (falsches Passwort, unbekannte Adresse) mit IP und Browser.
onRecordAuthWithPasswordRequest((e) => {
  const audit = require(`${__hooks}/lib/audit.js`)
  try {
    e.next()
  } catch (err) {
    const target = e.record ? { type: "user", id: e.record.id, name: audit.nameOf(e.record) } : { type: "user", id: "", name: String(e.identity || "") }
    audit.log(e.app, e, "login_failed", target, null, e.record || null)
    throw err
  }
}, "users")

// ---------- Projekte ----------

onRecordCreateRequest((e) => {
  e.next()
  const audit = require(`${__hooks}/lib/audit.js`)
  audit.log(e.app, e, "project_created", { type: "project", id: e.record.id, name: e.record.getString("name") }, e.record.getString("team") ? { team: e.record.getString("team") } : null)
}, "projects")

onRecordUpdateRequest((e) => {
  // projects.pb.js ersetzt e.app während des Speicherns durch die (danach beendete) Transaktion.
  const app = e.app
  const before = e.record.original()
  const oldName = before.getString("name")
  const body = e.requestInfo().body
  const oldData = body.data !== undefined ? before.getString("data") : null
  e.next()
  const audit = require(`${__hooks}/lib/audit.js`)
  const target = { type: "project", id: e.record.id, name: e.record.getString("name") }
  const newName = e.record.getString("name")
  if (oldName !== newName) audit.log(app, e, "project_renamed", target, { from: oldName, to: newName })
  if (body.data !== undefined && e.auth) audit.logSave(app, e, target, oldData, e.record.getString("data"), e.record.getInt("version"))
}, "projects")

// Wer hat ein Projekt geöffnet (pro Person und Projekt höchstens alle 30 Minuten ein Eintrag).
onRecordViewRequest((e) => {
  e.next()
  if (!e.auth || e.auth.collection().name !== "users") return
  const audit = require(`${__hooks}/lib/audit.js`)
  if (audit.recentlyLogged(e.app, e.auth.id, "project_opened", e.record.id, audit.OPEN_THROTTLE_MINUTES)) return
  audit.log(e.app, e, "project_opened", { type: "project", id: e.record.id, name: e.record.getString("name") }, null)
}, "projects")

onRecordDeleteRequest((e) => {
  const target = { type: "project", id: e.record.id, name: e.record.getString("name") }
  e.next()
  const audit = require(`${__hooks}/lib/audit.js`)
  audit.log(e.app, e, "project_deleted", target, null)
}, "projects")

onRecordCreateRequest((e) => {
  e.next()
  const audit = require(`${__hooks}/lib/audit.js`)
  let projectName = ""
  try {
    projectName = e.app.findRecordById("projects", e.record.getString("project")).getString("name")
  } catch {}
  audit.log(e.app, e, "version_created", { type: "project", id: e.record.getString("project"), name: projectName }, { version: e.record.getString("name") })
}, "project_versions")

onRecordDeleteRequest((e) => {
  const projectId = e.record.getString("project")
  const versionName = e.record.getString("name")
  e.next()
  const audit = require(`${__hooks}/lib/audit.js`)
  let projectName = ""
  try {
    projectName = e.app.findRecordById("projects", projectId).getString("name")
  } catch {}
  audit.log(e.app, e, "version_deleted", { type: "project", id: projectId, name: projectName }, { version: versionName })
}, "project_versions")

// ---------- Accounts (direkte Änderungen über die Collection: Rolle, Sperren, Passwort, Löschen) ----------

onRecordCreateRequest((e) => {
  e.next()
  const audit = require(`${__hooks}/lib/audit.js`)
  audit.log(e.app, e, "account_created", { type: "user", id: e.record.id, name: audit.nameOf(e.record) }, { role: e.record.getString("role") || "user" })
}, "users")

onRecordUpdateRequest((e) => {
  const before = e.record.original()
  const body = e.requestInfo().body
  e.next()
  const audit = require(`${__hooks}/lib/audit.js`)
  const target = { type: "user", id: e.record.id, name: audit.nameOf(e.record) }
  if (before.getString("role") !== e.record.getString("role")) {
    audit.log(e.app, e, "account_role", target, { from: before.getString("role") || "user", to: e.record.getString("role") || "user" })
  }
  if (before.getBool("disabled") !== e.record.getBool("disabled")) {
    audit.log(e.app, e, e.record.getBool("disabled") ? "account_disabled" : "account_enabled", target, null)
  }
  if (body.password !== undefined) {
    audit.log(e.app, e, "account_password", target, null)
  }
  if (before.getString("name") !== e.record.getString("name")) {
    audit.log(e.app, e, "account_renamed", target, { from: before.getString("name"), to: e.record.getString("name") })
  }
}, "users")

onRecordDeleteRequest((e) => {
  const audit = require(`${__hooks}/lib/audit.js`)
  const target = { type: "user", id: e.record.id, name: audit.nameOf(e.record) }
  e.next()
  audit.log(e.app, e, "account_deleted", target, null)
}, "users")

// ---------- Lesen (nur Admins) ----------

// Query: page, perPage (max 200), actor (Account-ID), target (ID), action (Präfix, z. B. "login"),
// q (Freitext in Namen), from/to (Datum JJJJ-MM-TT).
routerAdd("GET", "/api/stadthalle/audit", (e) => {
  const a = require(`${__hooks}/lib/accounts.js`)
  const audit = require(`${__hooks}/lib/audit.js`)
  a.requireAdmin(e)
  const q = e.requestInfo().query
  const page = Math.max(1, parseInt(q.page || "1", 10) || 1)
  const perPage = Math.min(200, Math.max(1, parseInt(q.perPage || "50", 10) || 50))
  const parts = []
  const params = {}
  if (q.actor) {
    parts.push("actorId = {:actor}")
    params.actor = String(q.actor)
  }
  if (q.target) {
    parts.push("targetId = {:target}")
    params.target = String(q.target)
  }
  if (q.action) {
    parts.push("action ~ {:action}")
    params.action = String(q.action) + "%"
  }
  if (q.q) {
    parts.push("(actorName ~ {:q} || targetName ~ {:q} || ip ~ {:q})")
    params.q = String(q.q)
  }
  if (q.from) {
    parts.push("created >= {:from}")
    params.from = String(q.from) + " 00:00:00"
  }
  if (q.to) {
    parts.push("created <= {:to}")
    params.to = String(q.to) + " 23:59:59.999"
  }
  // Admins sehen keine Einträge des Super-Admins (wie in der Benutzerverwaltung), der Super-Admin alles.
  if (e.auth.getString("role") !== "superadmin") {
    const supers = e.app.findAllRecords("users", $dbx.hashExp({ role: "superadmin" })).map((u) => u.id)
    supers.forEach((id, i) => {
      parts.push(`actorId != {:s${i}}`)
      params[`s${i}`] = id
    })
  }
  const filter = parts.join(" && ")
  const items = e.app.findRecordsByFilter("audit_log", filter || "id != ''", "-created", perPage + 1, (page - 1) * perPage, params)
  const hasMore = items.length > perPage
  return e.json(200, { page, perPage, hasMore, items: items.slice(0, perPage).map(audit.describe) })
}, $apis.requireAuth("users"))

// Anmeldungen eines Accounts (für die Benutzerverwaltung).
routerAdd("GET", "/api/stadthalle/accounts/{id}/logins", (e) => {
  const a = require(`${__hooks}/lib/accounts.js`)
  const audit = require(`${__hooks}/lib/audit.js`)
  a.requireAdmin(e)
  const user = a.findAccount(e.app, e.request.pathValue("id"))
  if (!a.canSee(e.auth.getString("role"), user.getString("role"))) throw new NotFoundError("Account nicht gefunden.")
  const items = e.app.findRecordsByFilter("audit_log", "actorId = {:u} && (action = 'login' || action = 'login_failed')", "-created", 100, 0, { u: user.id })
  return e.json(200, items.map(audit.describe))
}, $apis.requireAuth("users"))

// ---------- Aufräumen ----------

// Täglich um 03:17: Einträge älter als ein Jahr löschen.
cronAdd("stadthalle_audit_cleanup", "17 3 * * *", () => {
  const audit = require(`${__hooks}/lib/audit.js`)
  const cutoff = new Date(Date.now() - audit.RETENTION_DAYS * 86400000).toISOString().replace("T", " ")
  try {
    $app.db().newQuery("DELETE FROM audit_log WHERE created < {:cutoff}").bind({ cutoff }).execute()
  } catch (err) {
    console.log("Protokoll aufräumen fehlgeschlagen: " + err)
  }
})
