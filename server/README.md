# Stadthallen-Backend

PocketBase (ein Programm + SQLite) für Login, gemeinsame Projekte, Versionen
und Vorlagen. Läuft vollständig getrennt von allem anderen auf dem Server:
eigener Systembenutzer `stadthalle`, eigener Ordner `/opt/stadthalle`, eigener
Dienst `stadthalle.service`, eigene Datenbank. Gemeinsam genutzt wird nur Caddy
für HTTPS.

| Was | Wo |
|---|---|
| Programm, Hooks, Migrationen | `/opt/stadthalle/` (gehört root, nur lesbar) |
| **Alle Daten** (Datenbank, Backups) | `/opt/stadthalle/pb_data/` |
| Frontend (gebaute App) | `/opt/stadthalle/pb_public/` |
| Dienst | `systemctl status stadthalle`, Logs: `journalctl -u stadthalle` |
| Intern erreichbar | `http://127.0.0.1:8090` |
| Admin-Oberfläche | `https://stadthalle.whu-event.de/_/` (vor der Domain-Umstellung per SSH-Tunnel, s. u.) |

## Datenmodell

- **projects**: `name`, `data` (der komplette Plan als JSON), `version`,
  `owner`, `editors`, `viewers`. Eigentümer verwalten Mitglieder und löschen,
  Bearbeiter speichern, Leser sehen nur.
- **project_versions**: benannte Stände eines Projekts (wie das VersionsMenu).
- **templates**: Aufbau-Vorlagen, pro Person.
- **users**: keine Selbst-Registrierung; Accounts legen Admins in der App an
  („Benutzer“). Login mit Passwort (per E-Mail-Code, sobald SMTP eingerichtet ist).
  Rollen (`role`):
  - **superadmin** – Notfall-Instanz: von niemandem löschbar oder zurückstufbar,
    sieht alle Projekte; Projekte und Vorlagen gelöschter Accounts gehen an ihn.
    Vergeben nur im Admin-Bereich (`/_/` → users → role).
  - **admin** – verwaltet normale Accounts, sieht alle Projekte. Andere Admins
    stuft nur der Super-Admin zurück; löschen kann sich ein Admin nur selbst.
  - **user** (oder leer) – sieht eigene und freigegebene Projekte.

### Benutzerverwaltung, Betrachter-Links, Autoren (19.10.2026)

Migration `1791159000_user_management.js`, Hooks `account_admin.pb.js`, `shares.pb.js`
(Helfer in `pb_hooks/lib/`). Die App prüft über `GET /api/stadthalle/config`, ob der Server das kann;
ohne Update zeigt sie die einfache Verwaltung von früher und blendet die neuen Bereiche aus.

- **users**: neu `disabled` (gesperrt), `lastLogin`, `invitedAt` (Einladung noch nicht angenommen).
  Wer gesperrt wird, ist sofort überall abgemeldet und kann sich nicht mehr anmelden.
- **account_tokens**: Einladungs- und Passwort-Links, nur der Hash des Tokens. Einladung 7 Tage,
  Passwort-Link 2 Tage gültig, jeweils einmal einlösbar; ein neuer Link macht den alten ungültig.
  Keine API-Regeln, nur die Hooks greifen zu.
- **share_links**: Betrachter-Links pro Projekt (nur lesen, ohne Account), ebenfalls nur als Hash; Ablauf
  1/7/30/90 Tage oder unbegrenzt, widerrufbar.
- **projects.lastEditorName**, **project_versions.createdByName**: wer zuletzt gespeichert hat. Setzt der
  Server, der Client kann es nicht fälschen.
- Routen (alle unter `/api/stadthalle/`):
  - `GET config` (öffentlich), `GET accounts/overview` (Admins: Status, letzter Login, Projektzahl)
  - `POST accounts/invite`, `POST accounts/{id}/reset-link`, `POST accounts/{id}/transfer` (Admins; Rechte wie in der Rollen-Tabelle oben)
  - öffentlich mit Token: `GET token/{token}`, `POST token/{token}/redeem` (Passwort setzen), `POST forgot`
  - `GET/POST projects/{id}/share-links`, `DELETE projects/{id}/share-links/{linkId}` (Eigentümer und Admins), öffentlich `GET shared/{token}`
