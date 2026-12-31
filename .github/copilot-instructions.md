# GitHub Copilot Instructions

## Arbeitsweise und Dokumentation

- Lies diese Datei vor jeder Änderung vollständig. Ändere dokumentierte Grundentscheidungen nicht stillschweigend; frage bei widersprechenden Anforderungen nach.
- Halte Änderungen klein und vollständig. Nutze zuerst vorhandenen Code, dann PHP-, MySQL- oder Browserfunktionen und erst zuletzt neue Abhängigkeiten.
- Schreibe Oberfläche, Validierungsfehler und fachliche Begriffe auf Deutsch.
- Dokumentiere relevante Änderungen in `CHANGELOG.md`. Kennzeichne inkompatible Änderungen unter `Breaking Changes` und beschreibe manuelle Schritte in ihrer Ausführungsreihenfolge.
- `docs/WEBSPACE-DEPLOYMENT.md` ist die kanonische Anleitung für Installation, Deployment, Updates und Rollback. Andere Dokumente verlinken darauf, statt sie zu duplizieren.
- Halte `DATENMODELL.md` bei Änderungen an Tabellen, Beziehungen, Datenformaten oder fachlichen Regeln synchron.
- Dokumentiere neue dauerhafte Produkt- und Architekturentscheidungen hier. Temporäre Implementierungsdetails gehören nicht in diese Datei.
- Änderungen an Authentifizierung, Berechtigungen, sensiblen Daten oder Infrastruktur benötigen vor Abschluss einen dokumentierten Review in `SECURITY-REVIEW.md`.

## Produkt und Architektur

- Die Anwendung erstellt Einheitsberichte für Feuerwehreinsätze und konsolidiert sie zu einem Gesamtbericht.
- Eine Organisation beziehungsweise Wehr ist ein strikt getrennter Mandant mit mehreren Einheiten. Einheitsnamen sind innerhalb einer Organisation über `(organization_id, name)` eindeutig.
- Zielbetrieb ist klassischer Webspace mit HTTPS, SFTP, PHP 8.2 oder neuer, Apache und MySQL 8.0 oder neuer.
- `api.php` enthält Routing und Fachlogik. `constants.php` ist die zentrale Quelle für Rollen und fachliche Auswahllisten. `support.php` enthält gemeinsame HTTP-, PDO-, Validierungs- und Mailfunktionen.
- `public/index.html` enthält das native HTML, `public/app.js` die browserseitige Logik ohne Inline-Eventhandler und `public/styles.css` die lokal ausgelieferten, responsiven Styles. Es gibt kein Frontend-Framework und keine Composer-Laufzeitabhängigkeiten.
- `.htaccess` erzwingt HTTPS, schützt nicht öffentliche Dateien, leitet `/api/*` an `api.php` weiter und liefert `public/index.html` aus.
- Root- und Unterverzeichnis-Deployment funktionieren ohne separate Pfadkonfiguration.
- API-Fehler haben die Form `{ "error": "..." }`. Eingaben werden an der API-Grenze validiert; Fehler werden weder verschluckt noch als Erfolg dargestellt.
- `docs/API.md` dokumentiert den API-Vertrag. Strukturierte Antworten enthalten native JSON-Listen und -Objekte statt JSON-Strings innerhalb von JSON. Objekt, Liste und optionale Leerwerte werden ausdrücklich unterschieden; lokale IDs werden ohne verlustbehaftete Typumwandlung validiert. Änderungen am Vertrag werden gemeinsam mit dem Browser umgesetzt und als Breaking Changes dokumentiert.
- API-Listen und abgeleitete Zusammenfassungen haben eine explizite stabile Sortierung. Verlasse dich bei MySQL-Aggregaten nicht auf eine implizite Reihenfolge; sortiere die Eingabezeilen oder das Ergebnis.
- `GET /api/bootstrap` meldet fehlende Konfiguration, Datenbankfehler und unvollständige Schemata ohne Zugangsdaten mit HTTP 503.

## Datenbank und Migrationen

