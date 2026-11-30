/// <reference path="../pb_data/types.d.ts" />
// Teams (30.11.2026): eigener Bereich für Projekte. Admins legen Teams an und löschen sie;
// Leitungen und Admins fügen Mitglieder hinzu, entfernen sie und benennen das Team um.
// Mitglieder sehen und bearbeiten alle Projekte des Teams, Leitungen haben dort Eigentümer-Rechte.
// Tabelle und Regeln: pb_migrations/1791159100_teams_and_audit.js. Helfer: lib/teams.js.

routerAdd("GET", "/api/stadthalle/teams", (e) => {
  const t = require(`${__hooks}/lib/teams.js`)
  const all = e.app.findAllRecords("teams")
  const visible = t.isAdmin(e) ? all : all.filter((team) => t.roleIn(team, e.auth.id))
  const list = visible.map((team) => t.describe(e.app, team, e.auth.id))
  list.sort((a, b) => a.name.localeCompare(b.name, "de"))
  return e.json(200, list)
}, $apis.requireAuth("users"))

// Body: { name, leaderEmail? } – nur Admins.
routerAdd("POST", "/api/stadthalle/teams", (e) => {
  const t = require(`${__hooks}/lib/teams.js`)
  const m = require(`${__hooks}/lib/members.js`)
  const audit = require(`${__hooks}/lib/audit.js`)
  if (!t.isAdmin(e)) throw new ForbiddenError("Nur Admins legen Teams an.")
  const body = e.requestInfo().body
  const name = String(body.name || "").trim()
  if (!name) throw new BadRequestError("Bitte einen Teamnamen angeben.")
  const team = new Record(e.app.findCollectionByNameOrId("teams"))
  team.set("name", name)
  const leaderEmail = String(body.leaderEmail || "").trim().toLowerCase()
  if (leaderEmail) team.set("leaders", [m.findUser(e.app, leaderEmail).id])
  e.app.save(team)
  audit.log(e.app, e, "team_created", { type: "team", id: team.id, name }, leaderEmail ? { leader: leaderEmail } : null)
  return e.json(200, t.describe(e.app, team, e.auth.id))
}, $apis.requireAuth("users"))

// Body: { name }
routerAdd("PATCH", "/api/stadthalle/teams/{id}", (e) => {
  const t = require(`${__hooks}/lib/teams.js`)
  const audit = require(`${__hooks}/lib/audit.js`)
  const { team, canManage } = t.teamForCaller(e)
  if (!canManage) throw new ForbiddenError("Nur Team-Leitungen und Admins können das Team umbenennen.")
  const name = String(e.requestInfo().body.name || "").trim()
  if (!name) throw new BadRequestError("Bitte einen Teamnamen angeben.")
  const old = team.getString("name")
  team.set("name", name)
  e.app.save(team)
  audit.log(e.app, e, "team_renamed", { type: "team", id: team.id, name }, { from: old, to: name })
  return e.json(200, t.describe(e.app, team, e.auth.id))
}, $apis.requireAuth("users"))

// Nur Admins. Projekte des Teams werden wieder privat (bei ihren Eigentümern), nichts wird gelöscht.
routerAdd("DELETE", "/api/stadthalle/teams/{id}", (e) => {
  const t = require(`${__hooks}/lib/teams.js`)
  const audit = require(`${__hooks}/lib/audit.js`)
  if (!t.isAdmin(e)) throw new ForbiddenError("Nur Admins löschen Teams.")
  const team = t.findTeam(e.app, e.request.pathValue("id"))
  const name = team.getString("name")
  let released = 0
  e.app.runInTransaction((tx) => {
    for (const p of tx.findRecordsByFilter("projects", "team = {:t}", "", 0, 0, { t: team.id })) {
      p.set("team", "")
      tx.save(p)
      released++
    }
    tx.delete(team)
  })
  audit.log(e.app, e, "team_deleted", { type: "team", id: team.id, name }, { projects: released })
  return e.json(200, { ok: true, projects: released })
}, $apis.requireAuth("users"))

