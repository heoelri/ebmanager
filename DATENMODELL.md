# Datenmodell

Das produktive Datenmodell liegt in MySQL 8. Maßgebliche Quelle für das Schema
ist `schema.sql`; `api.php` enthält die fachlichen Abfragen, während `support.php` die gemeinsamen Datenbank- und Validierungsfunktionen bereitstellt. Diese Datei beschreibt Tabellen, Beziehungen und
fachliche Regeln.

`GET /api/bootstrap` prüft vor Einrichtung und Anmeldung die Datenbankverbindung sowie das Vorhandensein aller in diesem Dokument beschriebenen Tabellen. Eine fehlende Konfiguration, nicht erreichbare Datenbank oder unvollständige Migration wird mit HTTP 503 gemeldet; dabei werden keine Zugangsdaten ausgegeben.
Die Anwendung initialisiert jede PDO-Verbindung explizit mit `utf8mb4`.
API-Routen bleiben unabhängig davon `/api/...`, ob die Anwendung im Dokumentenstamm oder in einem Unterverzeichnis installiert ist; der Installationspfad wird vor dem Routing entfernt.
`GET /api/system` liest ausschließlich für die Wehrleitung nicht geheime Konfigurationsmetadaten einschließlich der validierten Build-ID sowie die vorhandenen Einheiten und Benutzer. Die Übersicht speichert keine zusätzlichen Daten.

`schema.sql` wird nicht durch den SFTP-Workflow deployt. Schemaänderungen
werden vor dem Anwendungscode kontrolliert über die Datenbankverwaltung des
Hosters eingespielt.

Für lokale Entwicklung initialisiert der MySQL-Container `schema.sql` beim
Anlegen eines neuen Docker-Volumes. Bei bestehenden Volumes führt der
Compose-Dienst `migrate` alle noch nicht in `schema_migrations` vermerkten
Dateien aus `migrations/` vor dem Start der Webanwendung aus. Die lokale
Webanwendung ist ausschließlich an die Loopback-Adresse gebunden und erhält
keine lokale Produktivkonfiguration.

## Überblick

### API-Darstellung