- `schema.sql` definiert das vollständige aktuelle Schema für neue Installationen.
- Jede spätere Schemaänderung erhält eine kleine, fortlaufend nummerierte Datei unter `migrations/`, die vor dem zugehörigen Anwendungscode ausgeführt wird.
- Arbeite jede Migration zusätzlich in `schema.sql` ein und markiere sie dort in `schema_migrations` als angewendet.
- Lokales Docker Compose führt ausstehende Migrationen mit `docker/migrate.sh` vor dem Webstart genau einmal aus. Bestehende Dev-Volumes müssen ohne Verlust fachlicher Daten aktualisiert werden.
- Produktionsmigrationen werden nicht per SFTP automatisiert; dokumentiere ihre manuelle Ausführung in `CHANGELOG.md` und `docs/WEBSPACE-DEPLOYMENT.md`.
- Zeitpunkte, die die Anwendung als UTC interpretiert, werden mit `UTC_TIMESTAMP()` oder über eine ausdrücklich auf UTC gesetzte Datenbankverbindung geschrieben. Verlasse dich nicht auf die Zeitzone des MySQL-Hosts oder ein ungesichertes `CURRENT_TIMESTAMP`.

## Mandanten, Rollen und Benutzer

- Begrenze jede fachliche Abfrage serverseitig auf die `organization_id` des aktuellen Benutzers. UI-Ausblendung ersetzt keine Berechtigungsprüfung.
- `wehrleitung` hat keine Einheitszuordnung, verwaltet Einheiten und Benutzer, sieht nach der Übergabe an sie alle Berichte ihrer Organisation, sieht die Systemübersicht und schreibt den Gesamtbericht. Fremde Einheitsberichte bearbeitet sie nicht.
- `einheitsleitung` gehört exakt einer Einheit an, sieht deren Berichte nach der ersten Übergabe an die Einheitsführung und bearbeitet sie ausschließlich in `unit_review`.
- `fuehrungskraft` gehört mindestens einer und optional mehreren Einheiten an, schreibt dort Berichte und sieht ausschließlich ihre eigenen Berichte.
- `user_units` enthält die rollenabhängigen Einheitszuordnungen. `users.unit_id` bleibt als kompatible Primärzuordnung für Einheitsführung und Führungskräfte bestehen.
- Eine Organisation muss immer mindestens eine `wehrleitung` behalten.
- Neue Benutzer erhalten kein Startpasswort, sondern einen sieben Tage gültigen Einmallink zur Aktivierung; die Einladung nennt den Ablaufzeitpunkt in `Europe/Berlin`. Vergessene Passwörter bleiben 30 Minuten gültig, verwenden denselben gehashten Tokenmechanismus und sind pro Benutzer fünf Minuten gesperrt.
- Die Wehrleitung kann fremde Benutzerzugänge zurücksetzen und eine neue siebentägige Einladung senden. Erst nach erfolgreicher Mailannahme werden Passwort, Sitzungen und frühere Einmallinks ungültig; der eigene Zugang ist ausgeschlossen.
- Eine Passwortänderung widerruft alle Sitzungen des Benutzers. Änderungen an Passwort oder E-Mail-Adresse widerrufen außerdem alle ausstehenden Einladungs- und Wiederherstellungslinks; Tokenausstellung, Bestätigung und Kontoänderungen sperren zuerst den Benutzer und danach seine Token.
- Erfolgreiche Anmeldungen werden mit Benutzer und UTC-Zeitpunkt in `login_history` gespeichert. Nur die Wehrleitung sieht den neuesten Eintrag je Benutzer. Speichere keine IP-Adressen, Browserdaten oder fehlgeschlagenen Anmeldungen.
- Erfolgreiche Anmeldungen werden 90 Tage aufbewahrt; die Verwaltung zeigt nur den neuesten Eintrag innerhalb dieses Zeitraums. API-Nutzung einschließlich Bootstrap löst höchstens stündlich installationsweit je einen Batch von maximal 500 abgelaufenen Sitzungen und 500 älteren Login-Einträgen aus. `auth_cleanup_state` koordiniert die Worker; Bereinigung und Laufzeitpunkt sind atomar. Ohne Zugriffe oder bei Rückstand erfolgt die physische Löschung später. Gültige Sitzungen, Einmallinks und fachliche Daten bleiben unverändert; ein Cronjob ist nicht erforderlich.

## Sitzungen, Requests und E-Mail