- **E-Mail**: Einladungen und Passwort-Links gehen immer auch als Link zum Kopieren an den Admin. Ist SMTP
  eingerichtet (Admin-Oberfläche → Settings → Mail, und `Application URL` unter Settings), verschickt der Server sie
  zusätzlich; „Passwort vergessen“ auf der Anmeldeseite funktioniert nur mit SMTP.
- **Reihenfolge beim Ausrollen:** zuerst Server (`install.sh`), dann Frontend – oder umgekehrt, die App kommt mit beidem zurecht.

### Teams und Aktivitätsprotokoll (30.11.2026)

Migration `1791159100_teams_and_audit.js`, Hooks `teams.pb.js`, `audit.pb.js` (Helfer `lib/teams.js`, `lib/audit.js`).
`GET config` meldet dann `features: 3, teams: true, audit: true`; ältere Server blendet die App die neuen Bereiche aus.

- **teams**: `name`, `leaders`, `members`. Ein Team ist ein eigener Bereich: Projekte mit `projects.team` sehen und
  bearbeiten alle Mitglieder, Leitungen haben dort Eigentümer-Rechte (Mitglieder/Freigaben verwalten, löschen).
  Admins legen Teams an und löschen sie (Projekte werden dann wieder privat), Leitungen und Admins fügen Personen hinzu.
- **projects.team**: optional, leer = privat wie bisher. Ändern nur über `POST projects/{id}/team` (Eigentümer, Leitung, Admin).
- **audit_log**: wer hat wann was gemacht – Anmeldungen (auch fehlgeschlagene) mit IP und Browser, Projekte (Anlegen,
  Öffnen höchstens alle 30 Minuten pro Person, Bearbeitungssitzungen: alle Speichervorgänge mit weniger als
  10 Minuten Pause, höchstens 1 Stunde, in einem Eintrag mit den geänderten Objekten und Phasen (`lib/plandiff.js`), Umbenennen, Löschen, Team-Wechsel), Stände, Freigaben, Betrachter-Links,
  Teams, Accounts. Nur Admins lesen es (der Super-Admin zusätzlich seine eigenen Einträge). Ein täglicher Cron-Job löscht
  Einträge älter als ein Jahr. **Datenschutz:** IP und Browser werden gespeichert – das gehört in die Datenschutzerklärung.
- **users.lastSeen**: letzte Aktivität (Token-Erneuerung); `lastLogin` zählt ab jetzt nur echte Anmeldungen.
- **Echte IP hinter Caddy:** Die Migration trägt unter Settings → Trusted proxy `X-Forwarded-For` ein (rechteste IP), falls dort
  noch nichts steht. Sonst stünde im Protokoll überall 127.0.0.1.
- Routen: `GET/POST teams`, `PATCH/DELETE teams/{id}`, `POST teams/{id}/members`, `DELETE teams/{id}/members/{userId}`,
  `POST projects/{id}/team`, `GET audit` (Filter `actor`, `target`, `action`-Präfix, `q`, `from`, `to`, Seiten), `GET accounts/{id}/logins`.
- PocketBase-Regeln über Relationen: `team.members.id ?= @request.auth.id` (ohne `.id` greift die Regel nicht).

Speichern mit Konflikterkennung: Die App schickt `version` = geladene Version + 1.
Hat jemand anderes inzwischen gespeichert, antwortet der Server mit **409**
(`pb_hooks/projects.pb.js`).

Mitglieder: `GET/POST /api/stadthalle/projects/{id}/members`,
`DELETE /api/stadthalle/projects/{id}/members/{userId}` (`pb_hooks/members.pb.js`).

## Installieren / aktualisieren

Vom Repo-Ordner aus:

```sh
rsync -a --delete server/ root@SERVER:/root/stadthalle-src/
ssh root@SERVER bash /root/stadthalle-src/install.sh
```

Das Skript ist beliebig oft ausführbar. Neue Migrationen in `pb_migrations/`
werden beim Neustart automatisch angewendet.

Admin-Account (einmalig):

```sh
ssh root@SERVER 'sudo -u stadthalle /opt/stadthalle/pocketbase superuser upsert EMAIL PASSWORT --dir /opt/stadthalle/pb_data --migrationsDir /opt/stadthalle/pb_migrations --hooksDir /opt/stadthalle/pb_hooks'
```