Das Speicherschema bleibt bei der Vereinheitlichung des API-Vertrags (#92)
unverändert. MySQL-JSON-Spalten und abgeleitete Zuordnungen werden am
API-Ausgang nicht zusätzlich als JSON-Text verpackt:

| Antwortfeld | JSON-Typ |
|---|---|
| Benutzer: `unit_ids` | Liste numerischer Einheits-IDs |
| Einsatz: `assignments` | Liste von Zuordnungsobjekten |
| Zuordnung: `vehicles` | Liste der vorhandenen Fahrzeug-Strings oder Fahrzeugobjekte |
| Bericht: `crew` | Liste von Besatzungsobjekten |
| Bericht: `damaged_party`, `damaging_party`, `incident_command`, `classification` | Objekt |

Leere Listen werden als `[]`, leere Objekte als `{}` ausgegeben.
Die bereits strukturierten Felder `history` und `additionalVehicles` bleiben
Listen. Feldnamen und rollenabhängige Sichtbarkeit ändern sich nicht.
Die vollständigen Eingabe-, Leerwert-, Zeit- und Fehlerkonventionen stehen in
der [API-Referenz](docs/API.md).

### Beziehungen

```mermaid
erDiagram
    organizations ||--o{ units : besitzt
    organizations ||--o{ users : besitzt
    organizations ||--o{ incidents : besitzt
    organizations ||--o{ members : besitzt
    users ||--o{ user_units : gehoert_zu
    units ||--o{ user_units : hat
    users ||--o{ sessions : verwendet
    users ||--o{ login_history : meldet_sich_an
    users ||--o{ password_resets : fordert_an
    incidents ||--o{ incident_units : alarmiert
    units ||--o{ incident_units : beteiligt
    units ||--o{ divera_imports : importiert
    incidents ||--o{ divera_imports : protokolliert
    users ||--o{ divera_imports : startet
    members ||--o{ member_units : gehoert_zu
    units ||--o{ member_units : hat
    units ||--o{ qualifications : definiert
    units ||--o{ vehicles : besitzt
    members ||--o{ member_qualifications : besitzt
    qualifications ||--o{ member_qualifications : wird_zugeordnet
    incidents ||--o{ reports : hat
    incidents ||--o| incident_deletions : wird_ausgeblendet
    users ||--o{ incident_deletions : startet
    incidents ||--o{ incident_exercise_changes : kennzeichnet
    users ||--o{ incident_exercise_changes : startet
    units ||--o{ reports : verfasst
    users ||--o{ reports : erstellt
    reports ||--o{ report_transitions : durchlaeuft
    users ||--o{ report_transitions : startet
    reports ||--o{ report_crew : enthaelt
    members ||--o{ report_crew : nimmt_teil
    reports ||--o{ report_additional_vehicles : verwendet
```

Eine `organization` ist ein Mandant. Tabellen ohne eigene
`organization_id` werden über ihre übergeordnete Einheit, ihren Einsatz oder
ihren Bericht einem Mandanten zugeordnet. Die Anwendung prüft diese Grenze bei
jeder fachlichen Abfrage.

Sitzungen werden ausschließlich über HTTPS im `Secure`-, `HttpOnly`- und `SameSite=Strict`-Cookie `__Host-session` übertragen.

## Tabellen

### `organizations`

| Spalte | Typ | Bedeutung |
|---|---|---|
| `id` | BIGINT UNSIGNED, PK | Interne ID der Wehr |
| `name` | VARCHAR(200), NOT NULL | Name der Wehr |

### `units`

| Spalte | Typ | Bedeutung |
|---|---|---|
| `id` | BIGINT UNSIGNED, PK | Interne ID der Einheit |
| `organization_id` | BIGINT UNSIGNED, FK | Zugehörige Wehr |
| `name` | VARCHAR(200), NOT NULL | Innerhalb der Wehr eindeutiger Name |
| `divera_access_key` | VARCHAR(500), NULL | Server-seitiger DIVERA-Schlüssel |

Eindeutig ist `(organization_id, name)`; durch die Datenbankkollation unterscheiden sich Namen dabei nicht allein durch Groß- und Kleinschreibung.

### `users`

Anmeldebenutzer sind von den in Einsätzen verwendeten Mitgliedern getrennt.

| Spalte | Typ | Bedeutung |
|---|---|---|
| `id` | BIGINT UNSIGNED, PK | Interne Benutzer-ID |
| `organization_id` | BIGINT UNSIGNED, FK | Zugehörige Wehr |
| `unit_id` | BIGINT UNSIGNED, FK, NULL | Kompatible Primärzuordnung; maßgeblich ist `user_units` |
| `name` | VARCHAR(200), NOT NULL | Anzeigename |
| `email` | VARCHAR(320), NOT NULL, UNIQUE | Syntaktisch validierte E-Mail-Adresse; Groß-/Kleinschreibung wird ignoriert |
| `password_hash` | VARCHAR(255), NOT NULL | Durch `password_hash` erzeugter Hash; bis zur Annahme einer Einladung ist ein unbekannter Zufallswert gespeichert |
| `role` | ENUM, NOT NULL | `wehrleitung`, `einheitsleitung` oder `fuehrungskraft` |

Die Wehrleitung hat keine Einheitszuordnung, eine Einheitsführung gehört exakt einer Einheit an und eine Führungskraft mindestens einer, optional mehreren Einheiten.

### `user_units`

Viele-zu-viele-Zuordnung von Benutzern zu Einheiten.

| Spalte | Typ | Bedeutung |
|---|---|---|
| `user_id` | BIGINT UNSIGNED, FK, PK | Benutzer |
| `unit_id` | BIGINT UNSIGNED, FK, PK | Einheit |

Beide Fremdschlüssel werden beim Löschen ihres Elternsatzes kaskadiert.

### `sessions`

| Spalte | Typ | Bedeutung |
|---|---|---|
| `token` | CHAR(64), PK | SHA-256-Hash des zufälligen 256-Bit-Sitzungswerts |
| `user_id` | BIGINT UNSIGNED, FK | Angemeldeter Benutzer |
| `expires_at` | DATETIME, NOT NULL | Ablaufzeitpunkt; Sitzungen gelten zwölf Stunden |

Der Klartext-Sitzungswert existiert nur im Browsercookie. Sitzungen werden beim Löschen des Benutzers mitgelöscht.
Ab `expires_at <= UTC_TIMESTAMP()` sind sie unabhängig von der physischen
Bereinigung ungültig. Der anfragebasierte Bereinigungslauf entfernt höchstens
500 abgelaufene Sitzungen je Stunde, älteste zuerst mit Token als Tie-Breaker.

### `login_history`

Speichert ausschließlich erfolgreiche Anmeldungen. IP-Adresse, Browserdaten und fehlgeschlagene Versuche werden nicht erfasst.

| Spalte | Typ | Bedeutung |
|---|---|---|
| `id` | BIGINT UNSIGNED, PK | Interne ID |
| `user_id` | BIGINT UNSIGNED, FK | Angemeldeter Benutzer |
| `logged_in_at` | DATETIME, NOT NULL | Anmeldezeitpunkt in UTC |

Die Aufbewahrungsfrist beträgt 90 Tage. Die Verwaltung zeigt der Wehrleitung
nur den neuesten Eintrag mit `logged_in_at >= UTC_TIMESTAMP() - INTERVAL 90 DAY`;
ohne solchen Eintrag ist `loginHistory` leer, auch wenn ein Bereinigungsrückstand
noch ältere Zeilen enthält. Dies bedeutet nicht zwingend, dass der Benutzer
noch nie angemeldet war. Beim Löschen eines Benutzers wird seine Login-Historie
mitgelöscht.

Der zusätzliche Index `login_history_time (logged_in_at, id)` unterstützt die
zeitgeordnete Bereinigung. Ein Batch entfernt maximal 500 ältere Einträge,
bei gleichem Zeitpunkt nach ID. Genau 90 Tage alte Einträge bleiben bis zur
Überschreitung der Grenze erhalten.

### `auth_cleanup_state`

Installationsweiter technischer Steuerzustand ohne Benutzer-, Mandanten- oder
Zugangsdaten. Er ist keine fachliche mandantenübergreifende Leseschnittstelle.

| Spalte | Typ | Bedeutung |
|---|---|---|
| `id` | TINYINT UNSIGNED, PK, CHECK = 1 | Genau eine fest vorgegebene Steuerzeile |
| `last_run_at` | DATETIME, NOT NULL | UTC-Zeitpunkt des letzten vollständig erfolgreichen Batches |

Schema und Migration initialisieren den Zeitpunkt mit `1970-01-01 00:00:00`,
damit der erste API-Zugriff einen Batch auslöst. Weitere Läufe benötigen
mindestens 3600 Sekunden Abstand. Eine Zeilensperre mit `SKIP LOCKED` lässt
konkurrierende Requests ohne zweiten Batch weiterlaufen. Sitzungs- und
Historienbereinigung sowie Laufzeitpunkt werden gemeinsam committed; bei
Fehlern bleibt der Lauf fällig. Sie erfolgen vor den fachlichen
Schreibtransaktionen. Einmallinks werden von dieser Bereinigung nicht berührt.

Ohne API-Nutzung und bei mehr als 500 fälligen Zeilen pro Tabelle verzögert
sich die physische Löschung. Frist, Intervall und Batchgröße stehen zentral
in `constants.php`. Betrieb und Migration:
[Webspace-Deployment](docs/WEBSPACE-DEPLOYMENT.md#sitzungen-und-loginhistorie-bereinigen-17-97).

### `password_resets`

Die Tabelle wird sowohl für Passwort-Wiederherstellungen als auch für Einladungen neuer Benutzer verwendet. In beiden Fällen setzt der Benutzer über denselben einmaligen Token selbst ein Passwort.
Die zugehörigen Links werden standardmäßig über PHP `mail()` oder bei vorhandener SMTP-Konfiguration authentifiziert und TLS-geschützt versendet; SMTP-Zugangsdaten werden nicht in der Datenbank gespeichert.

| Spalte | Typ | Bedeutung |
|---|---|---|
| `id` | BIGINT UNSIGNED, PK | Interne ID |
| `user_id` | BIGINT UNSIGNED, FK, UNIQUE | Benutzer mit höchstens einem aktiven Token |
| `token_hash` | CHAR(64), UNIQUE | SHA-256-Hash des zufälligen 256-Bit-Tokens |
| `requested_at` | DATETIME, NOT NULL | UTC-Zeitpunkt der Anforderung und Grundlage der Fünf-Minuten-Sperre; alle Tokenaussteller schreiben explizit `UTC_TIMESTAMP()` |
| `expires_at` | DATETIME, NOT NULL | Ablaufzeitpunkt: Einladungen nach sieben Tagen, Passwort-Wiederherstellungen nach 30 Minuten |

Der Klartexttoken wird nur per E-Mail versendet und nie gespeichert. Nach erfolgreichem Zurücksetzen werden der Token und alle Sitzungen des Benutzers gelöscht. Eine administrative Änderung von Passwort oder E-Mail-Adresse widerruft alle ausstehenden Einladungs- und Wiederherstellungstoken in derselben Transaktion; reine Profiländerungen erhalten sie. Eine Passwortänderung widerruft zusätzlich alle Sitzungen. Tokenausstellung, Bestätigung und Kontoänderungen sperren zuerst den Benutzer und danach seine Token. Nach dem Warten auf eine Kontoänderung werden Adresse beziehungsweise Token erneut geprüft. Ein fehlgeschlagener Wiederherstellungsversand entfernt nur den Token des betroffenen Versuchs.

Abgelaufene Token werden vor Wiederherstellungsanforderungen außerhalb der Benutzertransaktion bereinigt; gültige Token bleiben dabei erhalten.

Die Wehrleitung kann für fremde Benutzer eine neue Einladung erzeugen; nach erfolgreicher Mailannahme ersetzt sie vorhandene Token, setzt den Passwort-Hash auf einen unbekannten Zufallswert und widerruft alle Sitzungen. Beim Löschen des Benutzers wird auch sein Token mitgelöscht.

Workflow-Benachrichtigungen werden nach dem erfolgreichen Speichern eines
Einsatzes, Berichts oder einer Freigabe unmittelbar versendet. Sie benötigen
keine eigene Tabelle: Versandstatus und Wiederholungsversuche werden in der
ersten Umsetzung bewusst nicht persistiert.

### `incidents`

| Spalte | Typ | Bedeutung |
|---|---|---|
| `id` | BIGINT UNSIGNED, PK | Interne Einsatz-ID |
| `organization_id` | BIGINT UNSIGNED, FK | Zugehörige Wehr |
| `divera_id` | VARCHAR(200), NULL | DIVERA-ID; bei manuellen Einsätzen leer |
| `foreign_id` | VARCHAR(200), NOT NULL | Externe Einsatznummer |
| `divera_date` | BIGINT, NULL | Unveränderter DIVERA-Zeitwert |
| `title` | VARCHAR(300), NOT NULL | Einsatzstichwort |
| `started_at` | VARCHAR(100), NOT NULL | Alarmierungszeit als ISO-Zeitpunkt |
| `message` | TEXT, NOT NULL | Meldung beziehungsweise DIVERA-`text` |
| `address` | VARCHAR(500), NOT NULL | Einsatzadresse |
| `lat`, `lng` | DOUBLE, NULL | Koordinaten |
| `remark` | TEXT, NOT NULL | Bemerkung |
| `patient` | TEXT, NOT NULL | Sensible Patientenangabe |
| `caller` | TEXT, NOT NULL | Sensible Angabe zur meldenden Person |
| `consolidated_text` | TEXT, NOT NULL | Gesamtbericht der Wehrleitung; API-Ausgabe ausschließlich an die Wehrleitung, auch bei einem erhaltenen Arbeitsstand |
| `consolidated_at` | DATETIME, NULL | Zeitpunkt der Konsolidierung |
| `revision` | INT UNSIGNED, NOT NULL, DEFAULT 1 | Monotoner Stand des Einsatzes einschließlich Übungsmerkmal, Gesamttext, Einheitenzuordnungen und Quellberichte; API-Ausgabe an alle sichtberechtigten Rollen |
| `report_data_frozen` | TINYINT(1), NOT NULL, DEFAULT 0 | Ab der ersten erfolgreichen Berichtsanlage dauerhaft 1; schützt gemeinsame Einsatzdaten und bestehende Einheits-Fahrzeuglisten |
| `deleted_at` | DATETIME, NULL | UTC-Zeitpunkt der dauerhaften Ausblendung; NULL für aktive Einsätze |
| `is_exercise` | BOOLEAN, NOT NULL, DEFAULT FALSE | Gemeinsame Kennzeichnung als Übung für alle beteiligten Einheiten und Berichte |

Ein importierter Einsatz ist über `(organization_id, divera_id)` eindeutig.
Vor dem ersten Bericht übernimmt ein erneuter Import echte Änderungen. Danach
bleiben `foreign_id`, `divera_date`, `title`, `started_at`, `message`, `address`,
`lat`, `lng`, `remark`, `patient` und `caller` unverändert. Abweichungen werden
mit Einsatz-ID und Kategorien gewarnt, nicht als weitere Inhaltskopien
gespeichert. Manuelle Einsätze haben keine
`divera_id`; ihr Zeitpunkt wird als vollständiger UTC-ISO-Zeitwert validiert
und normalisiert. Beim Import sendet der Browser nur diese ID; alle kanonischen
Einsatzfelder werden unmittelbar danach serverseitig erneut aus DIVERA
gelesen.

Manuelle Einsätze können revisionsgeschützt dauerhaft ausgeblendet werden.
Dabei bleiben Einsatz, Zuordnungen, Berichte, Besatzung und bisherige
Prüfverläufe erhalten. Alle normalen Listen, Statistiken, Detail- und
Exportpfade behandeln einen gesetzten Löschzeitpunkt wie einen nicht
vorhandenen Einsatz. DIVERA-Einsätze sind nicht löschbar.

Die Übungskennzeichnung ist ein lokales gemeinsames Einsatzmerkmal und kein
weiterer Wert der berichtsbezogenen `reports.incident_type`. Sie kann auch für
DIVERA-Einsätze gesetzt werden und bleibt bei Einzel- und Vollimporten
unverändert. Jede echte Änderung erhöht ausschließlich die Einsatzrevision;
Berichte, Berichtsrevisionen und Workflowstatus bleiben unverändert.

### `incident_exercise_changes`

Die unveränderliche Historie enthält jede echte Änderung der gemeinsamen
Übungskennzeichnung, aber keine Einsatzinhalte.

| Spalte | Typ | Bedeutung |
|---|---|---|
| `id` | BIGINT UNSIGNED, PK | Stabile Reihenfolge bei gleichem Zeitpunkt |
| `incident_id` | BIGINT UNSIGNED, FK | Betroffener Einsatz |
| `old_value`, `new_value` | BOOLEAN, NOT NULL | Vorherige und neue Kennzeichnung |
| `actor_id` | BIGINT UNSIGNED, FK, NULL | Auslösender Benutzer; wird bei späterer Benutzerlöschung NULL |
| `actor_name` | VARCHAR(200), NOT NULL | Anzeigename zum Änderungszeitpunkt |
| `actor_role` | ENUM, NOT NULL | Rolle zum Änderungszeitpunkt |
| `created_at` | DATETIME, NOT NULL | Änderungszeitpunkt in UTC |

### `incident_deletions`

Die Tabelle enthält genau einen unveränderlichen Audit-Eintrag je gelöschtem
Einsatz. Sie speichert keine Einsatzinhalte.

| Spalte | Typ | Bedeutung |
|---|---|---|
| `incident_id` | BIGINT UNSIGNED, PK/FK | Ausgeblendeter Einsatz |
| `actor_id` | BIGINT UNSIGNED, FK, NULL | Auslösender Benutzer; wird bei späterer Benutzerlöschung NULL |
| `actor_name` | VARCHAR(200), NOT NULL | Anzeigename zum Löschzeitpunkt |
| `actor_role` | ENUM, NOT NULL | `wehrleitung` oder `einheitsleitung` zum Löschzeitpunkt |
| `created_at` | DATETIME, NOT NULL | Löschzeitpunkt in UTC |

### `incident_units`

Verknüpft einen Einsatz mit den alarmierten Einheiten.

| Spalte | Typ | Bedeutung |
|---|---|---|
| `incident_id` | BIGINT UNSIGNED, FK, PK | Einsatz |
| `unit_id` | BIGINT UNSIGNED, FK, PK | Beteiligte Einheit |
| `vehicles` | JSON, NOT NULL | Liste der beim Import erkannten Fahrzeuge |

Ein Einsatz kann jeder Einheit nur einmal zugeordnet sein. Beim Löschen des
Einsatzes wird die Zuordnung mitgelöscht.

`vehicles` enthält für neue Importe Objekte dieser Form:

```json
[
  {
    "id": "42",
    "name": "FL HIL 01-LF20-01",
    "shortname": "LF 20",
    "fullname": "Löschgruppenfahrzeug 20",
    "own": true
  }
]
```

`own` bestimmt, ob das Fahrzeug in diesem Einheitsbericht als
Besatzungsziel verwendet werden darf. Ältere Datensätze können aus
Kompatibilitätsgründen reine Fahrzeugnamen enthalten.

Der Import-Snapshot wird nicht um manuell eingesetzte Fahrzeuge ergänzt.
Diese liegen getrennt in `report_additional_vehicles`.
Ab dem ersten Bericht des Einsatzes bleibt jeder bereits vorhandene Snapshot
erhalten, auch bei Einheiten ohne eigenen Bericht. Eine später hinzukommende
Einheit erhält ihren ersten Snapshot, ohne die gemeinsamen Daten oder frühere
Snapshots zu überschreiben. Eine reine Umsortierung gilt nicht als Änderung.

### Abgeleitete Statistiken

`GET /api/statistics` speichert keine zusätzlichen Daten. Die erste
Ausbaustufe steht Einheits- und Wehrführungen zur Verfügung. Einheitsführungen
werten ausschließlich ihre aktuell zugeordnete Einheit aus. Wehrführungen
werten standardmäßig alle Einheiten ihrer Organisation aus und können die
Ausgabe auf eine Einheit begrenzen. Wehrweite Zeit- und Einsatzsummen zählen
einen mehreren Einheiten zugeordneten Einsatz einmal; der Einheitenvergleich
zählt die Zuordnung für jede alarmierte Einheit.

Alarmierte Fahrzeuge stammen aus `incident_units.vehicles`; zusätzliche
tatsächlich eingesetzte Fahrzeuge aus `report_additional_vehicles`.
Mitgliedsbeteiligungen werden über `report_crew` je Bericht gezählt. Der
Besatzungsdurchschnitt teilt alle Besatzungszuordnungen durch die Anzahl
vorhandener Einheitsberichte; Einsätze ohne Bericht erhöhen diesen Nenner
nicht. Vorhandene Berichte zählen unabhängig von ihrem aktuellen
Workflowstatus. Inaktive Mitglieder bleiben über ihren Datensatz in `members`
historisch auswertbar.
Je Mitglieds-ID wird als Bezeichnung der gespeicherte `member_name` aus dem
zeitlich letzten Einsatz im gewählten Zeitraum verwendet, bei gleicher
Alarmzeit aus dem Bericht mit der höchsten ID. Mehrere historische Namen
derselben Person erzeugen keine doppelten Personenstatistiken.

Jahr, Monat, Wochentag, Tag/Nacht und Werktag/Wochenende werden aus
`incidents.started_at` in `Europe/Berlin` berechnet. Die Grenzwerte liegen in
`STATISTICS_PERIODS` in `constants.php`.

### `divera_imports`

Protokolliert jeden erfolgreichen DIVERA-Import einschließlich erneuter
Importe eines bereits bekannten Einsatzes.

| Spalte | Typ | Bedeutung |
|---|---|---|
| `id` | BIGINT UNSIGNED, PK | Interne ID |
| `unit_id` | BIGINT UNSIGNED, FK | Importierende Einheit |
| `incident_id` | BIGINT UNSIGNED, FK | Lokal angelegter oder aktualisierter Einsatz |
| `imported_by` | BIGINT UNSIGNED, FK, NULL | Auslösender Benutzer |
| `imported_at` | DATETIME, NOT NULL | Importzeitpunkt in UTC |

Beim Löschen eines Benutzers bleibt der Eintrag mit leerem `imported_by`
erhalten. Die Einsatzübersicht zeigt je Einheit den neuesten Importzeitpunkt.

### `members`

| Spalte | Typ | Bedeutung |
|---|---|---|
| `id` | BIGINT UNSIGNED, PK | Interne Mitglieds-ID |
| `organization_id` | BIGINT UNSIGNED, FK | Zugehörige Wehr |
| `divera_id` | VARCHAR(200), NOT NULL | DIVERA-Mitglieds-ID |
| `name` | VARCHAR(200), NOT NULL | Anzeigename |

Ein Mitglied ist über `(organization_id, divera_id)` innerhalb einer Wehr
eindeutig und kann mehreren Einheiten angehören.

### `member_units`

Viele-zu-viele-Zuordnung von Mitgliedern zu Einheiten.

| Spalte | Typ | Bedeutung |
|---|---|---|
| `member_id` | BIGINT UNSIGNED, FK, PK | Mitglied |
| `unit_id` | BIGINT UNSIGNED, FK, PK | Einheit |
| `active` | BOOLEAN, NOT NULL | Mitglied wird aktuell von DIVERA für die Einheit geliefert |

Ein vollständiger DIVERA-Abgleich setzt zunächst alle Zuordnungen der Einheit
inaktiv und aktiviert anschließend die gelieferten Mitglieder. Inaktive
Zuordnungen bleiben für historische Berichtsbesatzungen erhalten, werden aber
nicht für neue Besatzungszuordnungen angeboten.

### `qualifications`

| Spalte | Typ | Bedeutung |
|---|---|---|
| `id` | BIGINT UNSIGNED, PK | Interne Qualifikations-ID |
| `unit_id` | BIGINT UNSIGNED, FK | Einheit, aus deren DIVERA-Konfiguration sie stammt |
| `divera_id` | VARCHAR(200), NOT NULL | DIVERA-Qualifikations-ID |
| `name` | VARCHAR(200), NOT NULL | Bezeichnung |
| `shortname` | VARCHAR(100), NOT NULL | Kurzbezeichnung |

Eindeutig ist `(unit_id, divera_id)`.

### `member_qualifications`

Viele-zu-viele-Zuordnung von Mitgliedern zu Qualifikationen.

| Spalte | Typ | Bedeutung |
|---|---|---|
| `member_id` | BIGINT UNSIGNED, FK, PK | Mitglied |
| `qualification_id` | BIGINT UNSIGNED, FK, PK | Qualifikation |

### `vehicles`

Die Tabelle enthält den aktuellen, einheitsspezifischen Fahrzeugstamm aus DIVERA. Sie ist von den historischen Fahrzeug-Snapshots in `incident_units.vehicles` getrennt.

| Spalte | Typ | Bedeutung |
|---|---|---|
| `id` | BIGINT UNSIGNED, PK | Interne Fahrzeug-ID |
| `unit_id` | BIGINT UNSIGNED, FK | Zugehörige Einheit |
| `divera_id` | VARCHAR(200), NOT NULL | DIVERA-Fahrzeug-ID |
| `name` | VARCHAR(200), NOT NULL | Anzeigename |
| `shortname` | VARCHAR(100), NOT NULL | Kurzbezeichnung |
| `fullname` | VARCHAR(200), NOT NULL | Vollständige Typbezeichnung |

Eindeutig ist `(unit_id, divera_id)`. Ein Stammdatenabgleich ersetzt den aktuellen Bestand der Einheit vollständig. Beim Import eines Einsatzes werden fremde Fahrzeug-IDs aus einem eindeutigen Fahrzeugstamm einer anderen Einheit derselben Organisation ergänzt; fehlende oder innerhalb der Organisation mehrdeutige IDs bleiben als ID sichtbar. Ein erneuter Einsatzimport aktualisiert bestehende Snapshots nur vor dem ersten Bericht; ein reiner Stammdatenabgleich ändert sie nie.

### `reports`

| Spalte | Typ | Bedeutung |
|---|---|---|
| `id` | BIGINT UNSIGNED, PK | Interne Berichts-ID |
| `incident_id` | BIGINT UNSIGNED, FK | Zugehöriger Einsatz |
| `unit_id` | BIGINT UNSIGNED, FK | Berichtende Einheit |
| `author_id` | BIGINT UNSIGNED, FK | Erstellender Benutzer |
| `author_name` | VARCHAR(200), NOT NULL, ohne Default | Name bei Berichtsanlage, unabhängig von späteren Kontoänderungen |
| `report_year` | SMALLINT UNSIGNED, NULL | Kalenderjahr des Einsatzes in `Europe/Berlin`; bei Altbeständen leer |
| `running_number` | VARCHAR(50), NULL | Manuell vergebene laufende Nummer der Einheit; bei Altbeständen leer |
| `damaged_party` | JSON, NULL | Geschädigte Person mit Name, Telefon und Adresse |
| `damaging_party` | JSON, NULL | Schädiger mit Name, Telefon und Adresse |
| `incident_command` | JSON, NULL | Gesamteinsatzleitung in `rank`/`name` und Einsatzleitung der Einheit in `additionalRank`/`additionalName`, jeweils mit Name und standardmäßig einer Dienstgradabkürzung aus `RANKS`; bestehende benutzerdefinierte Werte bleiben zulässig |
| `narrative` | TEXT, NOT NULL | Freitext des Einheitsberichts |
| `vehicles` | TEXT, NOT NULL | Abgeleitete, kommagetrennte Fahrzeugübersicht |
| `personnel` | TEXT, NOT NULL | Abgeleitete, kommagetrennte Personalübersicht |
| `alarmed_at` | VARCHAR(100), NULL | UTC-Alarmierungszeit der Einheit; standardmäßig `incidents.started_at` |
| `departed_at` | VARCHAR(100), NULL | Ausrückezeit |
| `arrived_at` | VARCHAR(100), NULL | Eintreffzeit |
| `ended_at` | VARCHAR(100), NULL | Einsatzende |
| `incident_type` | VARCHAR(100), NOT NULL | Validierte Einsatzart |
| `classification` | JSON, NOT NULL | Aufgliederung |
| `status` | ENUM, NOT NULL | `author_draft`, `unit_review` oder `wehr_review` |
| `is_restricted` | BOOLEAN, NOT NULL, DEFAULT 0 | Nur die Wehrführung darf den Bericht lesen; Einsatz und Fahrzeug-Snapshot bleiben für zugeordnete Rollen sichtbar |
| `created_at` | DATETIME, NOT NULL | Erstellungszeit in UTC |
| `updated_at` | DATETIME, NOT NULL | Letzte Änderung in UTC |
| `released_at` | DATETIME, NULL | Freigabezeit in UTC |
| `revision` | INT UNSIGNED, NOT NULL, DEFAULT 1 | Monotoner Stand des Berichts einschließlich Besatzung, Zusatzfahrzeuge und Workflow |

Eindeutig ist `(incident_id, unit_id)`: Jede Einheit schreibt pro Einsatz
genau einen Bericht. Zusätzlich ist `(unit_id, report_year, running_number)`
eindeutig, damit eine Einheit dieselbe laufende Nummer innerhalb eines
Kalenderjahres nur einmal vergeben kann. `alarmed_at` und `ended_at` sind
erforderlich; `departed_at` und `arrived_at` dürfen bei abgebrochenen Einsätzen
fehlen. Alle vorhandenen Berichtszeiten müssen chronologisch sein. Nur bei
DIVERA-Einsätzen darf ein bearbeitbarer Bericht eine eigene Alarmierungszeit
ab `incidents.started_at` speichern. Die gemeinsame Einsatzzeit und das daraus
abgeleitete `report_year` bleiben unverändert. Die Dauer wird bei der Abfrage
als `duration_minutes` aus `alarmed_at` und `ended_at` berechnet und nicht
gespeichert. Bestehende Berichte werden nicht migriert.

Von der Wehrführung angelegte Berichte sind für die zugeordneten
Führungskräfte und die Einheitsführung lesbar. `is_restricted=1` übersteuert
diese und alle anderen Nicht-Wehrführungs-Sichten einschließlich PDF-Export.
Das Merkmal kann nur im aktuellen `wehr_review` geändert werden und muss vor
einer Rückgabe aufgehoben sein. Der Einsatz und seine Alarmfahrzeuge bleiben
in der Statistik; berichtsbezogene Werte werden für Nicht-Wehrführungen nicht
ausgewertet.

Die Anwendung setzt die MySQL-Sitzungszeitzone jeder PDO-Verbindung auf UTC.
Damit schreiben auch die `CURRENT_TIMESTAMP`-Defaults von `created_at` und
`updated_at` unabhängig von der Hostzeitzone UTC. Bestehende Werte werden
nicht pauschal umgerechnet, weil ohne externen fachlichen Referenzzeitpunkt
nicht sicher erkennbar ist, ob sie bereits UTC oder eine lokale Hostzeit
enthalten.

`classification` enthält die in `constants.php` definierten Gruppen und
ausschließlich deren dort festgelegte Werte:

```json
{
  "site": ["Verkehrsfläche"],
  "cause": [],
  "technical": ["Menschen in Notlage"]
}
```

Die Spalten `vehicles` und `personnel` sind nur lesbare Zusammenfassungen aus
`report_crew`; die strukturierte Zuordnung ist maßgeblich.
`personnel` verwendet die gespeicherten `member_name`-Werte in aufsteigender
Mitglieds-ID-Reihenfolge. Bestehende Besatzungsmitglieder behalten ihre Namen
beim Bearbeiten/Umverteilen; erst eine nach gespeicherter Entfernung erneute
Aufnahme verwendet den dann aktuellen Namen. Autorenname, Besatzungsnamen und
Prüfverlauf sind voneinander unabhängige zeitpunktbezogene Angaben.

Migration 005 übernimmt für Altbestände ausschließlich die heute vorhandenen
Namen aus derselben Organisation, bei fehlender zulässiger Quelle `""` statt
NULL oder eines fremden Namens. Frühere, bereits überschriebene Namen können
nicht rekonstruiert werden. Ein leerer Snapshot repariert keine ungültige
Autorenzuordnung: Berichte mit mandantenfremdem Autor bleiben in Berichtsansicht
und Einzel-PDF ausgeschlossen. Die Migration ersetzt die bisherige abgeleitete
Personalübersicht durch die strukturierte Besatzung, auch wenn dort noch
ältere freie Namensstände standen. Sie erhöht jede Bestandsberichtsrevision
und jede Einsatzrevision mit Berichten einmalig und setzt deren Freeze-Marker.
Der Backfill ist transaktional und gegen Wiederaufnahme abgesichert; DDL
bleibt nicht transaktional. `personnel` bleibt TEXT (höchstens 65.535 Bytes):
Zu lange Zusammenfassungen führen zum Fehler, nicht zur stillen Kürzung.
Die verbindlichen manuellen Schritte und Grenzen stehen unter
[Deployment: Historische Berichtsdaten](docs/WEBSPACE-DEPLOYMENT.md#historische-berichtsdaten-einführen-89).

#### Schutz vor veralteten Bearbeitungsständen

Neue Berichte beginnen bei Revision 1; Migration 004 initialisiert alte
Revisionen, Migration 005 erhöht Bestandsrevisionen einmalig. Jede erfolgreiche
Bearbeitung oder Statusänderung erhöht `reports.revision` und
`incidents.revision` in derselben Transaktion. Eine Berichtserstellung erhöht
die Einsatzrevision. Jede erfolgreiche Konsolidierung erhöht die
Einsatzrevision. Neuimporte eines bestehenden Einsatzes erhöhen dessen Revision
nur bei echten Änderungen vor dem ersten Bericht oder neuen Zuordnungen; dann
wird `consolidated_at` geleert und der bisherige Gesamttext erhalten.
Berichtsrevisionen bleiben beim Import unverändert. Identische beziehungsweise
historisch verworfene Änderungen erhalten auch Einsatzrevision und Abschluss.
Das Importprotokoll darf trotzdem einen neuen Eintrag erhalten.
Die Zähler werden nie aus Zeitstempeln oder Statusnamen
abgeleitet und im laufenden Betrieb nicht zurückgesetzt.

Berichtsspeicherung und sämtliche Übergaben/Rückgaben verlangen die zuvor über
`GET /api/incidents/{id}/reports` geladene ganzzahlige `revision`.
Die Konsolidierung verlangt die über `GET /api/incidents` geladene
Einsatz-`revision` und `reportVersions: [{id, revision}, …]` mit genau allen
geladenen Quellberichten. So können weder neuere Gesamttexte noch zwischenzeitlich
bearbeitete oder erneut eingereichte Quellen überschrieben werden, auch wenn
deren Status wieder gleich lautet.

Alle beteiligten Schreibpfade sperren zuerst den Einsatz, dann seine Berichte
und prüfen die Vorbedingungen nach dem Warten auf die Sperren. Abweichungen
liefern HTTP 409 ohne fachliche Änderungen, Historienschreibzugriffe oder
Benachrichtigungen; fehlende oder ungültige Revisionen liefern HTTP 400.
Berechtigungsprüfungen bleiben unabhängig davon erforderlich.
Der Browser behält ungespeicherte Eingaben ausschließlich im offenen Formular
und fordert zum Sichern vor einem bewussten Neuladen und Abgleich auf.
Es gibt weder automatische Konfliktauflösung noch zusätzliche Inhaltskopien,
Browserpersistenz oder Ereignishistorien.

Der vollständige DIVERA-Abgleich führt innerhalb seiner Transaktion zuerst
sämtliche Alarmimporte in aufsteigender DIVERA-ID-Reihenfolge und erst danach
Mitglieder- und Fahrzeugabgleich aus. Die Upserts sperren bestehende wie
gleichzeitig angelegte Einsätze; eine vorherige Bestandsabfrage allein reicht
nicht aus. So hält der Vollabgleich keine Mitgliedssperre, während er auf einen
Einsatz mit paralleler Besatzungsspeicherung oder Berichtserstellung wartet.
Fehler im anschließenden Stammdatenabgleich rollen auch die bereits ausgeführten
Alarmimporte und Revisionserhöhungen zurück.

### `report_transitions`

Die Tabelle bildet die unveränderliche Historie jedes Berichts ab. Auch der Initialstatus wird als Eintrag ohne `from_status` gespeichert.

| Spalte | Typ | Bedeutung |
|---|---|---|
| `id` | BIGINT UNSIGNED, PK | Interne Übergangs-ID |
| `report_id` | BIGINT UNSIGNED, FK | Zugehöriger Bericht |
| `from_status` | ENUM, NULL | Vorheriger Status; beim Initialeintrag leer |
| `to_status` | ENUM, NOT NULL | Neuer Status |
| `actor_id` | BIGINT UNSIGNED, FK, NULL | Auslösender Benutzer; bleibt nach einer späteren Löschung leer erhalten |
| `actor_name` | VARCHAR(200), NOT NULL | Anzeigename zum Übergangszeitpunkt |
| `actor_role` | ENUM, NOT NULL | Rolle zum Übergangszeitpunkt |
| `comment` | VARCHAR(2000), NOT NULL | Pflichtkommentar bei einer Rückgabe, sonst leer |
| `created_at` | DATETIME, NOT NULL | Übergangszeitpunkt |

Die erlaubten Richtungen sind `author_draft → unit_review`, `unit_review → author_draft`, `unit_review → wehr_review` und `wehr_review → unit_review`. Frühere Prüfstufen behalten nach einer Rückgabe Leserechte über die Historie. Eine Rückgabe aus `wehr_review` oder die nachträgliche DIVERA-Zuordnung einer weiteren Einheit leert `incidents.consolidated_at`, bewahrt aber `consolidated_text`.

### `report_crew`

| Spalte | Typ | Bedeutung |
|---|---|---|
| `report_id` | BIGINT UNSIGNED, FK, PK | Bericht |
| `member_id` | BIGINT UNSIGNED, FK, PK | Eingesetztes Mitglied |
| `member_name` | VARCHAR(200), NOT NULL, ohne Default | Name beim Aufnehmen in die Besatzung, unabhängig von späteren Stammdaten |
| `vehicle` | VARCHAR(200), NOT NULL | Fahrzeugname bei `target_type=vehicle`, sonst leer |
| `target_type` | ENUM, NOT NULL | `vehicle`, `without_vehicle` oder `on_scene` |
| `role` | ENUM, NOT NULL | `maschinist`, `einheitsfuehrer` oder `besatzung` |

Ein Mitglied kann pro Bericht nur einmal vorkommen. Pro Fahrzeug sind
höchstens ein Maschinist und ein Einheitsführer zulässig; die Besatzung ist
unbegrenzt. Für `without_vehicle` („Ohne Fahrzeug“) und `on_scene` („Vor
Ort“) ist nur die Rolle `besatzung` erlaubt. Bei beiden bleibt `vehicle`
leer; dadurch bleibt ein echtes Fahrzeug mit dem Namen „Vor Ort“ eindeutig
als `vehicle` unterscheidbar. `on_scene` wird in Besatzungsansichten
ausgegeben, aber nicht in die abgeleitete Fahrzeugliste des Berichts
aufgenommen. Diese Regeln und die Zugehörigkeit des Mitglieds zur Einheit
werden von der Anwendung validiert.

### `report_additional_vehicles`

Speichert Fahrzeuge der eigenen Einheit, die nicht im ursprünglichen
DIVERA-Snapshot enthalten waren, als Namens-Snapshot am Einheitsbericht.

| Spalte | Typ | Bedeutung |
|---|---|---|
| `report_id` | BIGINT UNSIGNED, FK, PK | Einheitsbericht |
| `vehicle` | VARCHAR(200), PK | Fahrzeugname zum Zeitpunkt der Auswahl |

Neu hinzugefügt werden können ausschließlich Fahrzeuge aus dem aktuellen
Stamm der Berichtseinheit. Bereits gespeicherte Fahrzeuge bleiben erhalten,
wenn sie später nicht mehr von DIVERA geliefert werden, sind dann aber nicht
für neue Besatzungszuordnungen verfügbar.

Bearbeitung und Statusübergang eines Berichts werden über eine Zeilensperre koordiniert. Status und Historieneintrag entstehen in derselben Transaktion; doppelte oder veraltete Übergänge werden mit HTTP 409 abgelehnt.

## Lösch- und Konsistenzverhalten

- Alle Tabellen verwenden InnoDB und `utf8mb4`; MySQL-Fremdschlüssel sind
  aktiv.
- Einsätze löschen ihre Einheitszuordnungen, Berichte und
  Besatzungszuordnungen kaskadierend.
- Benutzer löschen ihre Sitzungen, Login-Historie und Einheitszuordnungen kaskadierend.
- Mitglieder und Qualifikationen löschen ihre Zuordnungen kaskadierend.
- Für Organisationen, Einheiten, Autoren und in Berichten verwendete
  Mitglieder gibt es bewusst keine allgemeine Löschfunktion.
- Mandantengleichheit, Rollen, Zeitreihenfolge, gültige Einsatzarten,
  Aufgliederungen und Besatzungsregeln werden zusätzlich im Server geprüft.

## Datenschutz

`password_hash`, Klartext-Sitzungswerte und `units.divera_access_key` dürfen nicht
über die API ausgegeben oder protokolliert werden. `incidents.patient` und
`incidents.caller` sowie `reports.damaged_party` und
`reports.damaging_party` sind sensible Einsatzdaten und müssen stets auf den
aktuellen Mandanten und die bestehenden Berichtsrechte begrenzt bleiben.