- Die Anwendung läuft produktiv ausschließlich über HTTPS. Das Cookie `__Host-session` ist `Secure`, `HttpOnly`, `SameSite=Strict` und zwölf Stunden gültig.
- Die Datenbank speichert nur den SHA-256-Hash des zufälligen Sitzungswerts.
- Schreibende API-Anfragen verwenden `application/json`; vorhandene `Origin`-Header müssen exakt der konfigurierten HTTPS-Origin entsprechen.
- Behalte die Größenbegrenzung für Request-Bodies bei und validiere IDs, Rollen, Koordinaten und Textlängen.
- Passwörter werden mit `password_hash` gespeichert und mit `password_verify` geprüft.
- Die öffentliche Ersteinrichtung erfordert ein zufälliges `SETUP_TOKEN` mit mindestens 32 Zeichen.
- E-Mails werden über PHP `mail()` oder optional per authentifiziertem SMTP mit STARTTLS versendet. Zugangsdaten bleiben in Umgebungsvariablen oder der nicht versionierten `config.local.php`.
- Workflow-Benachrichtigungen werden erst nach erfolgreichem Speichern versendet. Empfänger ergeben sich serverseitig aus Organisation, Rolle und `user_units`; Fehler werden sichtbar gemeldet und ohne personenbezogene Inhalte protokolliert, dürfen den fachlichen Vorgang aber nicht zurückrollen.
- Direkte E-Mail-Links werden ausschließlich aus `APP_URL` und der internen Einsatz-ID gebildet. Eine Queue, persistenter Versandstatus oder automatische Wiederholung ist derzeit nicht vorgesehen.

## Einsätze und Berichte

