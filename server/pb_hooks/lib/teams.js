/// <reference path="../../pb_data/types.d.ts" />
// Helfer für Teams (teams.pb.js). Eigene Datei, weil PocketBase jeden Hook-Handler isoliert ausführt.

function isAdmin(e) {
  return ["admin", "superadmin"].includes(e.auth.getString("role"))
}

function findTeam(app, id) {
  try {
    return app.findRecordById("teams", id)
  } catch {
    throw new NotFoundError("Team nicht gefunden.")
  }
}

/** "leader" | "member" | null */
function roleIn(team, userId) {
  if (team.getStringSlice("leaders").includes(userId)) return "leader"
  if (team.getStringSlice("members").includes(userId)) return "member"
  return null
}

/** Team aus dem Pfad – nur für Mitglieder und Admins sichtbar. `canManage`: Leitung oder Admin. */
function teamForCaller(e) {
  const team = findTeam(e.app, e.request.pathValue("id"))
  const role = roleIn(team, e.auth.id)
  const admin = isAdmin(e)
  if (!role && !admin) throw new NotFoundError("Team nicht gefunden.")
  return { team, role, canManage: role === "leader" || admin }
}

function describe(app, team, callerId) {
  const people = []
  for (const [field, role] of [["leaders", "leader"], ["members", "member"]]) {
    for (const id of team.getStringSlice(field)) {
      try {
        const u = app.findRecordById("users", id)
        people.push({ id, email: u.email(), name: u.getString("name"), role })
      } catch {
        // Account gelöscht
      }
    }
  }
  people.sort((a, b) => (a.role === b.role ? (a.name || a.email).localeCompare(b.name || b.email, "de") : a.role === "leader" ? -1 : 1))
  return {
    id: team.id,
    name: team.getString("name"),
    created: team.getString("created"),
    myRole: roleIn(team, callerId),
    members: people,
    projects: app.countRecords("projects", $dbx.hashExp({ team: team.id })),
  }
}

/** Setzt die Rolle einer Person im Team (null = entfernen). */
function setRole(team, userId, role) {
  const leaders = team.getStringSlice("leaders").filter((id) => id !== userId)
  const members = team.getStringSlice("members").filter((id) => id !== userId)
  if (role === "leader") leaders.push(userId)
  if (role === "member") members.push(userId)
  team.set("leaders", leaders)
  team.set("members", members)
}

module.exports = { isAdmin, findTeam, roleIn, teamForCaller, describe, setRole }
