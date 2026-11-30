/// <reference path="../pb_data/types.d.ts" />
// Teams und Aktivitätsprotokoll (30.11.2026).
//
// - teams: Name, Leitungen (leaders) und Mitglieder (members). Ein Team ist ein eigener Bereich:
//   Projekte mit projects.team sehen und bearbeiten alle Mitglieder; Leitungen haben dort
//   Eigentümer-Rechte (Mitglieder verwalten, löschen). Admins sehen alle Teams.
//   Schreiben nur über die Routen in pb_hooks/teams.pb.js (keine create/update/delete-Regeln).
// - projects.team: optional. Leer = privates Projekt wie bisher (Eigentümer + Freigaben).
//   Wer `team` setzen darf, prüft pb_hooks/teams.pb.js.
// - audit_log: wer hat wann was gemacht (Anmeldungen samt IP und Browser, Projekte, Accounts, Teams).
//   Nur Admins lesen es (über /api/stadthalle/audit), schreiben nur die Hooks. Einträge älter
//   als ein Jahr löscht ein täglicher Cron-Job (pb_hooks/audit.pb.js).
// - users.lastSeen: letzte Aktivität (Token-Erneuerung); lastLogin ist ab jetzt nur echte Anmeldungen.
migrate((app) => {
  const users = app.findCollectionByNameOrId("users")
  if (!users.fields.getByName("lastSeen")) users.fields.add(new DateField({ name: "lastSeen" }))
  const NO_SYSTEM_FIELDS =
    "@request.body.lastLogin:isset = false && @request.body.invitedAt:isset = false && @request.body.lastSeen:isset = false"
  users.updateRule = users.updateRule.split("@request.body.lastLogin:isset = false && @request.body.invitedAt:isset = false").join(NO_SYSTEM_FIELDS)
  users.createRule = users.createRule.split("@request.body.lastLogin:isset = false && @request.body.invitedAt:isset = false").join(NO_SYSTEM_FIELDS)
  app.save(users)

  const ADMIN = '(@request.auth.role = "admin" || @request.auth.role = "superadmin")'

  let teams
  try {
    teams = app.findCollectionByNameOrId("teams")
  } catch {
    teams = new Collection({
      type: "base",
      name: "teams",
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        { name: "name", type: "text", required: true, max: 120 },
        { name: "leaders", type: "relation", collectionId: users.id, maxSelect: 999 },
        { name: "members", type: "relation", collectionId: users.id, maxSelect: 999 },
        { name: "created", type: "autodate", onCreate: true },
        { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
      ],
    })
  }
  teams.listRule = `@request.auth.id != "" && (members:each ?= @request.auth.id || leaders:each ?= @request.auth.id || ${ADMIN})`
  teams.viewRule = teams.listRule
  app.save(teams)

  const projects = app.findCollectionByNameOrId("projects")
  if (!projects.fields.getByName("team")) {
    projects.fields.add(new RelationField({ name: "team", collectionId: teams.id, maxSelect: 1, cascadeDelete: false }))
  }
  const IN_TEAM = '(team.members.id ?= @request.auth.id || team.leaders.id ?= @request.auth.id)'
  const LEADS_TEAM = "team.leaders.id ?= @request.auth.id"
  const NO_MEMBERSHIP_CHANGES =
    "@request.body.owner:isset = false && @request.body.editors:isset = false && @request.body.viewers:isset = false && @request.body.team:isset = false"
  projects.listRule = `@request.auth.id != "" && (owner = @request.auth.id || editors:each ?= @request.auth.id || viewers:each ?= @request.auth.id || ${IN_TEAM} || ${ADMIN})`
  projects.viewRule = projects.listRule
  // `team` beim Anlegen prüft der Hook (Mitglied des Teams oder Admin).
  projects.createRule = '@request.auth.id != "" && @request.body.owner = @request.auth.id'
  projects.updateRule = `@request.auth.id != "" && (((owner = @request.auth.id || ${LEADS_TEAM} || ${ADMIN}) && @request.body.team:isset = false) || ((editors:each ?= @request.auth.id || ${IN_TEAM}) && ${NO_MEMBERSHIP_CHANGES}))`
  projects.deleteRule = `@request.auth.id != "" && (owner = @request.auth.id || ${LEADS_TEAM} || ${ADMIN})`
  app.save(projects)

  const P_IN_TEAM = "(project.team.members.id ?= @request.auth.id || project.team.leaders.id ?= @request.auth.id)"
  const PROJECT_READ = `@request.auth.id != "" && (project.owner = @request.auth.id || project.editors:each ?= @request.auth.id || project.viewers:each ?= @request.auth.id || ${P_IN_TEAM} || ${ADMIN})`
  const PROJECT_WRITE = `@request.auth.id != "" && (project.owner = @request.auth.id || project.editors:each ?= @request.auth.id || ${P_IN_TEAM} || ${ADMIN})`
  const versions = app.findCollectionByNameOrId("project_versions")
  versions.listRule = PROJECT_READ
  versions.viewRule = PROJECT_READ
  versions.createRule = `${PROJECT_WRITE} && @request.body.createdBy = @request.auth.id`
  versions.updateRule = `${PROJECT_WRITE} && @request.body.project:isset = false`
  versions.deleteRule = PROJECT_WRITE
  app.save(versions)

  // Echte Besucher-IP fürs Protokoll: PocketBase steht hinter Caddy (nur 127.0.0.1 erreichbar), Caddy hängt die
  // IP der Anfrage rechts an X-Forwarded-For an. Nur setzen, wenn im Admin-Bereich noch nichts eingetragen ist.
  const settings = app.settings()
  if (!settings.trustedProxy.headers || settings.trustedProxy.headers.length === 0) {
    settings.trustedProxy.headers = ["X-Forwarded-For"]
    settings.trustedProxy.useLeftmostIP = false
    app.save(settings)
  }

  if (!app.hasTable("audit_log")) {
    app.save(
      new Collection({
        type: "base",
        name: "audit_log",
        listRule: null,
        viewRule: null,
        createRule: null,
        updateRule: null,
        deleteRule: null,
        fields: [
          { name: "action", type: "text", required: true, max: 60 },
          // Kein Relationsfeld: Einträge sollen bleiben, auch wenn der Account gelöscht wird.
          { name: "actorId", type: "text", max: 30 },
          { name: "actorName", type: "text", max: 200 },
          { name: "targetType", type: "text", max: 30 },
          { name: "targetId", type: "text", max: 60 },
          { name: "targetName", type: "text", max: 300 },
          { name: "details", type: "json", maxSize: 20000 },
          { name: "ip", type: "text", max: 80 },
          { name: "userAgent", type: "text", max: 400 },
          { name: "created", type: "autodate", onCreate: true },
        ],
        indexes: [
          "CREATE INDEX idx_audit_created ON audit_log (created)",
          "CREATE INDEX idx_audit_actor ON audit_log (actorId, created)",
          "CREATE INDEX idx_audit_target ON audit_log (targetId, created)",
        ],
      }),
    )
  }
})