- Ein Einsatz kann mehreren Einheiten zugeordnet sein. `(incident_id, unit_id)` ist eindeutig; jede beteiligte Einheit schreibt genau einen Bericht.
- Die Wehrleitung konsolidiert Einzelberichte in `incidents.consolidated_text`. Nur sie erhält diesen Text über die API, auch nach einer Rückgabe als erhaltenen Arbeitsstand.
- Eine manuelle laufende Nummer ist je Einheit und lokalem Kalenderjahr eindeutig.
- Ab dem allerersten Einheitsbericht bleiben gemeinsame Einsatzdaten und alle bereits vorhandenen Einheits-Fahrzeug-Snapshots erhalten, auch für alarmierte Einheiten ohne Bericht. `incidents.report_data_frozen` wird unter derselben Einsatzsperre gesetzt wie die Berichtsanlage. Spätere DIVERA-Abweichungen werden nur mit Einsatz-ID und Feldkategorien sichtbar gewarnt; neue Einheiten dürfen ihren ersten Snapshot erhalten. Es gibt keine allgemeine Korrektur-/Revisionsfunktion.
- `reports.author_name` und `report_crew.member_name` sind historische Berichtsdaten. Bestehende Besatzung behält ihren Namen auch beim Umverteilen; neu aufgenommene Personen erhalten ihren aktuellen serverseitigen Namen. Ansichten, Zusammenfassungen und PDFs verwenden die Snapshots, Ressourcen weiterhin Stammdaten. Der Prüfverlauf behält seine unveränderlichen `actor_name`-Werte.
- Die mandantengleiche Autorenzuordnung bleibt Voraussetzung der Berichtslesesicht. Ein leerer Namensbackfill repariert keine ungültige Altzuordnung und darf Berichte mit mandantenfremdem Autor nicht freigeben.
- Einheitsberichte enthalten Geschädigte und Schädiger mit optionalem Namen, Telefon und Adresse, die optionale Gesamteinsatzleitung sowie die Einsatzleitung der eigenen Einheit mit Dienstgrad und Name.
- Alarmierungszeit und Einsatzende sind erforderlich; Ausrücke- und Eintreffzeit dürfen bei abgebrochenen Einsätzen fehlen. Alle vorhandenen Zeitpunkte müssen chronologisch sein. Bei DIVERA-Einsätzen kann ein bearbeitbarer Einheitsbericht eine gleichzeitige oder spätere Alarmierung der Einheit speichern; sonst gilt die gemeinsame Alarmierungszeit. Die Berichtszeit bestimmt die Dauer, verändert aber weder die gemeinsame Einsatzzeit noch Kalenderjahr, Statistik oder Fahrzeug-Snapshot.
- Rollen, Dienstgrade, Einsatzarten, Gruppenbezeichnungen und Aufgliederungen liegen zentral in `constants.php`. Die Oberfläche lädt die fachlichen Optionen über `GET /api/options`; dupliziere sie nicht im Frontend.
- Die Aufgliederung entspricht dem Feuerwehrformular und besteht aus den Mehrfachauswahlgruppen `site`, `cause` und `technical`.
- Strukturierte meldende Person, detaillierte Einsatzortfelder, Kostenpflicht, Schadenssumme, Geräte, Löschmittel, Brandwache, Personal am Gerätehaus und Verwaltungsvermerke werden derzeit bewusst nicht erfasst.
- Berichte verwenden `author_draft`, `unit_review` und `wehr_review`. Die Initialstufe folgt der Erstellerrolle; Übergaben und kommentarpflichtige Rückgaben sind atomar, sperren den Datensatz und werden unveränderlich in `report_transitions` protokolliert.
- Frühere Prüfstufen behalten nach einer Rückgabe Leserechte. Bearbeiten darf nur der ursprüngliche Autor in `author_draft` beziehungsweise die zuständige Einheitsführung in `unit_review`; in `wehr_review` ist der Einheitsbericht unveränderlich.
- Von der Wehrführung erstellte Berichte sind für Führungskräfte und Einheitsführung der berichtenden Einheit lesbar. Die Wehrführung kann einen Bericht revisionsgeschützt als „Eingeschränkt“ markieren; dann sehen andere Rollen weiterhin Einsatz und Fahrzeuge, erhalten aber weder Berichtsdetails noch Berichtsexporte.
- Einschränkungen lassen sich nur im aktuellen `wehr_review` ändern und müssen vor einer Rückgabe aufgehoben werden. Eingeschränkte Einsätze bleiben in der Statistik enthalten; für Nicht-Wehrführungen zählen daraus keine Berichte, Besatzungen oder zusätzlichen Fahrzeuge.
- Eine Rückgabe durch die Wehrführung oder die nachträgliche Zuordnung einer weiteren Einheit leert `incidents.consolidated_at`, erhält den bisherigen Text aber als Arbeitsstand. Wiederholte oder veraltete Statusübergänge liefern HTTP 409.
- Die Wehrführung darf erst konsolidieren, wenn jede alarmierte Einheit einen Bericht in `wehr_review` hat. Führungskräfte sehen nach dem Absenden dessen Zeitpunkt, den aktuellen Status und einen ausdrücklichen Nur-Lese-Hinweis.
- `reports.revision` schützt Bearbeitungen und alle Workflowaktionen; `incidents.revision` schützt den Gesamtstand einschließlich Quellberichte und Zuordnungen. Schreibende Clients müssen ihre geladenen Revisionen mitsenden, bei Konsolidierung zusätzlich alle Quellberichts-IDs und -Revisionen. Alle beteiligten Schreibpfade sperren zuerst den Einsatz, dann die Berichte und erhöhen die betroffenen Revisionen atomar. Identische oder historisch verworfene Neuimporte lassen Revisionen und Abschluss unverändert; echte Änderungen vor dem ersten Bericht oder neue Zuordnungen erhöhen nur die Einsatzrevision. Veraltete Vorbedingungen liefern HTTP 409 ohne Änderungen. Der Browser bewahrt ungespeicherte Eingaben im offenen Formular, ohne automatisches Neuladen, Wiederholen oder persistente Inhaltskopien.
- `patient`, `caller`, Geschädigte, Schädiger und Berichtstexte sind sensible, mandantengebundene Einsatzdaten. Protokolliere sie nicht.
- Die Statistik steht Einheits- und Wehrführungen zur Verfügung. Einheitsführungen sehen ausschließlich ihre aktuell zugeordnete Einheit; Wehrführungen sehen die gesamte Organisation und können nach Einheit filtern. Wehrweite Einsatzzahlen zählen einen mehreren Einheiten zugeordneten Einsatz einmal, der Einheitenvergleich zählt seine jeweilige Zuordnung. Alarmierte Fahrzeuge der eigenen Einheit stammen aus `incident_units.vehicles`; dort als fremd markierte Fahrzeuge werden nicht gezählt. Tatsächliche Beteiligung stammt aus `report_crew` und zusätzliche Fahrzeuge aus `report_additional_vehicles`; Zeitkategorien werden mit den Grenzen aus `constants.php` in `Europe/Berlin` berechnet.
- Die Mitgliederstatistik zählt weiterhin je Mitglieds-ID; ihre Bezeichnung stammt aus dessen zeitlich letztem Einsatz im gewählten Zeitraum (bei gleicher Alarmzeit höchste Berichts-ID), nicht aus dem heutigen Stamm.
- Manuell angelegte Einsätze können revisionsgeschützt dauerhaft ausgeblendet werden. Die Wehrleitung darf dies organisationsweit auch bei vorhandenen Berichten; die Einheitsführung nur bei ausschließlicher Zuordnung ihrer Einheit und ohne Bericht. DIVERA-Einsätze sind ausgeschlossen. Fachliche Daten bleiben erhalten, alle normalen Lese-/Statistik-/Exportpfade behandeln den Einsatz als nicht vorhanden und `incident_deletions` bewahrt Akteurssnapshot und UTC-Zeitpunkt.
- `incidents.is_exercise` kennzeichnet einen manuellen oder importierten Einsatz organisationsweit als Übung und bleibt bei DIVERA-Importen unverändert. Wehrleitung darf organisationsweit ändern, Einheitsführung und Führungskräfte bei Zuordnung zu mindestens einer beteiligten Einheit. Änderungen sind einsatzrevisionsgeschützt, verändern keine Berichte und werden mit altem/neuem Wert, Akteurssnapshot und UTC-Zeitpunkt in `incident_exercise_changes` protokolliert. Übersicht, Berichte und PDFs kennzeichnen Übungen; die Statistik weist Übungen und reguläre Einsätze separat aus, enthält beide aber gemeinsam in den übrigen Kennzahlen.