// Body: { email, role: "leader" | "member" } – fügt hinzu oder ändert die Rolle.
routerAdd("POST", "/api/stadthalle/teams/{id}/members", (e) => {
  const t = require(`${__hooks}/lib/teams.js`)
  const m = require(`${__hooks}/lib/members.js`)
  const audit = require(`${__hooks}/lib/audit.js`)
  const { team, canManage } = t.teamForCaller(e)
  if (!canManage) throw new ForbiddenError("Nur Team-Leitungen und Admins verwalten Mitglieder.")
  const body = e.requestInfo().body
  const email = String(body.email || "").trim().toLowerCase()
  const role = body.role === "leader" ? "leader" : "member"
  if (!m.EMAIL.test(email)) throw new BadRequestError("Ungültige E-Mail-Adresse.")
  const user = m.findUser(e.app, email)
  if (user.getBool("disabled")) throw new BadRequestError("Dieser Account ist gesperrt.")
  const before = t.roleIn(team, user.id)
  t.setRole(team, user.id, role)
  e.app.save(team)
  audit.log(e.app, e, "team_member_set", { type: "team", id: team.id, name: team.getString("name") }, { userId: user.id, userName: user.getString("name") || email, from: before, to: role })
  return e.json(200, t.describe(e.app, team, e.auth.id))
}, $apis.requireAuth("users"))

routerAdd("DELETE", "/api/stadthalle/teams/{id}/members/{userId}", (e) => {
  const t = require(`${__hooks}/lib/teams.js`)
  const audit = require(`${__hooks}/lib/audit.js`)
  const { team, canManage } = t.teamForCaller(e)
  const userId = e.request.pathValue("userId")
  if (!canManage && userId !== e.auth.id) throw new ForbiddenError("Nur Team-Leitungen und Admins entfernen Mitglieder.")
  let userName = userId
  try {
    const u = e.app.findRecordById("users", userId)
    userName = u.getString("name") || u.email()
  } catch {}
  t.setRole(team, userId, null)
  e.app.save(team)
  audit.log(e.app, e, userId === e.auth.id ? "team_left" : "team_member_removed", { type: "team", id: team.id, name: team.getString("name") }, { userId, userName })
  return e.json(200, t.describe(e.app, team, e.auth.id))
}, $apis.requireAuth("users"))

// Projekt einem Team zuordnen oder wieder privat machen. Body: { teamId } (leer = privat).
// Darf: Eigentümer, Leitung des bisherigen Teams oder Admin; das Ziel-Team muss das eigene sein (Admins: jedes).
routerAdd("POST", "/api/stadthalle/projects/{id}/team", (e) => {
  const t = require(`${__hooks}/lib/teams.js`)
  const m = require(`${__hooks}/lib/members.js`)
  const audit = require(`${__hooks}/lib/audit.js`)
  const { project, canManage } = m.projectForMember(e)
  if (!canManage) throw new ForbiddenError("Nur Eigentümer, Team-Leitungen und Admins können den Bereich ändern.")
  const teamId = String(e.requestInfo().body.teamId || "")
  let teamName = ""
  if (teamId) {
    const team = t.findTeam(e.app, teamId)
    if (!t.roleIn(team, e.auth.id) && !t.isAdmin(e)) throw new ForbiddenError("Du bist nicht Mitglied dieses Teams.")
    teamName = team.getString("name")
  }
  const from = project.getString("team")
  project.set("team", teamId)
  e.app.save(project)
  audit.log(e.app, e, "project_team", { type: "project", id: project.id, name: project.getString("name") }, { from, to: teamId, teamName })
  return e.json(200, { team: teamId, teamName })
}, $apis.requireAuth("users"))

// Neues Projekt direkt in einem Team: nur für Mitglieder dieses Teams (oder Admins).
onRecordCreateRequest((e) => {
  const teamId = e.record.getString("team")
  if (teamId && e.auth && !e.auth.isSuperuser()) {
    const t = require(`${__hooks}/lib/teams.js`)
    let team
    try {
      team = e.app.findRecordById("teams", teamId)
    } catch {
      throw new BadRequestError("Team nicht gefunden.")
    }
    if (!t.roleIn(team, e.auth.id) && !t.isAdmin(e)) throw new ForbiddenError("Du bist nicht Mitglied dieses Teams.")
  }
  e.next()
}, "projects")