Admin-Oberfläche ohne Domain (SSH-Tunnel), dann `http://localhost:8090/_/` öffnen:

```sh
ssh -N -L 8090:127.0.0.1:8090 root@SERVER
```

## Frontend ausrollen

PocketBase liefert die gebaute App aus `pb_public/` aus – App und API laufen
unter derselben Adresse.

```sh
npm run build
rsync -rlt --delete dist/ root@SERVER:/opt/stadthalle/pb_public/
```

Vor der Domain-Umstellung über den SSH-Tunnel (s. o.) unter
`http://localhost:8090/` erreichbar.

## Lokal entwickeln

Am einfachsten mit Testkonten (lädt PocketBase selbst herunter, Daten in `server/.dev/`):

```sh
bash server/dev-local.sh     # Terminal 1, läuft bis Strg+C
npm run dev                  # Terminal 2 → http://localhost:5173
```

Konten (Passwort jeweils `Passwort1234!`): `super@test.local` (Super-Admin), `admin@test.local`, `olga@test.local`, `otto@test.local`.
Hintergrund und manuelle Variante: `npm run dev` leitet `/api` und `/_` an PocketBase weiter (`vite.config.ts`),
standardmäßig an `127.0.0.1:8090`:

- **Mit eigener Test-Datenbank** (empfohlen): PocketBase-Binary herunterladen
  und im Repo-Ordner starten, dann einen Admin anlegen und unter
  `http://localhost:8090/_/` Test-Accounts:
  ```sh
  ./pocketbase serve --dir server/pb_data --migrationsDir server/pb_migrations --hooksDir server/pb_hooks
  ```
- **Gegen den echten Server**: SSH-Tunnel öffnen (s. o.) – dann arbeitet man
  aber mit den echten Daten.

Anderer Port: `PB_URL=http://127.0.0.1:18091 npm run dev`.

## Domain umstellen

1. Caddy-Eintrag einbinden. Auf `apptool-dev` gehört die Caddy-Konfiguration
   dem Campus-Repo (`server/Caddyfile`) – dort eine Zeile ans Ende setzen und
   über dessen Bootstrap ausrollen, sonst überschreibt der nächste Bootstrap sie:
   ```
   import /etc/caddy/stadthalle.caddy
   ```
   und diese Datei dorthin kopieren:
   `scp server/stadthalle.caddy root@SERVER:/etc/caddy/stadthalle.caddy`
2. DNS: `stadthalle.whu-event.de` von GitHub Pages (CNAME) auf einen
   **A-Record** mit der Server-IP umstellen.
3. `systemctl reload caddy` – Caddy holt das Zertifikat selbst.

## Umzug auf einen eigenen Server

1. Neuen Ubuntu-Server anlegen, SSH-Schlüssel hinterlegen.
2. Dort installieren (siehe oben) und `stadthalle.caddy` als Caddy-Konfiguration
   einrichten (auf einem eigenen Server kann sie die ganze `/etc/caddy/Caddyfile` sein).
3. Daten kopieren – Dienst vorher auf dem alten Server stoppen, damit nichts
   mehr geschrieben wird:
   ```sh
   ssh root@ALT 'systemctl stop stadthalle'
   ssh root@ALT 'tar -C /opt/stadthalle -czf - pb_data pb_public' | ssh root@NEU 'tar -C /opt/stadthalle -xzf - && chown -R stadthalle:stadthalle /opt/stadthalle/pb_data && systemctl restart stadthalle'
   ```
4. DNS-A-Record auf die neue IP umstellen.
5. Auf dem alten Server aufräumen:
   ```sh
   systemctl disable --now stadthalle
   rm /etc/systemd/system/stadthalle.service /etc/caddy/stadthalle.caddy
   # import-Zeile aus der Caddyfile entfernen, dann: systemctl reload caddy
   rm -rf /opt/stadthalle && userdel stadthalle
   ```

## Backups

PocketBase legt jede Nacht um 3 Uhr ein Backup in `pb_data/backups/` ab und
behält die letzten 7 (Admin-Oberfläche → Settings → Backups). Die liegen auf
derselben Platte; für Schutz gegen Serverausfall zusätzlich S3 in denselben
Einstellungen hinterlegen oder DigitalOcean-Backups für den Droplet aktivieren.