## Mitglieder, Fahrzeuge und Besatzung

- Mitglieder sind fachliche Personen und keine Anmeldebenutzer.
- Eine Person wird anhand ihrer DIVERA-ID organisationsweit einmal in `members` gespeichert und über `member_units` mehreren Einheiten zugeordnet.
- Qualifikationen sind einheitsspezifisch und werden aus `cluster.qualification` sowie `cluster.consumer[*].qualifications` synchronisiert.
- `vehicles` enthält den aktuellen einheitsspezifischen Fahrzeugstamm aus `cluster.vehicle`; `incident_units.vehicles` bleibt ab dem ersten Bericht ein unveränderlicher Einsatz-Snapshot. Zusätzliche eigene Fahrzeuge eines Berichts liegen getrennt in `report_additional_vehicles`.
- Ein vollständiger Stammdatenabgleich setzt nicht mehr gelieferte Mitgliedszuordnungen inaktiv und ersetzt Qualifikations- sowie Fahrzeugzuordnungen der Einheit. Inaktive Mitglieder sind nicht neu als Besatzung auswählbar; historisch in `report_crew` verwendete Mitglieder bleiben unverändert erhalten.
- `report_crew` ist die maßgebliche strukturierte Besatzung. Ein Mitglied kommt pro Bericht höchstens einmal vor.
- Zulässige Funktionen sind `maschinist`, `einheitsfuehrer` und `besatzung`. Pro Fahrzeug gibt es höchstens einen Maschinisten und einen Einheitsführer; die Besatzung ist unbegrenzt.
- Besatzungsziele sind eigene Fahrzeuge der berichtenden Einheit, „Ohne Fahrzeug“ und „Vor Ort“. `report_crew.target_type` trennt `vehicle`, `without_vehicle` und `on_scene`, damit ein echtes Fahrzeug namens „Vor Ort“ unverändert möglich bleibt. Die beiden fahrzeuglosen Kategorien erlauben nur `besatzung`; „Vor Ort“ erscheint nicht als Fahrzeug. Der Server erzwingt diese Regeln.
- Bearbeitbare Berichte dürfen weitere Fahrzeuge aus dem aktuellen Stamm der eigenen Einheit aufnehmen. Später nicht mehr gelieferte Fahrzeuge bleiben historisch erhalten, sind aber nicht neu als Besatzungsziel auswählbar.
- Die Ressourcenansicht zeigt standardmäßig nur aktive Mitglieder. „Inaktive Mitglieder anzeigen“ steht hervorgehoben bei der Einheitsauswahl und wird wie der Einsatzstatusfilter benutzer- und rollenbezogen im Browser gespeichert; Mitglieder, eigene Fahrzeuge und Fahrzeuge anderer Einheiten sind als standardmäßig geöffnete native `<details>` einklappbar.

## DIVERA 24/7

- Jede Einheit besitzt ihren eigenen DIVERA-Access-Key.
- DIVERA ist strikt nur lesend angebunden. Externe DIVERA-Aufrufe verwenden ausschließlich HTTP `GET`.
- Verwende niemals Endpunkte, die Alarme, Rückmeldungen, Status, Besatzungen, Dateien oder andere DIVERA-Daten erstellen, ändern, bestätigen, schließen oder löschen.
- Lies Einsätze über `GET /api/v2/alarms` und Mitglieder, Qualifikationen sowie Fahrzeugstammdaten über `GET /api/v2/pull/all`.
- Rufe `pull/vehicle-status` und DIVERA-Besatzungsendpunkte nicht auf.
- `cluster.vehicle` definiert die eigenen Fahrzeuge einer Einheit. Importiere Alarmfahrzeuge als eigene oder fremde Fahrzeuge; nur eigene Fahrzeuge sind Besatzungsziele.
- Löse fremde Alarmfahrzeug-IDs nur aus einem eindeutigen Fahrzeugstamm einer anderen Einheit derselben Organisation auf. Bei fehlenden oder mehrdeutigen Treffern bleibt die ID als Anzeigename erhalten.
- Lokale POST-Importe und Synchronisationen schreiben ausschließlich in MySQL.
- Echte Access-Keys werden nie protokolliert, an den Browser ausgegeben oder committed. Ausschließlich die offensichtlich unechten `demo-local-*`-Keys aus `demo/seed.sql` dürfen für den lokalen Fake versioniert werden.
- Ein DIVERA-Einsatz ist innerhalb einer Organisation über `divera_id` eindeutig. Wiederholter Import aktualisiert Einsatz und bestehende `incident_units` nur vor dem ersten Bericht bei echten Änderungen; die Reihenfolge einer Fahrzeugliste allein ist keine Änderung. Das Importprotokoll darf trotzdem jeden erfolgreichen Import notieren.
- Führungskräfte dürfen für ihre Einheiten Einsätze erkennen und einzeln importieren. Nur Einheits- und Wehrführung dürfen Access-Keys ändern oder Mitglieder, Qualifikationen und Fahrzeuge synchronisieren.
- Die DIVERA-Box in der Einsatzübersicht erkennt offene Importe anhand von Alarm-ID und Einheit, nicht anhand des jüngsten importierten Alarms. Sie zeigt die letzten sieben Tage zuerst und hält ältere von DIVERA gelieferte, nicht importierte Alarme aufklappbar verfügbar.
- „Alles synchronisieren“ ruft `pull/all` und `alarms` je höchstens einmal ab, ersetzt die Stammdaten und importiert beziehungsweise aktualisiert alle gelieferten Einsätze.
- Der vollständige Abgleich führt alle Alarm-Upserts in stabiler DIVERA-ID-Reihenfolge vor dem Mitglieder-/Fahrzeugabgleich in derselben Transaktion aus. Damit werden bestehende und gleichzeitig angelegte Einsätze vor Mitgliedern/Ressourcen gesperrt; eine reine Vorabfrage bestehender Einsatz-IDs ersetzt diese Sperren nicht.

## Oberfläche und Barrierefreiheit

- Hauptnavigation: Einsätze, Mitglieder & Fahrzeuge, rollenabhängig Statistik, Verwaltung, System und DIVERA sowie Abmelden.
- Unter „Einsätze“ ist für Führungskräfte „Bericht erforderlich“ voreingestellt. Bisher gespeichertes „Alle Status“ wird einmalig umgestellt; andere gespeicherte Filter und eine spätere bewusste Auswahl von „Alle Status“ bleiben erhalten. Die Voreinstellung anderer Rollen bleibt unverändert.
- „System“ ist nur für die Wehrleitung sichtbar und zeigt ausschließlich kuratierte, nicht geheime Zustandsdaten einschließlich der Build-ID. Gib niemals DSN, Kennwörter, Einrichtungstoken oder DIVERA-Schlüssel aus.
- Die Oberfläche bleibt ohne Framework responsiv und mit Tastatur, Screenreader und Touch bedienbar.
- Interaktive Ziele sind mindestens 44 Pixel groß, Tastaturfokus ist sichtbar und dynamische Fehler sowie Statusänderungen werden angekündigt.
- Verwende die CSS-Custom-Properties in `public/styles.css` und wiederverwendbare Klassen statt Inline-Styles. Externe Stylesheets, Webfonts und CSS-Frameworks sind nicht vorgesehen.
- Nutze native Eingabetypen, Labels, Fieldsets und mobil bedienbare Kontrollfelder.
- Gruppiere optionale Berichtsbereiche mit nativen `<details>` und `<summary>`. Vorhandene Werte öffnen den jeweiligen Bereich beim Bearbeiten automatisch.
- Halte den Fokus in Bearbeitungsdialogen stabil und gib ihn beim Schließen an das auslösende Element zurück; nur sichtbare Fehlermeldungen erhalten gezielt den Fokus.
- Stelle Alarmierung, Ausrücken, Eintreffen, Einsatzende und Dauer in der Einzelbericht-Übersicht als getrennte semantische Zeilen dar.
- Drag-and-drop ist nur eine optionale Mausbedienung. Auswahlfelder bleiben die gleichwertige Tastatur- und Touchbedienung.
- Externe Kartenlinks verwenden OpenStreetMap, kündigen das neue Fenster an und setzen `rel="noopener"`.
- Hauptbereiche verwenden Query-basierte Deep Links über `view` beziehungsweise `incident`. Refresh und Browser-Historie stellen nur für die aktuelle Rolle erlaubte Ansichten wieder her; Hash-Fragmente bleiben Einladungs- und Wiederherstellungslinks vorbehalten.
- Sichtbare Datums- und Uhrzeitangaben der Browser-Oberfläche verwenden das Gebietsschema und das 12-/24-Stunden-Schema des Nutzers. Nutze dafür die zentralen nativen `Intl`-/`toLocale*`-Formatter; technische API- und Formulareingabewerte bleiben ISO-konform.
- Native `datetime-local`-Felder für Berichtszeiten bewahren bei unveränderter Anzeige den geladenen ISO-Zeitpunkt einschließlich Sekunden und Zeitwechsel-Offset. Geänderte nicht existente oder mehrdeutige Ortszeiten werden abgewiesen; Daueranzeigen verwenden dieselbe ISO-Auflösung.
- Neue Berichte verwenden für Ausrücken, Eintreffen und Einsatzende getrennte native Datums- und Uhrzeitfelder: Jedes Datum ist mit dem lokalen Alarmtag vorbelegt und einzeln änderbar, jede Uhrzeit bleibt leer. Ein gemeinsames Datumsfeld gibt es nicht. Die gemeinsame Alarmierung bleibt unveränderlich; die optionale Nachalarmierung bei DIVERA-Einsätzen verwendet ein separates `datetime-local`-Feld.
- Asynchrone UI-Antworten gelten nur für ihre noch aktuelle Ansicht, ihren Dialog und gegebenenfalls ihre Einheitsauswahl. Verworfene Antworten lösen weder Folgeaktionen noch verspätete Fehler im neuen Kontext aus; bereits gesendete Schreibvorgänge werden nicht automatisch wiederholt. Warnungen bleiben direkt beim auslösenden Vorgang, ohne globalen Puffer.
- Übungsänderungen erhalten offene Formularknoten und aktualisieren ausschließlich die Kennzeichnung, deren Verlauf und die durch den eigenen Schreibvorgang erhöhte Einsatzrevision. Besatzungsformulare verwenden ihre bereits geladenen Ressourcen bei Zusatzfahrzeugänderungen erneut; es gibt keine persistenten Kopien von Formularinhalten.

## Datenschutz und Geheimnisse

- Gib Passwort-Hashes, Sitzungswerte, Reset-Tokens, Konfigurationsgeheimnisse und DIVERA-Schlüssel niemals über die API aus oder in Logs aus.
- Mandanten-, Rollen- und Einheitsgrenzen gelten auch für Systemübersichten, Exporte und neue Endpunkte.
- Erweitere die Erfassung personenbezogener Daten nur auf ausdrücklichen Auftrag und aktualisiere dafür Datenmodell und Security Review.

## Tests, CI und Deployment

- Verwende die vorhandenen PHP-, MySQL- und Shell-Checks ohne zusätzliches Testframework.
- Beschreibe fachlich zusammengehörige Testfälle unmittelbar vor dem jeweiligen Prüfblock mit vier deutschen Kommentarzeilen: `Szenario:` (kurzer Titel), `Gegeben:` (Ausgangslage), `Wenn:` (Aktion), `Dann:` (erwartetes Ergebnis). Datenvarianten desselben Verhaltens dürfen einen Prüfblock teilen; reine Hilfsfunktionen und Fixtures benötigen kein Szenario.
- Ergänze für nicht triviale Änderungen einen fokussierten Check in `test/smoke.sh`, insbesondere für Mandantentrennung, Rollen, Zustandsübergänge, Import-Idempotenz und externe Nur-Lese-Grenzen.
- Jeder neu hinzugefügte oder veränderte Testfall in `test/smoke.sh` erhält unmittelbar davor einen aussagekräftigen Kommentar, der das erwartete Verhalten beschreibt.
- `test/migrations.sh` prüft, dass spätere Migrationen in Dev-Volumes genau einmal ausgeführt werden.
- `test/fake-divera.php` verweist auf die offiziellen OpenAPI-Dokumente. Halte seine GET-Antworten damit konsistent und die `demo-local-*`-Fixtures deckungsgleich mit `demo/seed.sql`; `.github/workflows/divera-api-contract.yml` prüft Pfade und dokumentierte Felder monatlich und bei relevanten Pull Requests, während undokumentierte Antwortdetails vor Änderungen manuell mit einer separaten DIVERA-Testeinheit geprüft werden müssen.
- GitHub Actions prüft PHP- und JavaScript-Syntax, Shellskripte, `schema.sql`, den HTTP-End-to-End-Fluss sowie Docker Compose gegen Apache/HTTPS und MySQL.
- Jeder Pull Request benötigt vor dem Merge einen abgeschlossenen Copilot-Review für den aktuellen Head-Commit. Setze relevante Hinweise um, beantworte und schließe alle Review-Threads und fordere nach jeder Änderung einen neuen Review an; merge erst ohne offene relevante Hinweise und mit grünen Pflichtprüfungen.
- Alle Pull Requests und Pushs auf `main` führen die Browserprüfungen einschließlich des echten rollenübergreifenden Berichtsworkflows aus und erzeugen mit dem lokalen Demo-Profil und einer gepinnten Playwright-Version insgesamt 17 UI-Screenshots aller rollenabhängigen Hauptansichten als Workflow-Artefakt. Ein separater `workflow_run` auf dem Standardbranch schreibt sie für PR-Branches dieses Repositorys in einen ersetzten Screenshot-Branch je PR und bettet unveränderliche Raw-URLs direkt in einen aktualisierten Kommentar ein; verwende dafür niemals `pull_request_target`, User Attachments oder einen persönlichen Zugriffstoken im PR-Workflow.
- Coverage-Artefakte unterscheiden PHP-Zeilen der HTTP-Smoke-Requests von benannten Browserfunktionen und dort echte Backend- von gemockten Lifecycle-Tests. Direkte CLI-/Node-Prüfungen und Zweigabdeckung werden nicht als mitgemessen ausgegeben; fehlende Messdaten sind kein Erfolg. Xdebug bleibt eine CI-/lokale Testabhängigkeit ohne Produktionskonfiguration. PHP-Assertions müssen aktiv sein.
- Pull Requests erhalten keinen Zugriff auf Deployment-Secrets.
- Nach erfolgreichen Tests eines Pushs auf `main` oder bei manueller Ausführung ausschließlich für `main` schreibt der Workflow den ausgecheckten Commit-SHA in `.build-id` und lädt diese Datei sowie `.htaccess`, `api.php`, `constants.php`, `support.php`, `public/index.html`, `public/app.js` und `public/styles.css` per SFTP mit geprüftem Host-Key hoch. Lokale Konfiguration, Schema und Migrationen werden nie automatisch deployt.
- Das produktive GitHub-Environment heißt `hiba`. Jedes weitere Ziel benötigt eigene Secrets, Schutzregeln und eine eigene Concurrency-Gruppe.

## Betrieb und Zurücksetzen

- Es gibt keine physische Lösch- oder Reset-Funktion in der Oberfläche. Das Löschen manueller Einsätze ist ausschließlich ein dauerhaftes Soft-Delete ohne Wiederherstellung.
- Ein vollständiger Reset löscht alle MySQL-Tabellen und importiert `schema.sql` neu. Dabei gehen alle Benutzer, Einsätze und Berichte endgültig verloren.
