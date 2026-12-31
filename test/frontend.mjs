import assert from 'node:assert/strict';
import fs from 'node:fs';
import {summarizeBrowser, summarizePhp} from './coverage.mjs';

// Szenario: PHP-Zeilenabdeckung aus mehreren Requests
// Gegeben: Messdaten enthalten wiederholt oder nie ausgeführte sowie unerreichbare Zeilen.
// Wenn: Die Auswertung vereint HTTP-Coverage mehrerer Requests in beiden Reihenfolgen.
// Dann: Treffer und fehlende Zeilen sind unabhängig von der Reihenfolge; unerreichbare Zeilen zählen nicht, leere Messdaten scheitern.
const phpSamples = [
  {'api.php': {1: 2, 2: -1, 3: -2}, 'support.php': {8: -1}, 'constants.php': {4: 1}},
  {'api.php': {1: -1, 2: 1, 3: -2}, 'support.php': {8: -1}, 'constants.php': {4: 1}}
];
assert.deepEqual(summarizePhp(phpSamples), {
  'api.php': {executable: 2, reached: 2, missingLines: []},
  'constants.php': {executable: 1, reached: 1, missingLines: []},
  'support.php': {executable: 1, reached: 0, missingLines: [8]}
});
assert.deepEqual(summarizePhp([...phpSamples].reverse()), summarizePhp(phpSamples));
assert.throws(() => summarizePhp([]), /Keine PHP-Coverage/);
assert.throws(() => summarizePhp([{'api.php': {1: 1}}]), /Keine Coverage/);
assert.throws(() => summarizePhp([{'api.php': {}, 'support.php': {}, 'constants.php': {}}]), /Keine ausführbaren Zeilen/);
// Szenario: Ungültige Xdebug-Zähler
// Gegeben: Ein PHP-Coverage-Eintrag hat einen Zähler außerhalb des erlaubten Formats.
// Wenn: Die Coveragemessung wertet den Eintrag aus.
// Dann: Der Zähler wird als ungültige Zeile abgelehnt.
for (const hit of [0, -3, 1.5, '1', null]) {
  assert.throws(() => summarizePhp([{...phpSamples[0], 'api.php': {1: hit}}]), /Ungültige Xdebug-Zeile/);
}
// Szenario: Browser-Funktionsabdeckung nach Navigation
// Gegeben: Mehrere Messungen treffen unterschiedliche Funktionen der Anwendung und enthalten fremde Skripte.
// Wenn: Die Browserauswertung vereinigt die Messungen und prüft auch einen unvollständigen Lauf.
// Dann: Nur Funktionen des Anwendungsskripts zählen, unbesuchte Funktionen werden ausgewiesen und fehlende Messdaten abgelehnt.
const coverageSource = 'function first(){}\nasync function second(){}\nstart().catch(showError);\n';
const coverageEntries = [
  {source: coverageSource, functions: [{functionName: 'first', ranges: [{count: 1}]}]},
  {source: coverageSource.replace(/start\(\)\.catch\(showError\);\s*$/, ''),
    functions: [{functionName: 'first', ranges: [{count: 0}]}, {functionName: 'second', ranges: [{count: 1}]}]},
  {source: 'unrelated', functions: [{functionName: 'second', ranges: [{count: 1}]}]}
];
assert.deepEqual(summarizeBrowser(coverageSource, coverageEntries), {scripts: 2, declared: 2, reached: 2, missing: []});
assert.deepEqual(summarizeBrowser(coverageSource, coverageEntries.slice(0, 1)).missing, ['second']);
assert.throws(() => summarizeBrowser(coverageSource, []), /Kein passendes/);

process.env.TZ = 'Europe/Berlin';

const documentHtml = fs.readFileSync('public/index.html', 'utf8');
const javascript = fs.readFileSync('public/app.js', 'utf8');
const html = `${documentHtml}\n${javascript}`;
// Liest eine vollständige Top-Level-Deklaration aus dem formatierten public/app.js; eingerückte Zeilen, Leerzeilen und mehrzeilige Signaturen gehören zum Rumpf.
const declaration = (name, source = javascript) => source.replaceAll('\r\n', '\n').match(
  new RegExp(`^(?:(?:async )?function ${name}\\b|const ${name} =).*(?:\\n(?:(?=[ \\t)])|(?=\\n)).*)*(?:\\n[}\\]].*)?`, 'm')
)?.[0];
// Szenario: Deklaration mit Leerzeilen unter Linux und Windows
// Gegeben: Eine mehrzeilige Deklaration hat eine Leerzeile im Rumpf; eine zweite Funktion folgt. Die Zeilen enden mit LF oder CRLF.
// Wenn: Der Testhelfer extrahiert die erste Deklaration.
// Dann: Die gesamte erste und keine Zeile der zweiten Deklaration wird geliefert.
{
  const first = 'function first(\n  a\n) {\n  one();\n\n  two();\n}';
  const source = `${first}\n\nfunction second() {}\n`;
  for (const newline of ['\n', '\r\n']) {
    assert.equal(declaration('first', source.replaceAll('\n', newline)), first);
  }
}
const css = fs.readFileSync('public/styles.css', 'utf8');
const deployment = fs.readFileSync('.github/workflows/deploy.yml', 'utf8');
const screenshotsWorkflow = fs.readFileSync('.github/workflows/ui-screenshots.yml', 'utf8');
const screenshotCommentWorkflow = fs.readFileSync('.github/workflows/ui-screenshot-comment.yml', 'utf8');
const screenshotsScript = fs.readFileSync('test/ui-screenshots.mjs', 'utf8');
// Szenario: Unbehandelte Browserfehler
// Gegeben: Eine neue Browsersitzung öffnet die Anmeldeseite mit oder ohne Seitenfehler.
// Wenn: Der gemeinsame Sitzungshelfer öffnet und schließt die Seite.
// Dann: Jede Seite wird gemessen und geschlossen; ein Seitenfehler führt zum Fehlschlag.
{
  const openSessionSource = screenshotsScript.match(/async function openSession[\s\S]*?(?=\nasync function login)/)?.[0];
  const closeSource = screenshotsScript.match(/async function close[\s\S]*?(?=\nasync function captureView)/)?.[0];
  assert(openSessionSource && closeSource, 'Gemeinsame Browser-Sitzungsprüfung fehlt');
  for (const failed of [false, true]) {
    let listener, closed = false, measured = false;
    const page = {
      on: (event, handler) => {assert.equal(event, 'pageerror'); listener = handler;},
      goto: async () => {if (failed) listener(Error('Fehler auf der Anmeldeseite'));}
    };
    const context = {newPage: async () => page, close: async () => {closed = true;}};
    const coverage = {
      start: async item => assert.equal(item, page),
      collect: async (item, group) => {assert.equal(item, page); assert.equal(group, 'backend'); measured = true;}
    };
    const {openSession, close} = new Function('browser', 'coverage', 'contextOptions', 'baseUrl', 'assert',
      `${openSessionSource};${closeSource};return {openSession,close};`)(
      {newContext: async () => context}, coverage, {}, 'https://app.test/', assert);
    const session = await openSession();
    if (failed) await assert.rejects(close(session), /Keine unbehandelten Browserfehler/);
    else await close(session);
    assert(closed && measured);
  }
}
const testWorkflow = fs.readFileSync('.github/workflows/test.yml', 'utf8');
const dockerfile = fs.readFileSync('Dockerfile', 'utf8');
const compose = fs.readFileSync('compose.yaml', 'utf8');
const htaccess = fs.readFileSync('.htaccess', 'utf8');
// Szenario: Lokal ausgelieferte, bedienbare Oberfläche
// Gegeben: HTML, JavaScript und CSS liegen als lokale Dateien vor.
// Wenn: Die Assets, Ereignisbindung, Bedienelemente und DIVERA-Box werden geprüft.
// Dann: Keine Inline-Skripte oder -Styles; Bediengröße, Fokuskontrast und der eingeklappte Importbereich sind definiert.
assert.match(documentHtml, /<link rel="stylesheet" href="public\/styles\.css">/);
assert.match(documentHtml, /<script src="public\/app\.js" defer><\/script>/);
const inlineScriptTag = /<script(?![^>]*\s+src\s*=)[^>]*>/i;
assert.doesNotMatch(documentHtml, inlineScriptTag);
assert.match('<script type="module">', inlineScriptTag);
assert.match('<script nonce="test">', inlineScriptTag);
assert.doesNotMatch('<script defer src="public/app.js">', inlineScriptTag);
assert.doesNotMatch(html, /\son[a-z]+=/);
assert.doesNotMatch(documentHtml, /<style(?:\s|>)/);
assert.doesNotMatch(html, /\sstyle="/);
assert.match(css, /--control-height:\s*44px/);
assert.match(css, /font-size:\s*1rem/);
assert.match(css, /env\(safe-area-inset-bottom\)/);
assert.match(css, /@media \(forced-colors: active\)/);
assert.match(css, /@media \(forced-colors: active\)[\s\S]*?\.error\s*\{[\s\S]*?border-inline-start-width:\s*4px/);
assert.match(javascript, /<details(?=[^>]*\bid="pendingDivera")(?=[^>]*\bhidden\b)(?=[^>]*\baria-live="polite")[^>]*>\s*<summary>\s*DIVERA Import\s*<\/summary>/);
assert.doesNotMatch(javascript, /<details(?=[^>]*\bid="pendingDivera")[^>]*\bopen(?:\s|=|>)/);
assert.match(javascript, /summary\.textContent = 'DIVERA Import – Prüfung läuft …'/);
assert.match(deployment, /put "public\/styles\.css" "public\/styles\.css"/);
assert.match(deployment, /put "public\/app\.js" "public\/app\.js"/);
// Szenario: Browserprüfung auf Pull Requests und main
// Gegeben: Der CI-Workflow startet den Browser gegen das interne Demo-System.
// Wenn: Auslöser, Browser-Pin, Netz und Artefakt-Konfiguration werden gelesen.
// Dann: Pull Requests und main-Pushs werden geprüft; Bibliothek und Container passen zusammen und die Screenshots werden als Artefakt veröffentlicht.
assert.match(screenshotsWorkflow, /pull_request:/);
assert.doesNotMatch(screenshotsWorkflow, /paths(?:-ignore)?:/);
assert.match(screenshotsWorkflow, /push:\s*\n\s*branches:\s*\n\s*- main/);
assert.doesNotMatch(screenshotsWorkflow, /pull_request_target/);
assert.match(screenshotsWorkflow, /actions\/upload-artifact@v7/);
assert.match(screenshotsWorkflow, /playwright@1\.55\.0/);
assert.match(screenshotsWorkflow, /mcr\.microsoft\.com\/playwright:v1\.55\.0-noble/);
assert.match(screenshotsWorkflow, /--network "\$network"/);
assert.match(screenshotsWorkflow, /SCREENSHOT_BASE_URL=https:\/\/web/);
assert.doesNotMatch(screenshotsWorkflow, /host\.docker\.internal/);
assert.doesNotMatch(screenshotsWorkflow, /uploads\.github\.com|user-attachments/);
// Szenario: Veröffentlichung der Screenshots nur für zulässige PRs
// Gegeben: Ein separater Workflow reagiert auf fertige Screenshot-Läufe.
// Wenn: Auslöser, Artefaktprüfung und Veröffentlichung werden überprüft.
// Dann: Nur passende PRs desselben Repositorys erhalten validierte Bilder über unveränderliche URLs ohne User Attachments; der neue Kommentar wird vor dem alten Löschvorgang erstellt.
assert.match(screenshotCommentWorkflow, /workflow_run:/);
assert.doesNotMatch(screenshotCommentWorkflow, /pull_request_target|secrets\.[A-Z_]*TOKEN/);
assert.match(screenshotCommentWorkflow, /head_repository\.full_name == github\.repository/);
assert.match(screenshotCommentWorkflow, /actions\/download-artifact@v8/);
assert.match(screenshotCommentWorkflow, /gh_2\.99\.0_linux_amd64/);
assert.doesNotMatch(screenshotCommentWorkflow, /--attach|uploads\.github\.com|user-attachments/);
assert.match(screenshotCommentWorkflow, /filename="\$\(basename "\$file"\)"/);
assert.match(screenshotCommentWorkflow, /git\/blobs/);
assert.match(screenshotCommentWorkflow, /git\/trees/);
assert.match(screenshotCommentWorkflow, /git\/commits/);
assert.match(screenshotCommentWorkflow, /refs\/heads\/\$screenshot_branch/);
assert.match(screenshotCommentWorkflow, /raw\.githubusercontent\.com\/\$GITHUB_REPOSITORY\/\$screenshot_commit/);
assert.doesNotMatch(screenshotCommentWorkflow, /Workflow-Artefakt herunterladen/);
assert.match(screenshotCommentWorkflow, /expected_files=\([\s\S]*?01-anmeldung\.png[\s\S]*?30-wehrfuehrung-verwaltung\.png/);
assert.match(screenshotCommentWorkflow, /30-wehrfuehrung-mitglieder-fahrzeuge\.png\s+30-wehrfuehrung-statistik\.png\s+30-wehrfuehrung-system\.png/);
assert.match(screenshotCommentWorkflow, /test "\$\(basename "\$\{files\[\$index\]\}"\)" = "\$\{expected_files\[\$index\]\}"/);
assert.match(screenshotCommentWorkflow, /contains\(\\"\$marker\\"\)/);
assert.match(screenshotCommentWorkflow, /commits\/\$HEAD_SHA\/pulls/);
assert.match(screenshotCommentWorkflow, /concurrency:[\s\S]*?cancel-in-progress: true/);
assert.match(screenshotCommentWorkflow, /current_head[\s\S]*?!= "\$HEAD_SHA"/);
assert.ok(
  screenshotCommentWorkflow.indexOf('gh pr comment') <
    screenshotCommentWorkflow.indexOf('issues/comments/$comment_id'),
  'Der neue Screenshot-Kommentar muss vor dem Löschen des alten veröffentlicht werden.'
);
assert.doesNotMatch(screenshotCommentWorkflow, /actions\/checkout/);
// Szenario: Screenshot-Ansichten der Rollen
// Gegeben: Das Screenshot-Skript definiert Konten, Startansicht und Rollenansichten.
// Wenn: Die Liste der erfassten Ansichten und Browsereinstellungen wird geprüft.
// Dann: Anmeldung und alle rollenabhängigen Ansichten sind erfasst; Sprache und Zeitzone entsprechen der Demo.
assert.match(screenshotsScript, /01-anmeldung\.png/);
for (const prefix of ['10-fuehrungskraft', '20-einheitsfuehrung', '30-wehrfuehrung']) {
  assert.match(screenshotsScript, new RegExp(`prefix: '${prefix}'`));
}
assert.equal((screenshotsScript.match(/^\s*\['[^']+', '[^']+', '[^']+'/gm) ?? []).length, 13);
assert.match(screenshotsScript, /viewport: \{width: 1440, height: 1000\}/);
assert.match(screenshotsScript, /locale: 'de-DE'/);
assert.match(screenshotsScript, /timezoneId: 'Europe\/Berlin'/);
for (const view of ['home', 'resources', 'statistics', 'admin', 'system', 'divera']) {
  assert.match(screenshotsScript, new RegExp(`'${view}'`));
}
for (const account of ['fuehrung.springer', 'leitung.mitte', 'wehrleitung']) {
  assert.match(screenshotsScript, new RegExp(`${account.replace('.', '\\.')}@demo\\.local`));
}
// Szenario: Deployment und Build-Identität
// Gegeben: Workflows, Dockerfile, Compose und Apache definieren den Anwendungsstart.
// Wenn: Die Deployment-Auslöser, Build-ID und Apache-Regeln werden geprüft.
// Dann: Der getestete Build ist nachvollziehbar und die Build-ID bleibt vor direktem Zugriff geschützt; die CSP bleibt gesetzt.
assert.match(deployment, /workflow_dispatch:/);
assert.match(deployment, /github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main'/);
assert.equal((deployment.match(/github\.event_name == 'workflow_dispatch' && github\.sha \|\| github\.event\.workflow_run\.head_sha/g) ?? []).length, 2);
assert.match(deployment, /put "\.build-id" "\.build-id"/);
assert.match(testWorkflow, /BUILD_ID: \$\{\{ github\.sha \}\}/);
assert.match(dockerfile, /ARG BUILD_ID=Entwicklung[\s\S]*?RUN printf '%s\\n' "\$BUILD_ID" > \.build-id/);
assert.equal((compose.match(/^\s*BUILD_ID: \$\{BUILD_ID:-Entwicklung\}$/gm) ?? []).length, 2);
assert.match(compose, /EXPECTED_BUILD_ID: \$\{BUILD_ID:-Entwicklung\}/);
assert.match(htaccess, /FilesMatch "\^\(\\\.build-id\|/);
assert.match(htaccess, /Content-Security-Policy "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'"/);
assert.match(javascript, /document\.addEventListener\('click'/);

// Szenario: Native JSON-Typen und lesbare HTTP-Fehler
// Gegeben: Die API liefert native Objekte und Listen sowie fehlerhafte Typen und Antworttexte.
// Wenn: Die Browserhelfer lesen die Antworten und validieren ihre Formen.
// Dann: Gültige JSON-Typen bleiben erhalten, ungültige Formen und Antworttexte bleiben sichtbare Fehler mit HTTP-Status.
const apiSource = declaration('api');
assert(apiSource, 'API-Helfer fehlt');
const apiTypesSource = ['apiArray', 'apiObject'].map(name => {
  const source = declaration(name);
  assert(source, `${name} fehlt`);
  return source;
}).join('\n');
const {apiArray, apiObject} = new Function(`${apiTypesSource}; return {apiArray, apiObject};`)();
// Native Antworttypen bleiben erhalten; doppelt kodierte oder falsch typisierte Werte dürfen keine leeren Formulare erzeugen.
assert.deepEqual(apiArray([]), []);
assert.deepEqual(apiArray([{unitId: 7, vehicles: []}]), [{unitId: 7, vehicles: []}]);
assert.deepEqual(apiObject({name: 'Person'}), {name: 'Person'});
for (const invalid of ['[]', '{}', null, true, 7]) {
  assert.throws(() => apiArray(invalid), /Ungültige Serverantwort: Liste erwartet/);
  assert.throws(() => apiObject(invalid), /Ungültige Serverantwort: Objekt erwartet/);
}
assert.throws(() => apiArray({}), /Liste erwartet/);
assert.throws(() => apiObject([]), /Objekt erwartet/);
const apiFor = response => new Function('fetch', `const viewContext=()=>()=>true,app={querySelector:()=>null};${apiSource}; return api;`)(async () => response);
await assert.rejects(
  apiFor(new Response('{"error":"Anmeldung erforderlich"}', {status: 401}))('/api/me'),
  error => error.status === 401 && error.message === 'Anmeldung erforderlich'
);
await assert.rejects(
  apiFor(new Response('Dienst nicht verfügbar', {status: 503}))('/api/me'),
  error => error.status === 503 && error.message === 'Dienst nicht verfügbar'
);
assert.deepEqual(await apiFor(new Response(null, {status: 204}))('/api/empty'), {});

// Szenario: Konflikt beim API-Schreibzugriff
// Gegeben: Ein Schreibzugriff erhält HTTP 409.
// Wenn: Der API-Helfer meldet die Antwort an das aufrufende Formular.
// Dann: Der Status und der Hinweis bleiben erhalten; die Anfrage wird nicht wiederholt.
{
const reportWriteSource = declaration('reportWrite');
assert(reportWriteSource, 'Revisionierter Berichtsaufruf fehlt');
let writeCalls = [];
const reportWrite = new Function('api', `${reportWriteSource}; return reportWrite;`)(async (path, options) => {
  writeCalls.push({path, method: options.method, data: JSON.parse(options.body)});
  throw Object.assign(Error('Der Bericht wurde inzwischen geändert.'), {status: 409});
});
await assert.rejects(reportWrite('/api/reports/7', {revision: 3}, 'PUT'), error =>
  error.status === 409 && /Eingaben bleiben unverändert geöffnet.*Kopieren.*neu laden/.test(error.message));
assert.deepEqual(writeCalls, [{path: '/api/reports/7', method: 'PUT', data: {revision: 3}}]);

// Szenario: Konflikt in Bearbeitung und Rückgabe
// Gegeben: Ein offener Dialog enthält ungespeicherte Eingaben und eine geladene Revision.
// Wenn: Ein Bearbeitungs- oder Rückgabeversuch scheitert mit HTTP 409.
// Dann: Revision und Eingabe wurden gesendet; Dialog und Feldwerte bleiben unverändert.
const editReportSource = declaration('editReport');
const returnReportSource = declaration('returnReport');
assert(editReportSource && returnReportSource, 'Berichtsdialoge fehlen');
for (const operation of ['edit', 'return']) {
  const report = {id: 7, incident_id: 8, unit_id: 1, revision: 3, crew: [], narrative: 'Geladen'};
  let handler;
  const dialog = {innerHTML: '', open: false, showModal() {this.open = true;}, close() {assert.fail('Konflikt darf Dialog nicht schließen');}};
  const form = {};
  const options = {
    currentReports: [report], currentIncident: {}, currentAssignments: [], dialog, apiArray,
    document: {querySelector: selector => selector === '#dialogTitle' ? {focus() {}} : form},
    esc: value => value, reportDetailsFields: () => '', restoreDialogFocus() {},
    bindForm: (selector, callback) => {handler = callback;},
    reportDetailsPayload: () => ({runningNumber: '86/2026'}),
    selectedAdditionalVehicles: () => ['Zusatzfahrzeug'],
    selectedCrew: () => [{memberId: 11, vehicle: 'Zusatzfahrzeug', role: 'besatzung'}],
    bindDuration() {}, loadReportCrew: async () => {}, reportWrite,
    load: () => assert.fail('Konflikt darf nicht nachladen'),
    incident: () => assert.fail('Konflikt darf Ansicht nicht ersetzen')
  };
  const invoke = new Function(...Object.keys(options),
    `${editReportSource}; ${returnReportSource}; return ${operation === 'edit' ? 'editReport' : 'returnReport'};`
  )(...Object.values(options));
  if (operation === 'edit') await invoke(7, {});
  else invoke(7, 8, 'return-to-unit', {});
  const markup = dialog.innerHTML;
  options.currentReports[0] = {...report, revision: 99};
  const data = operation === 'edit' ? {narrative: 'Ungespeicherter Verlauf'} : {comment: 'Ungespeicherte Rückfrage'};
  await assert.rejects(handler(data), error => error.status === 409);
  assert.equal(dialog.open, true);
  assert.equal(dialog.innerHTML, markup);
  assert.equal(writeCalls.at(-1).data.revision, 3);
  assert.equal(writeCalls.at(-1).data[operation === 'edit' ? 'narrative' : 'comment'], Object.values(data)[0]);
  if (operation === 'edit') {
    assert.deepEqual(writeCalls.at(-1).data.additionalVehicles, ['Zusatzfahrzeug']);
    assert.deepEqual(writeCalls.at(-1).data.crew, [{memberId: 11, vehicle: 'Zusatzfahrzeug', role: 'besatzung'}]);
  }
}

// Szenario: Konflikt beim Gesamtbericht
// Gegeben: Ein offener Gesamtbericht hat einen geladenen Einsatzstand und Quellrevisionen.
// Wenn: Die Wehrführung speichert, aber die Änderung erzeugt HTTP 409.
// Dann: Die Revisionen werden vollständig gesendet und das Formular bleibt unverändert offen.
const consolidationBinding = javascript.match(/if \(me\.role === 'wehrleitung' && mayConsolidate\)[\s\S]*?\n {6}\}\);/)?.[0];
assert(consolidationBinding, 'Revisioniertes Konsolidierungsformular fehlt');
let consolidationHandler;
new Function('me', 'mayConsolidate', 'bindForm', 'reportWrite', 'id', 'item', 'reports', 'load', 'incident', consolidationBinding)(
  {role: 'wehrleitung'}, true, (selector, handler) => {consolidationHandler = handler;}, reportWrite,
  8, {revision: 12}, [{id: 7, revision: 3}, {id: 9, revision: 5}],
  () => assert.fail('Konflikt darf nicht nachladen'), () => assert.fail('Konflikt darf Ansicht nicht ersetzen')
);
const unsavedConsolidation = {text: 'Ungespeicherter Gesamttext'};
await assert.rejects(consolidationHandler(unsavedConsolidation), error => error.status === 409);
assert.deepEqual(unsavedConsolidation, {text: 'Ungespeicherter Gesamttext'});
assert.deepEqual(writeCalls.at(-1), {path: '/api/incidents/8/consolidation', method: 'PUT',
  data: {text: 'Ungespeicherter Gesamttext', revision: 12, reportVersions: [{id: 7, revision: 3}, {id: 9, revision: 5}]}});

// Szenario: Konflikt bei direkter Übergabe
// Gegeben: Eine direkte Workflow-Aktion hat den Berichtsstand geladen.
// Wenn: Die Übergabeantwort lautet HTTP 409.
// Dann: Die geladene Revision wird gesendet und es wird nicht nachgeladen.
const submitReportSource = declaration('submitReport');
assert(submitReportSource, 'Revisionierte Übergabe fehlt');
let submissionError;
const submitReport = new Function('currentReports', 'reportWrite', 'load', 'incident', 'showError',
  `${submitReportSource}; return submitReport;`)(
  [{id: 7, revision: 3}], reportWrite, () => assert.fail('Konflikt darf nicht nachladen'),
  () => assert.fail('Konflikt darf Ansicht nicht ersetzen'), error => {submissionError = error;}
);
await submitReport(7, 8, 'submit-to-command');
assert.equal(submissionError.status, 409);
assert.deepEqual(writeCalls.at(-1), {path: '/api/reports/7/submit-to-command', method: 'POST', data: {revision: 3}});
}

// Szenario: Wiederherstellungslink im Browser
// Gegeben: Eine URL enthält einen Einladungs- oder Wiederherstellungstoken.
// Wenn: Die Anwendung fragt den Kontext ab und behandelt gültige und ungültige Links.
// Dann: Formular und Passwortmanager-Felder sind korrekt; bei ungültigen Links wird das Fragment entfernt und ein neuer Link angeboten.
const resetPasswordSource = declaration('resetPassword');
assert(resetPasswordSource, 'resetPassword fehlt');
assert.match(resetPasswordSource, /password-reset\/context.*method: 'POST'.*JSON\.stringify\(\{token\}\)/);
assert(resetPasswordSource.indexOf('autocomplete="username"') < resetPasswordSource.indexOf('autocomplete="new-password"'));
assert.match(resetPasswordSource, /name="username" type="email" autocomplete="username"[^>]+readonly/);
assert.match(resetPasswordSource, /catch \(error\) \{\s*history\.replaceState\(\{\}, '', location\.pathname\)/);
assert.match(resetPasswordSource, /Link nicht mehr gültig/);
assert.match(resetPasswordSource, /data-action="forgotPassword">Neuen Link anfordern/);
assert.match(html, /fragment\.get\('invite'\)/);
assert.match(html, /fragment\.get\('reset'\)/);

// Szenario: Auswahl eines Dienstgrads
// Gegeben: Der Browser kennt gültige Dienstgrade sowie einen historischen, nicht mehr gelisteten Wert.
// Wenn: Die Auswahl wird für vorhandene, fehlende und historische Werte gerendert.
// Dann: Der passende Wert ist markiert; ein alter Wert bleibt einmalig und eine leere Auswahl ist möglich.
const source = html.match(/function rankOptions[\s\S]*?(?=\nfunction reportDetailsFields)/)?.[0];
assert(source, 'rankOptions fehlt');

const rankOptions = new Function('ranks', 'esc', `${source}; return rankOptions;`)(
  {BM: 'Brandmeister', GBI: 'Gemeindebrandinspektor', SBI: 'Stadtbrandinspektor'},
  value => String(value)
);

assert.match(rankOptions('BM'), /value="BM" selected>BM – Brandmeister/);
assert.match(rankOptions('GBI'), /value="GBI" selected>GBI – Gemeindebrandinspektor/);
assert.match(rankOptions('SBI'), /value="SBI" selected>SBI – Stadtbrandinspektor/);
assert.match(rankOptions(''), /^<option value="">Keine Angabe<\/option>/);
assert.match(rankOptions('ALT'), /value="ALT" selected>ALT/);
assert.equal((rankOptions('ALT').match(/value="ALT"/g) ?? []).length, 1);

// Szenario: Statusanzeige und bedienbare Formulare
// Gegeben: Die Einsatzübersicht und ihre Formulare brauchen Status, Einheitsauswahl und Absendeaktionen.
// Wenn: Statusausgabe, Formularkontrollen und Validierungsbindung werden geprüft.
// Dann: Der Status ist benannt und erkennbar, Eingaben werden validiert und Absendeaktionen bleiben auffindbar.
const incidentStatusSource = declaration('incidentStatus');
assert(incidentStatusSource, 'incidentStatus fehlt');
const incidentStatus = new Function('esc', `${incidentStatusSource}; return incidentStatus;`)(value => String(value));
for (const label of ['Bericht erforderlich', 'Prüfung erforderlich', 'Bereit zur Konsolidierung', 'Abgeschlossen']) {
  assert.match(incidentStatus({reportStatus: {label}}), new RegExp(`<b>Status:</b> ${label}`));
}
assert.match(css, /\.incident-status\s*\{[\s\S]*?border-inline-start:\s*4px solid/);
assert.match(html, /<fieldset class="unit-picker"><legend>Einheiten<\/legend><details><summary>Einheiten auswählen<\/summary><div class="check-grid">/);
assert.match(css, /button,\s*input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\),\s*select\s*\{\s*min-height:\s*var\(--control-height\)/);
assert.match(css, /\.unit-picker summary\s*\{[\s\S]*?min-height:\s*var\(--control-height\)/);
assert.match(css, /\.unit-picker \.check-grid\s*\{[\s\S]*?position:\s*absolute[\s\S]*?top:\s*calc\(100% \+ \.25rem\)[\s\S]*?inset-inline:\s*0/);
assert.match(html, /const error = Error\(r\.ok \? 'Ungültige Serverantwort' : text\);\s*error\.status = r\.status;\s*throw error/);
assert.match(html, /boxes\.forEach\(box => box\.setCustomValidity\(count \? '' : 'Wählen Sie mindestens eine Einheit aus\.'\)\)/);
assert.match(html, /if \(form\.getAttribute\('aria-busy'\) === 'true'\) return/);
assert.match(html, /e\.submitter \|\| form\.querySelector\('button\[type=submit\],button:not\(\[type\]\)'\)/);
assert.equal((html.match(/<button class="form-action">(?:Anmelden|Anlegen|Einladung senden|Speichern)<\/button>/g) ?? []).length, 5);
assert.match(html, /<form id="login" class="grid">[\s\S]*?<button class="form-action">Anmelden<\/button>/);
assert.match(html, /<form id="incident" class="grid">[\s\S]*?<button class="form-action">Anlegen<\/button>/);
assert.match(html, /<form id="divera" class="grid">[\s\S]*?<button class="form-action">Speichern<\/button>/);
assert.match(css, /\.form-action\s*\{[\s\S]*?align-self:\s*end/);

// Szenario: Stabile Einsatzfilteroptionen
// Gegeben: Einsätze enthalten wiederholte Statuswerte und eine gespeicherte Auswahl oder unbekannte Schlüssel.
// Wenn: Die Optionen des Statusfilters werden erzeugt.
// Dann: Status sind eindeutig und verständlich beschriftet; unbekannte gespeicherte Werte werden nicht erfunden.
const filterOptionsSource = declaration('incidentFilterOptions');
assert(filterOptionsSource, 'incidentFilterOptions fehlt');
const filterLabelsSource = declaration('incidentStatusFilterLabels');
assert(filterLabelsSource, 'incidentStatusFilterLabels fehlt');
const incidentFilterOptions = new Function('esc', `${filterLabelsSource};${filterOptionsSource}; return incidentFilterOptions;`)(value => String(value));
assert.equal(incidentFilterOptions([
  {reportStatus: {key: 'reports_pending', label: 'Bericht ausstehend: Löschzug'}},
  {reportStatus: {key: 'submitted', label: 'An Wehrführung übergeben'}},
  {reportStatus: {key: 'reports_pending', label: 'Berichte ausstehend: Löschzug, Löschgruppe'}},
  {reportStatus: {key: 'report_exists', label: 'Einsatzbericht vorhanden: Löschzug'}}
]), '<option value="reports_pending">Berichte ausstehend</option><option value="submitted">Bericht abgegeben</option><option value="report_exists">Einsatzbericht vorhanden</option>');
assert.match(incidentFilterOptions([{reportStatus: {key: 'reports_pending'}}], 'ready'), /value="ready">Bereit zur Konsolidierung/);
assert.doesNotMatch(incidentFilterOptions([], 'unknown'), /unknown/);
assert.doesNotMatch(incidentFilterOptions([], 'toString'), /toString/);
assert.equal(incidentFilterOptions([{reportStatus: {key: 'toString'}}]), '<option value="toString">toString</option>');

// Szenario: Einsatzliste filtern
// Gegeben: Eine Wehrführung sieht reguläre und als Übung markierte Einsätze mit verschiedenen Berichtsstatus.
// Wenn: Sie filtert nach Status, Übungsart oder beidem; auch blockierter Speicher wird geprüft.
// Dann: Nur passende Karten bleiben sichtbar, leere Ergebnisse werden angezeigt und der Filter bleibt ohne Speicher benutzbar.
const filterSource = declaration('filterIncidents');
assert(filterSource, 'filterIncidents fehlt');
const filterPreferenceSource = html.match(/function incidentFilterPreference[\s\S]*?(?=\nfunction filterIncidents)/)?.[0];
assert(filterPreferenceSource, 'incidentFilterPreference fehlt');
const cards = [
  {dataset: {incidentStatus: 'report_required', incidentExercise: '0'}, hidden: false},
  {dataset: {incidentStatus: 'submitted', incidentExercise: '1'}, hidden: false}
];
const noFilteredIncidents = {hidden: true};
const storedFilters = new Map();
const incidentFilterPreference = new Function('localStorage', 'me', `${filterPreferenceSource}; return incidentFilterPreference;`)(
  {getItem: key => storedFilters.get(key), setItem: (key, value) => storedFilters.set(key, value)},
  {id: 42, role: 'wehrleitung'}
);
const filterIncidents = new Function('document', 'incidentFilterPreference', `${filterSource}; return filterIncidents;`)(
  {querySelectorAll: () => cards, querySelector: () => noFilteredIncidents},
  incidentFilterPreference
);
filterIncidents('submitted');
assert.deepEqual(cards.map(card => card.hidden), [true, false]);
assert.equal(noFilteredIncidents.hidden, true);
assert.equal(storedFilters.get('incidentStatusFilter:42:wehrleitung'), 'submitted');
filterIncidents('ready');
assert.equal(noFilteredIncidents.hidden, false);
filterIncidents('');
assert.deepEqual(cards.map(card => card.hidden), [false, false]);
filterIncidents('', '1');
assert.deepEqual(cards.map(card => card.hidden), [true, false]);
filterIncidents('report_required', '1');
assert.deepEqual(cards.map(card => card.hidden), [true, true]);
const blockedPreference = new Function('localStorage', 'me', `${filterPreferenceSource}; return incidentFilterPreference;`)(
  {getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }},
  {id: 42, role: 'wehrleitung'}
);
assert.equal(blockedPreference(), '');
assert.equal(blockedPreference('submitted'), 'submitted');
// Szenario: Rollenabhängige Migration des Statusfilters
// Gegeben: Benutzer verschiedener Rollen haben alte gespeicherte Filter oder keinen Zugriff auf den Browser-Speicher.
// Wenn: Die Anwendung liest und ändert die jeweilige Filtereinstellung.
// Dann: Nur Führungskräfte erhalten den neuen Standard; alte Alle-Auswahl wird einmalig umgestellt, bewusste und andere gespeicherte Filter bleiben erhalten.
{
const storage = new Map();
const preferenceFor = (id, role, localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value)
}) => new Function('localStorage', 'me', `${filterPreferenceSource}; return incidentFilterPreference;`)(localStorage, {id, role});
const forcePreference = preferenceFor(42, 'fuehrungskraft');
const legacyKey = 'incidentStatusFilter:42:fuehrungskraft';
assert.equal(forcePreference(), 'report_required');
storage.set(legacyKey, '');
assert.equal(forcePreference(), 'report_required');
forcePreference(forcePreference());
assert.equal(storage.get(`${legacyKey}:v2`), 'report_required');
assert.equal(forcePreference(''), '');
assert.equal(forcePreference(), '');
assert.equal(storage.get(legacyKey), '');
assert.equal(forcePreference('submitted'), 'submitted');
assert.equal(forcePreference(), 'submitted');
storage.set('incidentStatusFilter:43:fuehrungskraft', 'report_exists');
assert.equal(preferenceFor(43, 'fuehrungskraft')(), 'report_exists');
for (const role of ['einheitsleitung', 'wehrleitung']) {
  const preference = preferenceFor(42, role);
  assert.equal(preference(), '');
  preference('submitted');
  assert.equal(preference(), 'submitted');
  assert.equal(storage.has(`incidentStatusFilter:42:${role}:v2`), false);
}
const unavailable = {
  getItem() {throw Error('blocked');},
  setItem() {throw Error('blocked');}
};
const blockedForcePreference = preferenceFor(42, 'fuehrungskraft', unavailable);
assert.equal(blockedForcePreference(), 'report_required');
assert.equal(blockedForcePreference(''), '');
assert.equal(blockedForcePreference('submitted'), 'submitted');
assert.match(incidentFilterOptions([{reportStatus: {key: 'submitted'}}], 'report_required'), /value="report_required">Bericht erforderlich/);
}
// Szenario: Status- und Übungsfilter in der Oberfläche
// Gegeben: Die Übersicht kennt Berichtsstatus und Übungskennzeichnung.
// Wenn: Die Anwendung baut die Einsatzliste und verbindet beide Filter.
// Dann: Beschriftete Eingaben sind vorhanden, und die Filterwerte werden gemeinsam angewandt.
assert.match(html, /<label>Status filtern<select id="incidentStatusFilter"/);
assert.match(html, /<label>Art filtern<select id="incidentExerciseFilter"/);
assert.match(html, /data-incident-exercise="\$\{i\.is_exercise \? '1' : '0'\}"/);
assert.match(html, /Reguläre Einsätze/);
assert.match(html, /Übungen/);
assert.match(html, /const selectedStatus = incidentFilterPreference\(\)/);
assert.match(html, /incidentFilterOptions\(incidents, selectedStatus\)/);
assert.match(html, /const applyFilters = \(\) => filterIncidents\(statusFilter\.value, exerciseFilter\.value\)/);
assert.match(html, /exerciseFilter\.addEventListener\('change', applyFilters\)/);

// Szenario: Lokale Eingabe an der Zeitumstellung
// Gegeben: Ein Bericht enthält einen gespeicherten UTC-Wert in einer mehrdeutigen Ortszeit.
// Wenn: Die Anwendung liest unveränderte und geänderte Felder mit eindeutigen, doppelten oder fehlenden Ortszeiten.
// Dann: Unveränderte Eingaben bewahren den genauen UTC-Wert; neue mehrdeutige oder nicht existente Zeiten werden abgewiesen.
const reportFieldsSource = html.match(/function contactFields[\s\S]*?(?=\nfunction bindDuration)/)?.[0];
assert(reportFieldsSource, 'Berichtsdetails fehlen');
const dateTimeSource = html.match(/function localDateTime[\s\S]*?(?=\nfunction contactFields)/)?.[0];
assert(dateTimeSource, 'Lokale Berichtszeiten fehlen');
const {localDateTime, dateTimeAttributes, reportDateTime} = new Function(
  'esc', `${dateTimeSource}; return {localDateTime,dateTimeAttributes,reportDateTime};`
)(value => String(value ?? ''));
const originalIso = '2026-10-25T01:30:42.000Z';
const originalLocal = '2026-10-25T02:30';
assert.equal(localDateTime(originalIso), originalLocal);
assert.equal(reportDateTime({value: originalLocal, dataset: {originalLocal, originalIso}}, 'Eintreffzeit'), originalIso);
assert.equal(reportDateTime({value: '2026-10-25T03:30', dataset: {}}, 'Eintreffzeit'), '2026-10-25T02:30:00.000Z');
assert.throws(() => reportDateTime({value: '2026-10-25T02:30', dataset: {}}, 'Eintreffzeit'), /mehrdeutig/);
assert.throws(() => reportDateTime({value: '2026-03-29T02:30', dataset: {}}, 'Eintreffzeit'), /existiert in Ihrer Zeitzone nicht/);
const {reportDetailsFields} = new Function(
  'esc', 'ranks', 'dateTimeAttributes', 'incidentTypes', 'reportClassifications', 'classificationLabels', 'localDateTime',
  `${apiTypesSource}; ${reportFieldsSource}; return {reportDetailsFields};`
)(
  value => String(value ?? ''),
  {BM: 'Brandmeister', BI: 'Brandinspektor'},
  dateTimeAttributes,
  ['Technische Hilfe'],
  {site: ['Wohngebäude'], cause: ['Unbekannt'], technical: ['Menschen in Notlage']},
  {site: 'Einsatzstelle', cause: 'Schadensursache', technical: 'Technische Hilfe'},
  localDateTime
);
// Szenario: Details eines bestehenden Berichts
// Gegeben: Ein Bericht enthält DIVERA-Nummer, Kontakt-, Leitungs- und Klassifikationsdaten sowie einen gespeicherten Zeitpunkt.
// Wenn: Das Bearbeitungsformular wird gerendert.
// Dann: Nur-Lese-Daten bleiben unveränderlich, ausgefüllte Bereiche öffnen sich und die Originalzeit bleibt erhalten.
const reportFields = reportDetailsFields('edit', {
  foreign_id: 'E-42',
  divera_id: '42',
  started_at: '2026-08-22T18:00'
}, {
  running_number: '7/2026',
  departed_at: originalIso,
  damaged_party: {name: 'Max', phone: '', address: ''},
  damaging_party: {},
  incident_command: {rank: 'BI', name: 'A', additionalRank: 'BM', additionalName: 'B'},
  classification: {site: ['Wohngebäude'], cause: [], technical: []}
});
assert.match(reportFields, /DIVERA-Einsatznummer<input value="E-42" readonly>/);
assert.doesNotMatch(reportFields, /DIVERA-Einsatznummer<input name=/);
assert.equal((reportFields.match(/class="command-row"/g) ?? []).length, 2);
assert(reportFields.indexOf('Gesamteinsatzleitung') < reportFields.indexOf('Einsatzleitung der Einheit'));
assert.match(reportFields, /name="commandRank">[\s\S]*?<option value="BI" selected>BI – Brandinspektor/);
assert.match(reportFields, /name="commandName" value="A"/);
assert.match(reportFields, /name="additionalCommandRank">[\s\S]*?<option value="BM" selected>BM – Brandmeister/);
assert.match(reportFields, /name="additionalCommandName" value="B"/);
assert.match(reportFields, /name="departedAt"[^>]+data-original-local="2026-10-25T02:30"[^>]+data-original-iso="2026-10-25T01:30:42.000Z"/);
assert.equal((reportFields.match(/class="form-section" open/g) ?? []).length, 3);
assert.match(reportDetailsFields('new', {foreign_id: '', started_at: ''}), /DIVERA-Einsatznummer<input value="Nicht vorhanden" readonly>/);
// Szenario: Datumsfelder eines neuen Berichts
// Gegeben: Die Alarmierung liegt am Folgetag in der lokalen Zeitzone.
// Wenn: Das Formular für einen neuen Bericht wird gerendert.
// Dann: Drei einzelne Datumsfelder übernehmen den lokalen Alarmtag; die Uhrzeiten bleiben leer und die Alarmierung bleibt unveränderlich.
const newReportFields = reportDetailsFields('new', {started_at: '2026-08-22T22:30:42.000Z'});
assert.match(newReportFields, /name="alarmedAt"[^>]+value="2026-08-23T00:30"[^>]+readonly/);
assert.doesNotMatch(newReportFields, /Gemeinsames Datum|name="reportDate"/);
for (const name of ['departedAt', 'arrivedAt', 'endedAt']) {
  assert.match(newReportFields, new RegExp(`name="${name}Date" type="date" value="2026-08-23"`));
  assert.match(newReportFields, new RegExp(`name="${name}" type="time"[^>]*>`));
  assert.doesNotMatch(newReportFields, new RegExp(`name="${name}"[^>]*value=`));
}
assert.doesNotMatch(reportFields, /name="reportDate"|type="time"|name="departedAtDate"/);
// Szenario: Optionale Nachalarmierung
// Gegeben: Ein DIVERA-Einsatz hat eine gemeinsame und der Bericht eine spätere Alarmierungszeit.
// Wenn: Ein neuer Bericht oder die Bearbeitung des vorhandenen Berichts wird geöffnet.
// Dann: Die Quellzeit bleibt unveränderlich; eine gespeicherte Nachalarmierung öffnet das eigene Feld mit unverändertem ISO-Wert.
const importedIncident = {divera_id: '42', started_at: '2026-10-25T00:30:00.000Z'};
assert.match(reportDetailsFields('new', importedIncident), /<details class="form-section" ><summary>Nachalarmierung der Einheit<\/summary>.*name="unitAlarmedAt"[^>]+value=""/);
const delayedFields = reportDetailsFields('edit', importedIncident, {alarmed_at: originalIso});
assert.match(delayedFields, /name="alarmedAt"[^>]+data-original-iso="2026-10-25T00:30:00.000Z"[^>]+readonly/);
assert.match(delayedFields, /<details class="form-section" open><summary>Nachalarmierung der Einheit<\/summary>.*name="unitAlarmedAt"[^>]+data-original-iso="2026-10-25T01:30:42.000Z"/);
assert.doesNotMatch(newReportFields, /name="unitAlarmedAt"/);

// Szenario: Strukturierte Berichtsdetails
// Gegeben: Kontakte, Einsatzleitungen und Aufgliederungen können als native oder falsch serialisierte Werte vorliegen.
// Wenn: Bearbeitungsfelder und Zusammenfassungen werden erzeugt.
// Dann: Native Daten bleiben erhalten, leere Objekte bleiben ohne sichtbaren Inhalt und JSON-Strings werden abgelehnt.
{
const summarySource = ['contactSummary', 'commandSummary', 'classificationSummary']
  .map(name => declaration(name)).join('\n');
const summaries = new Function('esc', 'classificationLabels',
  `${apiTypesSource}; ${summarySource}; return {contactSummary,commandSummary,classificationSummary};`
)(value => String(value ?? '').replaceAll('<', '&lt;'), {site: 'Einsatzstelle'});
assert.match(summaries.contactSummary('Geschädigt', {name: 'Max <Muster>', phone: '0123', address: 'Hauptstraße'}), /Max &lt;Muster> · 0123 · Hauptstraße/);
assert.equal(summaries.contactSummary('Geschädigt', {}), '');
assert.match(summaries.commandSummary({rank: 'BI', name: 'A', additionalRank: 'BM', additionalName: 'B'}), /Gesamteinsatzleitung: BI A.*Einsatzleitung der Einheit: BM B/);
assert.equal(summaries.commandSummary({}), '');
assert.match(summaries.classificationSummary({site: ['Wohngebäude'], cause: []}), /Einsatzstelle:.*Wohngebäude/);
assert.equal(summaries.classificationSummary({}), '');
for (const field of ['damaged_party', 'damaging_party', 'incident_command', 'classification']) {
  assert.throws(() => reportDetailsFields('edit', {}, {[field]: '{}'}), /Objekt erwartet/);
}
}

// Szenario: Einsatzdauer an einem Zeitwechsel
// Gegeben: Anzeigezeiten können fehlen oder trotz gleicher Ortszeit verschiedene UTC-Zeitpunkte bezeichnen.
// Wenn: Die Dauer wird initial und nach einer mehrdeutigen Änderung berechnet.
// Dann: Fehlende Zeiten zeigen einen Platzhalter; gespeicherte Zeiten ergeben die echte Dauer, eine mehrdeutige Eingabe zeigt einen Fehler.
const durationSource = declaration('durationText');
assert(durationSource, 'durationText fehlt');
const durationText = new Function(`${durationSource}; return durationText;`)();
assert.equal(durationText(null, null), '–');
assert.equal(durationText(null, '2026-08-22T19:00:00Z'), '–');
const bindDurationSource = declaration('bindDuration');
assert(bindDurationSource, 'bindDuration fehlt');
const durationOutput = {textContent: ''};
let updateDuration;
const durationForm = {
  elements: {
    alarmedAt: {value: '2026-10-25T02:30', dataset: {originalLocal: '2026-10-25T02:30', originalIso: '2026-10-25T00:30:00.000Z'}},
    endedAt: {
      value: '2026-10-25T02:30',
      dataset: {originalLocal: '2026-10-25T02:30', originalIso: '2026-10-25T01:30:00.000Z'},
      addEventListener: (event, handler) => {assert.equal(event, 'input'); updateDuration = handler;}
    }
  },
  querySelector: selector => {assert.equal(selector, '.duration'); return durationOutput;}
};
const bindDuration = new Function(
  'durationText', 'reportDateTime', `${bindDurationSource}; return bindDuration;`
)(durationText, reportDateTime);
bindDuration(durationForm);
assert.equal(durationOutput.textContent, 'Einsatzdauer: 1 Std. 0 Min.');
durationForm.elements.endedAt = {...durationForm.elements.endedAt, value: '2026-10-25T02:30', dataset: {}};
updateDuration();
assert.match(durationOutput.textContent, /Einsatzdauer: Einsatzende ist wegen der Zeitumstellung mehrdeutig/);

// Szenario: Dauer und Nutzlast bei Nachalarmierung
// Gegeben: Ein Importbericht zeigt die gemeinsame Alarmierung und eine später gespeicherte Alarmierungszeit der Einheit.
// Wenn: Die Nachalarmierung wird unverändert gespeichert und anschließend geleert.
// Dann: Der ISO-Wert einschließlich Sekunden und Offset-Bedeutung bleibt erhalten; danach gelten null und die gemeinsame Alarmzeit.
{
  const payloadSource = declaration('reportDetailsPayload');
  const payload = new Function('reportDateTime', 'reportClassifications', `${payloadSource}; return reportDetailsPayload;`)(reportDateTime, {});
  const fields = {...durationForm.elements};
  const noop = () => {};
  let updateAlarm;
  fields.unitAlarmedAt = {value: originalLocal, dataset: {originalLocal, originalIso}, addEventListener: (_, handler) => {updateAlarm = handler;}};
  fields.endedAt = {value: '2026-10-25T03:30', dataset: {}, addEventListener: noop};
  for (const name of ['runningNumber', 'departedAt', 'arrivedAt', 'incidentType', 'damagedName', 'damagedPhone', 'damagedAddress',
    'damagingName', 'damagingPhone', 'damagingAddress', 'commandRank', 'commandName', 'additionalCommandRank', 'additionalCommandName']) {
    fields[name] = {value: ''};
  }
  const form = {elements: fields, querySelector: () => durationOutput, querySelectorAll: () => []};
  bindDuration(form);
  assert.equal(durationOutput.textContent, 'Einsatzdauer: 0 Std. 59 Min.');
  assert.equal(payload(form).unitAlarmedAt, originalIso);
  fields.unitAlarmedAt.value = '';
  updateAlarm();
  assert.equal(durationOutput.textContent, 'Einsatzdauer: 2 Std. 0 Min.');
  assert.equal(payload(form).unitAlarmedAt, null);
}

// Szenario: Getrennte Berichtszeitfelder und Nutzlast
// Gegeben: Ein neuer Bericht hat vorbelegte Datumsfelder und noch keine Uhrzeiten.
// Wenn: Ausrücke- und Einsatzenddatum werden getrennt geändert und auch ungültige Zeitwechselwerte eingegeben.
// Dann: Die Eingaben bleiben unabhängig, und Nutzlast und Dauer verwenden dieselbe ISO-Auflösung oder melden den jeweiligen Fehler.
{
const control = value => ({value, dataset: {}, listeners: {}, addEventListener(event, handler) {this.listeners[event] = handler;}});
const form = {elements: {}, querySelector: () => output};
const output = {textContent: ''};
form.elements.alarmedAt = {value: '2026-08-22T23:00', dataset: {}};
for (const name of ['departedAt', 'arrivedAt', 'endedAt']) {
  form.elements[`${name}Date`] = control('2026-08-22');
  form.elements[name] = {...control(''), type: 'time', name, form};
}
bindDuration(form);
assert.equal(output.textContent, 'Einsatzdauer: –');
assert.equal(reportDateTime(form.elements.departedAt, 'Ausrückezeit'), null);
assert.throws(() => reportDateTime(form.elements.endedAt, 'Einsatzende', true), /erforderlich/);
form.elements.departedAtDate.value = '2026-08-24';
form.elements.departedAt.value = '00:10';
form.elements.endedAtDate.value = '2026-08-23';
form.elements.endedAt.value = '00:30';
assert.equal(form.elements.departedAtDate.value, '2026-08-24');
assert.equal(form.elements.departedAt.value, '00:10');
assert.equal(form.elements.arrivedAtDate.value, '2026-08-22');
assert.equal(form.elements.endedAtDate.value, '2026-08-23');
assert.equal(form.elements.endedAt.value, '00:30');
assert.equal(form.elements.alarmedAt.value, '2026-08-22T23:00');
assert.equal(reportDateTime(form.elements.endedAt, 'Einsatzende', true), '2026-08-22T22:30:00.000Z');
form.elements.endedAt.listeners.input();
assert.equal(output.textContent, 'Einsatzdauer: 1 Std. 30 Min.');
form.elements.endedAtDate.value = '2026-08-24';
form.elements.endedAtDate.listeners.input();
assert.equal(output.textContent, 'Einsatzdauer: 25 Std. 30 Min.');
assert.equal(form.elements.arrivedAtDate.value, '2026-08-22');
form.elements.endedAtDate.value = '';
assert.throws(() => reportDateTime(form.elements.endedAt, 'Einsatzende'), /ungültig/);
form.elements.endedAtDate.value = '2026-03-29';
form.elements.endedAt.value = '02:30';
assert.throws(() => reportDateTime(form.elements.endedAt, 'Einsatzende'), /existiert in Ihrer Zeitzone nicht/);
form.elements.endedAtDate.value = '2026-10-25';
assert.throws(() => reportDateTime(form.elements.endedAt, 'Einsatzende'), /mehrdeutig/);
}

// Szenario: Lokalisierte Datumsausgabe
// Gegeben: Ein gültiger, ein fehlender und ein ungültiger Zeitpunkt stehen bereit.
// Wenn: Der Browser formatiert die Zeitpunkte für die Anzeige.
// Dann: Das Benutzerformat wird verwendet; fehlende oder ungültige Werte zeigen einen Platzhalter.
const formatDateTimeSource = declaration('formatDateTime');
assert(formatDateTimeSource, 'formatDateTime fehlt');
const formatDateTime = new Function(`${formatDateTimeSource}; return formatDateTime;`)();
const sampleDateTime = '2026-09-04T07:05:00Z';
assert.equal(formatDateTime(sampleDateTime), new Date(sampleDateTime).toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'}));
assert.equal(formatDateTime(null), '–');
assert.equal(formatDateTime('ungültig'), '–');

// Szenario: Semantische Zeilen der Berichtszeiten
// Gegeben: Ein Bericht hat vier Zeitpunkte und eine berechnete Dauer.
// Wenn: Die Detailansicht rendert die Zeitangaben.
// Dann: Alarmierung, Ausrücken, Eintreffen, Ende und Dauer haben eigene Zeilen.
const reportTimesSource = declaration('reportTimes');
assert(reportTimesSource, 'reportTimes fehlt');
const reportTimes = new Function(
  'formatDateTime', 'durationText',
  `${reportTimesSource}; return reportTimes;`
)(value => value || '–', () => '1 Std. 0 Min.');
const times = reportTimes({alarmed_at: 'a', departed_at: 'b', arrived_at: 'c', ended_at: 'd'});
assert.deepEqual([...times.matchAll(/<dt>([^<]+)<\/dt>/g)].map(match => match[1]), ['Alarmiert', 'Ausgerückt', 'Eingetroffen', 'Beendet', 'Dauer']);

const restoreFocusSource = declaration('restoreDialogFocus');
assert(restoreFocusSource, 'restoreDialogFocus fehlt');
assert.match(css, /\.form-section\s*>\s*summary:focus-visible\s*\{[\s\S]*?outline-offset:\s*-3px/);
// Szenario: Fokus nach verzögertem Dialogschluss
// Gegeben: Der Dialog wurde geschlossen oder erneut geöffnet; Auslöser und Fehlermeldung können Fokus beanspruchen.
// Wenn: Das verzögerte close-Ereignis tritt ein.
// Dann: Der Fokus kehrt nur zu einem vorhandenen Auslöser zurück, wenn ihn kein neuer Dialog oder Fehler behalten muss.
for (const [open, alertFocused, isConnected, expected] of [
  [false, false, true, 1],
  [false, true, true, 0],
  [true, false, true, 0],
  [false, false, false, 0]
]) {
  let closeHandler, focusCount = 0;
  const restoreDialogFocus = new Function('dialog', 'document', `${restoreFocusSource}; return restoreDialogFocus;`)({
    open,
    addEventListener: (event, handler, options) => {
      assert.equal(event, 'close');
      assert.deepEqual(options, {once: true});
      closeHandler = handler;
    }
  }, {activeElement: {matches: selector => {assert.equal(selector, '[role=alert]'); return alertFocused;}}});
  restoreDialogFocus({isConnected, focus: () => focusCount++});
  closeHandler();
  assert.equal(focusCount, expected);
}

// Szenario: Bearbeitungsdialog und sichtbarer Prüfworkflow
// Gegeben: Ein Bericht kann in Bearbeitung, in Einheitsprüfung oder in Wehrführungsprüfung sein.
// Wenn: Die Oberfläche rendert Aktionen, Dialoge und Statusinformationen.
// Dann: Speichern wartet auf Besatzungsdaten; Rollenstatus, Rückgabekommentar und Konsolidierungsvoraussetzungen sind sichtbar.
const editReportSource = declaration('editReport');
assert(editReportSource, 'editReport fehlt');
assert.match(editReportSource, /<button type="submit" disabled>Speichern<\/button>/);
assert(editReportSource.indexOf("bindForm('#edit'") < editReportSource.indexOf("await loadReportCrew(form, '#editCrew'"));
assert.match(html, /data-action="editReport" data-id="\$\{report\.id\}"/);
assert.match(html, /data-action="editUser" data-id="\$\{u\.id\}"/);
assert.match(html, /author_draft: 'Entwurf der Führungskraft'/);
assert.match(html, /unit_review: 'Prüfung durch Einheitsführung'/);
assert.match(html, /wehr_review: 'Prüfung durch Wehrführung'/);
assert.match(html, /submit-to-unit/);
assert.match(html, /return-to-author/);
assert.match(html, /submit-to-command/);
assert.match(html, /return-to-unit/);
assert.match(html, /name="comment" maxlength="2000" required/);
assert.match(html, /Prüfverlauf \(\$\{report\.history\.length\}\)/);
assert.match(html, /roleLabels = \{fuehrungskraft: 'Führungskraft', einheitsleitung: 'Einheitsführung', wehrleitung: 'Wehrführung'\}/);
assert.match(html, /Abgeschickt\$\{submitted \? ` am/);
assert.match(html, /Der Einsatzbericht ist für Sie jetzt nur noch lesbar/);
assert.match(html, /jede alarmierte Einheit einen Bericht an die Wehrführung gesendet hat/);
assert.match(html, /Noch nicht bereit:/);
assert.match(html, /if \(me\.role === 'wehrleitung' && mayConsolidate\)\s*bindForm\('#consolidate'/);
// Szenario: Konsolidierte Fahrzeuge und Besatzung
// Gegeben: Mehrere Einheiten melden Fahrzeuge, Fahrzeugbesatzung und Personal ohne Fahrzeug am Einsatzort.
// Wenn: Die konsolidierte Ressourcenübersicht wird gerendert.
// Dann: Einheiten und Fahrzeuge erscheinen sortiert, escaped und mit getrennten Besatzungskategorien.
const resourceOverviewSource = html.match(/function crewSummary[\s\S]*?(?=\nfunction selectedCrew)/)?.[0];
assert(resourceOverviewSource, 'Konsolidierte Fahrzeug- und Besatzungsübersicht fehlt');
const consolidatedResources = new Function(
  'esc',
  'crewOnScene',
  `${apiTypesSource}; ${resourceOverviewSource}; return consolidatedResources;`
)(value => String(value ?? '').replaceAll('<', '&lt;'), 'Vor Ort (ohne Fahrzeug)');
const resourceOverview = consolidatedResources([
  {unitId: 2, vehicles: [{name: 'LF 20'}, {name: 'ELW <1>'}]},
  {unitId: 1, vehicles: ['MTF']}
], [
  {unit_id: 2, crew: [
    {name: 'Mia', vehicle: 'LF 20', target: 'vehicle', role: 'maschinist'},
    {name: 'Vera', vehicle: 'Vor Ort', target: 'vehicle', role: 'besatzung'},
    {name: 'Oskar', vehicle: '', target: 'on_scene', role: 'besatzung'},
    {name: 'Noah', vehicle: '', target: 'without_vehicle', role: 'besatzung'}
  ]},
  {unit_id: 1, crew: []}
], [
  {id: 2, name: 'Löschzug Süd'},
  {id: 1, name: 'Löschgruppe Nord'}
]);
assert(resourceOverview.indexOf('Löschgruppe Nord') < resourceOverview.indexOf('Löschzug Süd'));
assert(resourceOverview.indexOf('ELW &lt;1>') < resourceOverview.indexOf('LF 20'));
assert.match(resourceOverview, /MTF: Keine Besatzung/);
assert.match(resourceOverview, /LF 20: Mia \(Maschinist\)/);
assert.match(resourceOverview, /Ohne Fahrzeug: Noah \(Besatzung\)/);
assert.match(resourceOverview, /Vor Ort: Vera \(Besatzung\)/);
assert.match(resourceOverview, /Vor Ort \(ohne Fahrzeug\): Oskar \(Besatzung\)/);
// Szenario: Stabile Reihenfolge bei gleichen Namen
// Gegeben: Einheiten oder Fahrzeuge sind hinsichtlich ihrer angezeigten Namen gleich.
// Wenn: Die Übersichten werden für unterschiedliche Eingabereihenfolgen berechnet.
// Dann: Einheits-ID und stabiler Namensvergleich liefern dieselbe Reihenfolge.
const tiedUnits = [{id: 2, name: 'Gleicher Name'}, {id: 1, name: 'Gleicher Name'}];
const tiedAssignments = [{unitId: 2, vehicles: ['Zweites Fahrzeug']}, {unitId: 1, vehicles: ['Erstes Fahrzeug']}];
const tiedOverview = consolidatedResources(tiedAssignments, [], tiedUnits);
assert(tiedOverview.indexOf('Erstes Fahrzeug') < tiedOverview.indexOf('Zweites Fahrzeug'));
assert.equal(tiedOverview, consolidatedResources([...tiedAssignments].reverse(), [], tiedUnits));
const crewSummary = new Function('esc', 'crewOnScene', `${apiTypesSource}; ${resourceOverviewSource}; return crewSummary;`)(
  value => value,
  'Vor Ort (ohne Fahrzeug)'
);
assert.equal(crewSummary([], ['Ä', 'A\u0308']), crewSummary([], ['A\u0308', 'Ä']));
assert.throws(() => crewSummary('[]'), /Liste erwartet/);
assert.match(html, /<h3>Fahrzeuge und Besatzung<\/h3>\$\{consolidatedResources\(assignments, reports, units\)\}/);
// Szenario: Abgabehinweis für die Führungskraft
// Gegeben: Ein eigener Bericht ist noch Entwurf oder bereits abgegeben.
// Wenn: Der Autorhinweis wird gerendert.
// Dann: Nur beim abgegebenen Bericht erscheinen Zeitpunkt und Nur-Lese-Hinweis.
const authorNoticeSource = declaration('authorReportNotice');
assert(authorNoticeSource, 'authorReportNotice fehlt');
const authorReportNotice = new Function(
  'me', 'formatDateTime', 'esc',
  `${authorNoticeSource}; return authorReportNotice;`
)(
  {role: 'fuehrungskraft'},
  value => value,
  value => String(value ?? '')
);
assert.match(authorReportNotice({
  status: 'unit_review',
  history: [{from_status: 'author_draft', to_status: 'unit_review', created_at: '2026-08-23T18:00:00Z'}]
}), /Abgeschickt am 2026-08-23T18:00:00Z.*nur noch lesbar/);
assert.equal(authorReportNotice({status: 'author_draft', history: []}), '');
// Szenario: Rollen- und statusabhängige Berichtsaktionen
// Gegeben: Ein Bericht liegt in Einheits- oder Wehrführungsprüfung vor.
// Wenn: Die Oberfläche rendert die Aktionen für frühere Prüfstufen und Wehrführung.
// Dann: Frühere Prüfstufen behalten PDF, aber kein Bearbeiten; die Wehrführung kann nur in ihrer Prüfstufe einschränken.
const reportActionsSource = declaration('reportActions');
assert(reportActionsSource, 'reportActions fehlt');
for (const me of [
  {id: 1, role: 'fuehrungskraft', unitIds: [1]},
  {id: 2, role: 'einheitsleitung', unitIds: [1]}
]) {
  const reportActions = new Function('me', `${reportActionsSource}; return reportActions;`)(me);
  const actions = reportActions({id: 1, unit_id: 1, author_id: 1, status: 'wehr_review', editable: false, history: []}, 1);
  assert.match(actions, /api\/reports\/1\/pdf/);
  assert.doesNotMatch(actions, /Bearbeiten/);
}
const commandReportActions = new Function('me', `${reportActionsSource}; return reportActions;`)({
  id: 3, role: 'wehrleitung', unitIds: []
});
assert.match(commandReportActions(
  {id: 1, unit_id: 1, author_id: 3, status: 'wehr_review', is_restricted: false, editable: false, history: []},
  1
), /Einschränken/);
assert.doesNotMatch(commandReportActions(
  {id: 1, unit_id: 1, author_id: 3, status: 'unit_review', is_restricted: false, editable: false, history: []},
  1
), /Einschränken|Einschränkung aufheben/);
// Szenario: Einsatzaktionen und Übungsverlauf
// Gegeben: Ein Einsatz kann abgeschlossen, ausblendbar oder als Übung markiert sein.
// Wenn: Die Detailaktionen und der Übungsverlauf werden gerendert.
// Dann: Gesamt-PDF und Ausblenden sind passend bedingt; eine Übungskennzeichnung zeigt den gespeicherten Verlauf.
assert.match(html, /data-action="download" data-href="api\/incidents\/\$\{id\}\/pdf">Einsatzakte als PDF/);
assert.match(html, /item\.consolidated_at \? `<p><button type="button" data-action="download" data-href="api\/incidents\/\$\{id\}\/consolidation\/pdf">Gesamtbericht als PDF/);
assert.match(html, /item\.canDelete \? ` <button type="button" class="secondary" data-action="deleteIncident"/);
assert.match(html, /data-action="toggleExercise"/);
const exerciseHistorySource = declaration('exerciseHistory');
assert(exerciseHistorySource, 'exerciseHistory fehlt');
const exerciseHistory = new Function(
  'formatDateTime', 'esc', 'roleLabels',
  `${exerciseHistorySource}; return exerciseHistory;`
)(value => value, value => String(value ?? ''), {wehrleitung: 'Wehrführung'});
assert.equal(exerciseHistory([]), '');
assert.match(exerciseHistory([{created_at: '2026-08-23T18:00:00Z', actor_name: 'Test', actor_role: 'wehrleitung', new_value: true}]), /Verlauf der Übungskennzeichnung \(1\).*Als Übung markiert/);
// Szenario: Revisionierte Änderung der Übungskennzeichnung
// Gegeben: Ein offener Einsatz ist keine Übung und hat eine geladene Revision.
// Wenn: Eine berechtigte Rolle ändert die Kennzeichnung.
// Dann: Der Aufruf sendet die Revision, lädt den Verlauf und aktualisiert Kennzeichnung und Revision ohne Neuaufbau.
const toggleExerciseSource = declaration('toggleExercise');
assert(toggleExerciseSource, 'toggleExercise fehlt');
const exerciseCalls = [], exerciseItem = {id: 7, revision: 4, is_exercise: false};
const exerciseNodes = new Map(['[data-exercise-badge]', '[data-action=toggleExercise]', '[data-exercise-history]'].map(key => [key, {}]));
const exerciseApp = {querySelector: key => exerciseNodes.get(key), querySelectorAll: () => []};
const toggleExercise = new Function('incidents', 'api', 'app', 'announcer', 'exerciseHistory', 'apiArray',
  `const viewContext=()=>()=>true; const exerciseBadge=item=>item.is_exercise?'Übung':'';${toggleExerciseSource}; return toggleExercise;`
)([exerciseItem], async (...args) => {exerciseCalls.push(args); return [];}, exerciseApp, {textContent: ''}, exerciseHistory, apiArray);
await toggleExercise(7);
assert.deepEqual(exerciseCalls, [
  ['/api/incidents/7/exercise', {method: 'PUT', body: '{"isExercise":true,"revision":4}'}],
  ['/api/incidents/7/exercise-history']
]);
assert.deepEqual(exerciseItem, {id: 7, revision: 5, is_exercise: true});
assert.equal(exerciseNodes.get('[data-exercise-badge]').innerHTML, 'Übung');
assert.doesNotMatch(toggleExerciseSource, /await load|await incident|app\.innerHTML/);
// Szenario: Manuellen Einsatz ausblenden
// Gegeben: Ein sichtbarer Einsatz darf ausgeblendet werden und hat eine geladene Revision.
// Wenn: Der Benutzer bestätigt das dauerhafte Ausblenden.
// Dann: Die Anwendung sendet die Revision und wechselt nach dem Neuladen zur Übersicht.
const deleteIncidentSource = declaration('deleteIncident');
assert(deleteIncidentSource, 'deleteIncident fehlt');
const deletionCalls = [];
let deletionPrompt = '';
const deleteIncident = new Function(
  'incidents', 'confirm', 'api', 'load', 'navigate', 'announcer',
  `${deleteIncidentSource}; return deleteIncident;`
)(
  [{id: 7, revision: 3, canDelete: true}],
  prompt => (deletionPrompt = prompt, true),
  async (...args) => deletionCalls.push(args),
  async () => deletionCalls.push(['load']),
  async (...args) => deletionCalls.push(['navigate', ...args]),
  {textContent: ''}
);
await deleteIncident(7);
assert.match(deletionPrompt, /dauerhaft ausblenden/);
assert.match(deletionPrompt, /nicht wiederhergestellt/);
assert.deepEqual(deletionCalls, [
  ['/api/incidents/7', {method: 'DELETE', body: '{"revision":3}'}],
  ['load'],
  ['navigate', 'home']
]);
// Szenario: PDF-Download und aufgeräumte Browserressourcen
// Gegeben: Der Export liefert API-Fehler, ein gültiges PDF oder einen blockierten Download.
// Wenn: Der Browser versucht, die Datei herunterzuladen.
// Dann: Fehler bleiben sichtbar; Dateiname und Link stimmen, und temporäre Ressourcen werden auch beim blockierten Download entfernt.
const downloadFileSource = declaration('downloadFile');
assert(downloadFileSource, 'downloadFile fehlt');
let response = {ok: false, status: 422, headers: {get: () => 'application/json'}, text: async () => '{"error":"PDF-Zeichen nicht darstellbar"}'};
let clicked = false, removed = false, revoked = false;
const link = {click: () => {clicked = true}, remove: () => {removed = true}};
const downloadFile = new Function('fetch', 'URL', 'document', `${downloadFileSource}; return downloadFile;`)(
  async () => response,
  {createObjectURL: () => 'blob:test', revokeObjectURL: () => {revoked = true}},
  {createElement: () => link, body: {append: item => assert.equal(item, link)}}
);
await assert.rejects(downloadFile('api/test.pdf'), /PDF-Zeichen nicht darstellbar/);
response = {ok: false, status: 500, headers: {get: () => 'application/json'}, text: async () => 'kein JSON'};
await assert.rejects(downloadFile('api/test.pdf'), /Ungültige Serverantwort \(HTTP 500\)/);
response = {ok: true, headers: {get: name => name === 'content-type' ? 'application/pdf' : 'attachment; filename="test.pdf"'}, blob: async () => ({})};
await downloadFile('api/test.pdf');
assert.equal(link.download, 'test.pdf');
assert(clicked && removed && revoked);
clicked = removed = revoked = false;
link.click = () => {throw Error('Download blockiert')};
await assert.rejects(downloadFile('api/test.pdf'), /Download blockiert/);
assert(removed && revoked);
// Szenario: Hinweis für nicht erneut berichtbare Einsätze
// Gegeben: Wehrführung und Führungskräfte können mehrere Einheiten sehen, Einheitsführungen nur ihre eigene.
// Wenn: Der Hinweis für bereits vorhandene Berichte wird gerendert.
// Dann: Rollen mit mehreren verfügbaren Einheiten sehen den Hinweis; die Einheitsführung nicht.
const existingReportsNoticeSource = declaration('existingReportsNotice');
assert(existingReportsNoticeSource, 'existingReportsNotice fehlt');
for (const [me, visible] of [
  [{role: 'wehrleitung', unitIds: []}, true],
  [{role: 'fuehrungskraft', unitIds: [1, 2]}, true],
  [{role: 'einheitsleitung', unitIds: [1]}, false]
]) {
  const existingReportsNotice = new Function('me', `${existingReportsNoticeSource}; return existingReportsNotice;`)(me);
  assert.equal(existingReportsNotice().includes('Für alle verfügbaren Einheiten'), visible);
}
// Szenario: Hinweise auf nicht zugängliche Berichte
// Gegeben: Ein Einsatz enthält Berichte aus eigener und fremder Einheit sowie eine Einschränkung.
// Wenn: Die Führungskraft sieht die Berichtshinweise.
// Dann: Nur der zulässige Verfasser der eigenen Einheit oder der Einschränkungshinweis erscheint; bereits sichtbare Berichte werden nicht doppelt angekündigt.
const inaccessibleReportNoticesSource = declaration('inaccessibleReportNotices');
assert(inaccessibleReportNoticesSource, 'inaccessibleReportNotices fehlt');
const inaccessibleReportNotices = new Function(
  'me', 'units', 'esc',
  `${inaccessibleReportNoticesSource}; return inaccessibleReportNotices;`
)(
  {role: 'fuehrungskraft', unitIds: [1]},
  [{id: 1, name: 'Löschzug Mitte'}, {id: 2, name: 'Löschgruppe Nord'}],
  value => String(value ?? '').replaceAll('<', '&lt;')
);
const inaccessibleNotice = inaccessibleReportNotices([
  {unitId: 1, reportAuthorName: 'Franziska <Roth>'},
  {unitId: 2, reportAuthorName: 'Nils Weber'}
], []);
assert.match(inaccessibleNotice, /Löschzug Mitte.*Franziska &lt;Roth>.*Berichtsinhalte/s);
assert.doesNotMatch(inaccessibleNotice, /Nils Weber|Löschgruppe Nord/);
assert.equal(inaccessibleReportNotices(
  [{unitId: 1, reportAuthorName: 'Wehrführung'}],
  [{unit_id: 1}]
), '');
assert.match(inaccessibleReportNotices(
  [{unitId: 1, reportRestricted: true}],
  []
), /eingeschränkt.*nur für die Wehrführung/s);
assert.doesNotMatch(html, /\/release/);
// Szenario: Einheitsauswahl je Benutzerrolle
// Gegeben: Die Verwaltung hat zwei Einheiten und Rollen mit einfacher oder mehrfacher Zuordnung.
// Wenn: Das Formular rendert die Einheitsauswahl je Rolle.
// Dann: Einheitsführungen erhalten erforderliche Radiobuttons; Führungskräfte erhalten Mehrfachauswahl mit vorhandener Markierung.
const membershipFieldsSource = declaration('membershipFields');
assert(membershipFieldsSource, 'Einheitsauswahl für Benutzer fehlt');
const membershipFields = new Function('units', 'esc', `${membershipFieldsSource}; return membershipFields;`)(
  [{id: 1, name: 'Löschzug'}, {id: 2, name: 'Löschgruppe'}],
  value => String(value)
);
assert.match(membershipFields('fuehrungskraft', [2]), /class="unit-picker".*<details><summary>Einheiten auswählen<\/summary>.*type="checkbox".*value="2" checked/s);
assert.doesNotMatch(membershipFields('einheitsleitung'), /unit-picker|<details>/);
assert.match(membershipFields('einheitsleitung'), /<legend>Einheit<\/legend>.*type="radio".*required/s);
// Szenario: Einheits-IDs in der Benutzerbearbeitung
// Gegeben: Ein Konto hat native Einheits-IDs und das Formular liefert gültige ID-Strings.
// Wenn: Die Verwaltung öffnet und speichert das Konto und öffnet es danach mit absichtlich falsch serialisierten Daten.
// Dann: Gültige Zuordnungen bleiben markiert und nativ; falsch serialisierte Daten werden abgelehnt, ohne den Dialog zu ersetzen.
{
const editUserSource = declaration('editUser');
assert(editUserSource, 'Benutzerbearbeitung fehlt');
let saveUser;
const requests = [];
const currentUsers = [{id: 7, name: 'Test', email: 'test@example.test', role: 'fuehrungskraft', unit_ids: [2]}];
const dialog = {innerHTML: '', showModal() {}, close() {}, querySelector: () => ({value: 'fuehrungskraft'})};
const context = {
  currentUsers, me: {id: 1}, dialog, apiArray, membershipFields,
  esc: value => String(value ?? ''), roleLabels: {}, restoreDialogFocus() {}, bindUnitPickers() {}, admin() {},
  document: {querySelector: () => ({focus() {}}), querySelectorAll: () => [{value: '2'}]},
  bindForm: (_selector, handler) => {saveUser = handler;},
  api: async (path, options) => {requests.push({path, method: options.method, data: JSON.parse(options.body)});}
};
const editUser = new Function(...Object.keys(context), `${editUserSource}; return editUser;`)(...Object.values(context));
editUser(7, {});
assert.match(dialog.innerHTML, /value="2" checked/);
await saveUser({name: 'Test', email: 'test@example.test', role: 'fuehrungskraft'});
assert.deepEqual(requests, [{path: '/api/users/7', method: 'PUT',
  data: {name: 'Test', email: 'test@example.test', role: 'fuehrungskraft', unitIds: ['2']}}]);
const markup = dialog.innerHTML;
currentUsers[0].unit_ids = '[2]';
assert.throws(() => editUser(7, {}), /Liste erwartet/);
assert.equal(dialog.innerHTML, markup);
}
// Szenario: Konten, Rollen und Einheitsauswahl in der Oberfläche
// Gegeben: Rollen und Einheitsauswahl werden in mehreren Ansichten verwendet.
// Wenn: Die Benutzerlisten, Rollenbeschriftungen und Auswahlzustände werden geprüft.
// Dann: Beschriftungen bleiben konsistent und eine leere Pflichtauswahl zeigt den passenden Hinweis.
assert.match(html, /<ul class="user-list">\$\{users\.map/);
assert.match(html, /\$\{esc\(roleLabels\[u\.role\] \|\| u\.role\)\}/);
assert.match(html, />\$\{roleLabels\[r\]\}<\/option>/);
assert.match(html, /\$\{esc\(roleLabels\[me\.role\] \|\| me\.role\)\}/);
assert.match(html, /\$\{esc\(roleLabels\[user\.role\] \|\| user\.role\)\}/);
assert.match(css, /\.form-section > summary,\s*\.crew-available summary\s*\{[\s\S]*?min-height:\s*var\(--control-height\)/);
const unitPickerLabelSource = declaration('unitPickerLabel');
assert(unitPickerLabelSource, 'Beschriftung der Einheitsauswahl fehlt');
const unitPickerLabel = new Function(`${unitPickerLabelSource}; return unitPickerLabel;`)();
assert.equal(unitPickerLabel(0), 'Einheiten auswählen');
assert.equal(unitPickerLabel(1), '1 Einheit ausgewählt');
assert.equal(unitPickerLabel(2), '2 Einheiten ausgewählt');
assert.match(html, /setCustomValidity\(count \? '' : 'Wählen Sie mindestens eine Einheit aus\.'\)/);
assert.match(html, /addEventListener\('invalid', \(\) => \(details\.open = true\), true\)/);
// Szenario: Ressourcen- und Statistikzugang
// Gegeben: Ressourcen- und Statistikansichten sind über Hauptnavigation und Filter erreichbar.
// Wenn: Navigation und Darstellung werden im Quelltext geprüft.
// Dann: Nur zulässige Rollen sehen die Statistik; Zeitraum, Einheitenfilter und zugängliche Tabellen sind vorhanden.
assert.match(html, /Alles synchronisieren/);
assert.match(html, /Fahrzeuge synchronisieren/);
assert.match(html, /\/resources/);
assert.match(html, /Qualifikationen:/);
assert.match(html, /\['einheitsleitung', 'wehrleitung'\]\.includes\(me\.role\) \? '<button type="button" data-action="statistics">Statistik<\/button>'/);
assert.match(html, /<select name="unit"><option value="">Alle Einheiten<\/option>/);
assert.match(html, /if \(unit\) query\.set\('unit', unit\)/);
assert.match(html, /<input name="from" type="date"/);
assert.match(html, /<input name="to" type="date"/);
assert.match(html, /<th scope="col">/);
assert.match(html, /class="table-scroll" tabindex="0" role="region" aria-label=/);
assert.match(html, /<caption class="sr-only">/);
assert.match(css, /\.table-scroll:focus-visible/);

// Szenario: Darstellung von Statistikdaten
// Gegeben: Die API liefert Werte für verschiedene Einsatzarten, Einheiten, Ressourcen und Zeiträume.
// Wenn: Die Ansicht rendert Daten, lokalisierte Zeitkategorien und einen leeren Zeitraum.
// Dann: Die Kategorien und Summen erscheinen, ein leerer Zeitraum erhält einen Hinweis.
const statisticsSource = html.match(/function statisticsDateValue[\s\S]*?(?=\nfunction membershipFields)/)?.[0];
assert(statisticsSource, 'Statistikansicht fehlt');
const {statisticsMarkup, statisticsWeekday, statisticsMonth} = new Function('esc', `${statisticsSource}; return {statisticsMarkup,statisticsWeekday,statisticsMonth};`)(value => String(value ?? ''));
assert.equal(statisticsWeekday(1), new Date(2024, 0, 1, 12).toLocaleDateString(undefined, {weekday: 'long'}));
assert.equal(statisticsMonth('2026-09'), new Date(2026, 8, 1, 12).toLocaleDateString(undefined, {month: 'long', year: 'numeric'}));
const statisticsHtml = statisticsMarkup({
  scope: 'organization',
  range: {timezone: 'Europe/Berlin'},
  totals: {incidents: 4, regularIncidents: 3, exercises: 1, reports: 2, crewAssignments: 2, averageCrew: 1},
  units: [{name: 'Löschzug', incidents: 4, reports: 2, averageCrew: 1}],
  alarmedVehicles: [{name: 'LF 20', unitName: 'Löschzug', own: true, count: 2}],
  additionalVehicles: [{name: 'ELW 1', unitName: 'Löschzug', count: 1}],
  members: [{name: 'Historisches Mitglied', count: 1}],
  years: [{key: '2026', count: 4}],
  months: [{key: '2026-09', count: 4}],
  weekdays: [{key: '1', count: 2}, {key: '5', count: 2}],
  workPeriods: {workday: 2, weekend: 2},
  dayPeriods: {day: 2, night: 2},
  periods: {dayStart: '07:00', nightStart: '17:00', weekendStartDay: 5, weekendStart: '17:00', weekendEndDay: 1, weekendEnd: '07:00'}
});
for (const expected of ['Reguläre Einsätze', 'Übungen', 'Einheiten im Vergleich', 'Löschzug', 'Alarmierte Fahrzeuge', 'Zusätzliche tatsächlich eingesetzte Fahrzeuge', 'Einsatzbeteiligung der Mitglieder', 'LF 20', 'ELW 1', 'Historisches Mitglied', 'Werktag', 'Wochenende', 'Tag', 'Nacht']) {
  assert.match(statisticsHtml, new RegExp(expected));
}
assert.match(statisticsHtml, /2 Besatzungszuordnungen in 2 vorhandenen Berichten/);
assert.match(statisticsMarkup({totals: {incidents: 0}}), /Für den gewählten Zeitraum liegen keine Einsätze/);

// Szenario: Besatzungs- und Ressourcenanfragen
// Gegeben: Ressourcen können verzögert oder fehlerhaft ankommen, während der Benutzer die Einheit wechselt.
// Wenn: Die Ladezustände und das Markup der Ressourcenansicht werden geprüft.
// Dann: Veraltete Daten werden verworfen, Wiederholen und Fokus bleiben bedienbar und drei Ressourcenbereiche sind einklappbar.
const loadCrewSource = declaration('loadReportCrew');
assert(loadCrewSource, 'loadReportCrew fehlt');
assert.doesNotMatch(loadCrewSource, /unitSelect\.disabled\s*=\s*true/);
assert.match(loadCrewSource, /form\.closest\('dialog'\) && !dialog\.open/);
assert.match(loadCrewSource, /root\.dataset\.crewRequest !== request/);
assert.match(loadCrewSource, /unitSelect\?\.value \|\| unitId/);
assert.match(loadCrewSource, /Erneut laden/);
assert.match(loadCrewSource, /if \(restoreFocus\) retry\.focus\(\)/);
const renderResourcesSource = declaration('renderResources');
assert(renderResourcesSource, 'Ressourcenansicht fehlt');
const resourcesSource = declaration('resources');
assert(resourcesSource, 'Ressourcenbereich fehlt');
assert.match(renderResourcesSource, /root\.dataset\.request = request/);
assert.match(renderResourcesSource, /if \(!root\.isConnected \|\| root\.dataset\.request !== request\) return/);
assert.match(renderResourcesSource, /catch \(error\) \{\s*if \(!root\.isConnected \|\| root\.dataset\.request !== request\) return;\s*throw error;\s*\}/);
assert.match(resourcesSource, /<fieldset class="resource-filter"><legend>Ansicht<\/legend><label><input id="showInactiveMembers"/);
assert.doesNotMatch(renderResourcesSource, /showInactiveMembers|Inaktive Mitglieder anzeigen/);
assert.equal((renderResourcesSource.match(/<details class="card resource-section" open>/g) ?? []).length, 3);
assert.match(renderResourcesSource, /<summary>Mitglieder \(<span id="memberCount"><\/span>\)<\/summary>/);
assert.match(renderResourcesSource, /<summary>Eigene Fahrzeuge \(\$\{own\.length\}\)<\/summary>/);
assert.match(renderResourcesSource, /<summary>Fahrzeuge anderer Einheiten \(\$\{external\.size\}\)<\/summary>/);
assert.match(renderResourcesSource, /filterResourceMembers\(root, showInactive\)/);
assert.match(css, /\.resource-filter\s*\{[\s\S]*?border-inline-start:\s*4px solid/);
assert.match(css, /\.resource-section > summary\s*\{[\s\S]*?min-height:\s*var\(--control-height\)/);
assert.match(css, /\.resource-section > summary:focus-visible\s*\{[\s\S]*?outline-offset:\s*-3px/);

// Szenario: Verwaltungs- und Systemübersicht
// Gegeben: Der Benutzer hat Zugriff auf Verwaltung oder System.
// Wenn: Die Ansicht rendert Einheiten, letzte Anmeldung und Build-Informationen.
// Dann: Anmeldungen außerhalb der Aufbewahrung werden nicht als „noch nie“ dargestellt; Einheiten und Build-ID sind sichtbar.
const adminSource = html.match(/async function admin\(\)[\s\S]*?(?=\nfunction editUser)/)?.[0];
assert(adminSource, 'Verwaltungsbereich fehlt');
assert.match(adminSource, /Letzte gespeicherte Anmeldung:/);
assert.match(adminSource, /keine im Aufbewahrungszeitraum/);
assert.doesNotMatch(adminSource, /noch keine/);
assert.match(adminSource, /<h2>Einheiten \(\$\{units\.length\}\)<\/h2>/);
assert.match(adminSource, /units\.map\(unit => `<p><b>\$\{esc\(unit\.name\)\}<\/b><\/p>`\)/);
const systemOverviewSource = html.match(/async function systemOverview[\s\S]*?(?=\nfunction divera)/)?.[0];
assert(systemOverviewSource, 'Systemübersicht fehlt');
assert.match(systemOverviewSource, /<b>Build-ID:<\/b> \$\{esc\(data\.application\.buildId\)\}/);

// Szenario: Gespeicherter Mitgliederfilter
// Gegeben: Eine Wehrführung nutzt den Mitgliederfilter mit verfügbarem oder blockiertem Browser-Speicher.
// Wenn: Die Einstellung wird gelesen und umgeschaltet.
// Dann: Standardmäßig sind inaktive Mitglieder ausgeblendet; die Auswahl wird je Benutzer und Rolle gespeichert oder funktioniert für den aktuellen Aufruf ohne Speicher.
const inactivePreferenceSource = declaration('inactiveMembersPreference');
assert(inactivePreferenceSource, 'Speicherung des Mitgliederfilters fehlt');
const storedInactivePreference = new Map();
const inactiveMembersPreference = new Function('localStorage', 'me', `${inactivePreferenceSource}; return inactiveMembersPreference;`)(
  {getItem: key => storedInactivePreference.get(key), setItem: (key, value) => storedInactivePreference.set(key, value)},
  {id: 42, role: 'wehrleitung'}
);
assert.equal(inactiveMembersPreference(), false);
assert.equal(inactiveMembersPreference(true), true);
assert.equal(storedInactivePreference.get('inactiveMembers:42:wehrleitung'), '1');
assert.equal(inactiveMembersPreference(), true);
assert.equal(inactiveMembersPreference(false), false);
assert.equal(storedInactivePreference.get('inactiveMembers:42:wehrleitung'), '0');
const blockedInactivePreference = new Function('localStorage', 'me', `${inactivePreferenceSource}; return inactiveMembersPreference;`)(
  {getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }},
  {id: 42, role: 'wehrleitung'}
);
assert.equal(blockedInactivePreference(), false);
assert.equal(blockedInactivePreference(true), true);

// Szenario: Mitgliederliste nach Aktivität filtern
// Gegeben: Die Ressourcenliste enthält ein aktives und ein inaktives Mitglied.
// Wenn: Der Filter für inaktive Mitglieder wird aus- und eingeschaltet.
// Dann: Sichtbarkeit und Anzahl ändern sich passend.
const resourceFilterSource = declaration('filterResourceMembers');
assert(resourceFilterSource, 'Mitgliederfilter fehlt');
const memberRows = [
  {dataset: {memberActive: '1'}, hidden: false},
  {dataset: {memberActive: '0'}, hidden: false}
];
const memberCount = {textContent: ''};
const filterResourceMembers = new Function('inactiveMembersPreference', `${resourceFilterSource}; return filterResourceMembers;`)(inactiveMembersPreference);
const resourceRoot = {
  querySelectorAll: () => memberRows,
  querySelector: () => memberCount
};
filterResourceMembers(resourceRoot, false);
assert.deepEqual(memberRows.map(member => member.hidden), [false, true]);
assert.equal(memberCount.textContent, 1);
filterResourceMembers(resourceRoot, true);
assert.deepEqual(memberRows.map(member => member.hidden), [false, false]);
assert.equal(memberCount.textContent, 2);

// Szenario: Besatzungsansicht und Fokus
// Gegeben: Die Besatzung verwendet anklickbare Ziele sowie die Kategorie „Vor Ort“ ohne Fahrzeug.
// Wenn: Der Renderer verteilt und beschriftet die Ziele und verwaltet den Fokus.
// Dann: Beschriftungen werden escaped; bei notwendiger Fokuswiederherstellung ist die Überschrift das Ziel.
const renderCrewSource = html.match(/async function renderCrew[\s\S]*?(?=\nfunction bindCrewBoard)/)?.[0];
assert(renderCrewSource, 'renderCrew fehlt');
assert.match(renderCrewSource, /if \(!root\.isConnected \|\|/);
assert.match(renderCrewSource, /if \(restoreFocus\) root\.querySelector\('h3'\)\.focus\(\)/);
assert.equal((renderCrewSource.match(/esc\(zone\.label\)/g) ?? []).length, 3);
assert.match(html, /crewOnScene = 'Vor Ort \(ohne Fahrzeug\)'/);

// Szenario: Historische und aktuelle Besatzungsnamen
// Gegeben: Vorhandene Besatzung hat einen Namenssnapshot; andere Personen stammen aus den aktuellen Ressourcen.
// Wenn: Die Besatzung wird gerendert, umbenannt und mit einem Zusatzfahrzeug erneut gerendert.
// Dann: Historische Namen bleiben erhalten, neue Personen zeigen aktuelle Namen und Zielbeschriftungen werden escaped.
const crewRoot = {isConnected: true, dataset: {}, contains: () => false};
const crewResources = {members: [
  {id: 1, name: 'Anna Neu', active: 1}, {id: 2, name: 'Bernd Aktuell', active: 1}
], vehicles: []};
const historicalCrew = [{memberId: 1, name: 'Anna Historisch', vehicle: '', role: 'besatzung'}];
const crewRenderer = new Function('document', 'api', 'esc', 'bindCrewBoard', 'dragEnabled', 'crewOnScene',
  `${apiTypesSource};${renderCrewSource};return renderCrew;`)({querySelector: () => crewRoot}, async () => crewResources, value => String(value ?? ''), () => {}, false, 'Vor Ort (ohne Fahrzeug)');
await crewRenderer('#crew', 1, [], historicalCrew);
assert.match(crewRoot.innerHTML, /data-name="Anna Historisch"/);
assert.match(crewRoot.innerHTML, /data-name="Bernd Aktuell"/);
assert.match(crewRoot.innerHTML, /data-target="on-scene" data-vehicle="" data-target-type="on_scene"/);
assert(!crewRoot.innerHTML.includes('Anna Neu'));
const unsafeCrewRoot = {isConnected: true, dataset: {}, contains: () => false};
const escapeHtml = value =>
  String(value ?? '').replace(/[&<>"']/g, character => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[character]));
const unsafeCrewRenderer = new Function('document', 'api', 'esc', 'bindCrewBoard', 'dragEnabled', 'crewOnScene',
  `${apiTypesSource};${renderCrewSource};return renderCrew;`)(
  {querySelector: () => unsafeCrewRoot}, async () => crewResources, escapeHtml, () => {}, false, '<img src=x onerror=alert(1)>'
);
await unsafeCrewRenderer('#crew', 1, [], historicalCrew);
assert.doesNotMatch(unsafeCrewRoot.innerHTML, /<img/);
assert.match(unsafeCrewRoot.innerHTML, /&lt;img src=x onerror=alert\(1\)&gt;/);
crewResources.members[0].name = 'Anna Noch Neuer';
await crewRenderer('#crew', 1, [], historicalCrew, ['Zusatzfahrzeug']);
assert.match(crewRoot.innerHTML, /data-name="Anna Historisch"/);
assert(!crewRoot.innerHTML.includes('Anna Noch Neuer'));
assert.equal(crewResources.members[0].name, 'Anna Noch Neuer');

// Szenario: Lineare Namensauflösung
// Gegeben: Ein Bericht enthält viele historische Zuordnungen, darunter Mitglieder ohne aktuellen Stammdatensatz.
// Wenn: Die Besatzung wird mit gezählten ID-Zugriffen gerendert.
// Dann: Die Zugriffe bleiben linear und auch historische Mitglieder ohne Stamm bleiben sichtbar.
let snapshotIdReads = 0;
crewResources.members = Array.from({length: 400}, (_, index) => ({id: index + 1, name: `Aktuell ${index + 1}`, active: 1}));
const manySelected = Array.from({length: 200}, (_, index) => ({
  get memberId() { snapshotIdReads++; return index + 301; },
  name: `Archiv ${index + 301}`, vehicle: '', role: 'besatzung'
}));
await crewRenderer('#crew', 1, [], manySelected);
assert(snapshotIdReads <= 12 * (crewResources.members.length + manySelected.length),
  `Historische Besatzung verursacht wiederholte Vollsuchen (${snapshotIdReads} ID-Zugriffe)`);
assert.match(crewRoot.innerHTML, /data-name="Archiv 500"/);

// Szenario: DIVERA-Warnung beim Abgleich
// Gegeben: Die Synchronisation erhält unveränderte Einsätze und eine Warnung.
// Wenn: Die DIVERA-Ansicht verarbeitet das Ergebnis.
// Dann: Zähler und Warnung erscheinen sofort und werden angekündigt, ohne eine spätere Ansicht zu belasten.
const syncSource = declaration('syncDivera');
assert(syncSource, 'DIVERA-Synchronisierung fehlt');
const diveraRequestSource = declaration('diveraRequest');
assert(diveraRequestSource, 'DIVERA-Request-Identität fehlt');
const syncOutput = {dataset: {}, isConnected: true, setAttribute() {}, removeAttribute() {}};
const syncAnnouncer = {};
const syncWarning = 'Einsatz #42: Abweichende DIVERA-Daten wurden nicht übernommen.';
const syncHarness = new Function('document', 'api', 'load', 'esc', 'announcer',
  `let diveraWritePending=false;const viewContext=()=>()=>true;${diveraRequestSource};${syncSource};return {syncDivera};`)(
  {querySelector: selector => selector === '#pullUnit' ? {value: '1'} : syncOutput},
  async () => ({members: 2, qualifications: 2, vehicles: 2, incidentsCreated: 0, incidentsUpdated: 0, incidentsUnchanged: 2, warning: syncWarning}),
  async () => {}, value => value, syncAnnouncer);
await syncHarness.syncDivera('all');
assert.match(syncOutput.innerHTML, /0 aktualisiert, 2 unverändert/);
assert.match(syncOutput.innerHTML, /role="alert"/);
assert(syncOutput.innerHTML.includes(syncWarning));
assert.equal(syncAnnouncer.textContent, syncWarning);
assert.doesNotMatch(javascript, /pendingWarning/);

// Szenario: Native Fahrzeuge in Ressourcen und Besatzung
// Gegeben: Einsatzdaten enthalten eigene, fremde und anders zugeordnete Fahrzeuge sowie ein Zusatzfahrzeug.
// Wenn: Ressourcen- und Besatzungsansicht rendern native Listen und erhalten danach eine falsch serialisierte Liste.
// Dann: Fremde Fahrzeuge sind keine Besatzungsziele und ungültige Listen verändern die vorhandene Darstellung nicht.
{
const root = {innerHTML: '', dataset: {}, isConnected: true, contains: () => false};
const incidents = [{assignments: [
  {unitId: 1, vehicles: [{id: 'own', name: 'LF 20', own: true}, {id: 'other', name: 'Fremdes Fahrzeug', own: false}]},
  {unitId: 2, vehicles: [{id: 'hidden', name: 'Andere Einheitszuordnung', own: false}]}
]}];
const data = {members: [{id: 1, name: 'Mia', active: 1, qualifications: ''}], vehicles: [{name: 'Zusatzfahrzeug'}]};
const document = {querySelector: () => root};
const api = async () => data;
const esc = value => String(value ?? '');
const renderResources = new Function('document', 'api', 'incidents', 'inactiveMembersPreference', 'filterResourceMembers', 'esc',
  `${apiTypesSource}; ${renderResourcesSource}; return renderResources;`
)(document, api, incidents, () => false, () => {}, esc);
await renderResources('1');
for (const text of ['Mia', 'Zusatzfahrzeug']) assert(root.innerHTML.includes(text));
assert.match(root.innerHTML, /Fremdes Fahrzeug/);
assert.doesNotMatch(root.innerHTML, /Andere Einheitszuordnung/);
const renderCrew = new Function('document', 'api', 'dragEnabled', 'bindCrewBoard', 'esc', 'crewOnScene',
  `${apiTypesSource}; ${renderCrewSource}; return renderCrew;`
)(document, api, false, () => {}, esc, 'Vor Ort (ohne Fahrzeug)');
assert.equal(await renderCrew('#crew', '1', incidents[0].assignments,
  [{memberId: 1, name: 'Mia', vehicle: 'LF 20', role: 'maschinist'}]), true);
for (const text of ['LF 20', 'Mia', 'Zusatzfahrzeug']) assert(root.innerHTML.includes(text));
assert.doesNotMatch(root.innerHTML, /Fremdes Fahrzeug|Andere Einheitszuordnung/);
const markup = root.innerHTML;
incidents[0].assignments[0].vehicles = '[]';
await assert.rejects(renderResources('1'), /Liste erwartet/);
assert.equal(root.innerHTML, markup);
await assert.rejects(renderCrew('#crew', '1', incidents[0].assignments), /Liste erwartet/);
assert.equal(root.innerHTML, markup);
}

// Szenario: Offene DIVERA-Alarme je Einheit
// Gegeben: Die Quelle enthält gleichzeitige und ältere Alarme, darunter einen nur für eine Einheit importierten Alarm.
// Wenn: Die Einsatzübersicht ermittelt die noch offenen Importe.
// Dann: Alarm-ID und Einheit entscheiden, jüngere Alarme stehen zuerst und ältere bleiben aufklappbar.
{
const importedSource = declaration('importedForUnit');
const pendingSource = javascript.match(/async function checkPendingDivera[\s\S]*?(?=\nasync function importPendingDivera)/)?.[0];
assert(importedSource && pendingSource, 'DIVERA-Abgleich fehlt');
const summary = {textContent: ''}, content = {innerHTML: ''};
const out = {isConnected: true, hidden: true, querySelector: selector => selector === 'summary' ? summary : content, querySelectorAll: () => []};
const context = {
  viewContext: () => () => true,
  document: {querySelector: () => out}, me: {role: 'wehrleitung'},
  units: [{id: 2, name: 'Zwei', divera_configured: 1}, {id: 1, name: 'Eins', divera_configured: 1}],
  incidents: [{divera_id: 'old', started_at: '2026-09-01T12:00:00Z', assignments: [{unitId: 1, vehicles: []}]}],
  api: async path => ({
    alarms: [
      ['b', '2026-09-02T12:00:00Z'],
      ['a', '2026-09-02T12:00:00Z'],
      ['old', '2026-09-01T12:00:00Z'],
      ...(path.includes('/units/1/') ? [
        ['gleichzeitig', '2026-09-01T12:00:00Z'],
        ['übersprungen', '2026-08-31T12:00:00Z']
      ] : [])
    ].map(([id, startedAt]) => ({id, title: id, address: '', startedAt}))
  }),
  Date: class extends Date {
    static now() { return Date.parse('2026-09-08T12:00:00Z'); }
  },
  esc: value => String(value ?? ''), formatDateTime: value => value
};
const result = new Function(...Object.keys(context),
  `let pendingDivera=[]; ${apiTypesSource}; ${importedSource}; ${pendingSource};
   return {importedForUnit,checkPendingDivera,items:()=>pendingDivera};`
)(...Object.values(context));
assert.equal(result.importedForUnit('old', '1'), true);
assert.equal(result.importedForUnit('old', '2'), false);
assert.equal(result.importedForUnit('unknown', '1'), false);
await result.checkPendingDivera();
assert.deepEqual(result.items().map(({alarm, unit}) => [alarm.id, unit.id]), [
  ['a', 1], ['a', 2], ['b', 1], ['b', 2], ['gleichzeitig', 1], ['old', 2], ['übersprungen', 1]
]);
assert.equal(summary.textContent, 'DIVERA Import – 7 nicht importierte Einsätze');
assert.match(content.innerHTML, /Letzte 7 Tage[\s\S]*gleichzeitig[\s\S]*<details class="form-section"><summary>Ältere Einsätze \(1\)<\/summary>[\s\S]*übersprungen[\s\S]*data-pending="6"/);
}

// Szenario: Rollenabhängige Deep Links und Browserhistorie
// Gegeben: Die URL kann eine Ansicht, einen Einsatz oder eine unzulässige Auswahl enthalten.
// Wenn: Initialisierung, Navigation und History-Wechsel werden geprüft.
// Dann: Erlaubte Ziele werden korrekt aufgerufen und die URL normalisiert; unbekannte oder unzulässige Ziele fallen auf die Übersicht zurück.
const navigationSource = html.match(/function viewAllowed[\s\S]*?(?=\nasync function start)/)?.[0];
assert(navigationSource, 'Deep-Link-Navigation fehlt');
assert.match(html, /if \(e\.status === 401\) return login\(\)/);
assert.match(html, /addEventListener\('popstate', \(\) => \{\s*if \(me\) initialView\(\)\.catch\(showError\);\s*\}\)/);

const requested = [];
const location = {href: 'https://example.test/app/?view=resources', search: '?view=resources'};
const history = {
  pushState: (_state, _title, url) => { location.href = String(url); location.search = new URL(url).search; },
  replaceState: (_state, _title, url) => { location.href = String(url); location.search = new URL(url, location.href).search; }
};
const dialog = {open: false, close() {}};
const me = {role: 'wehrleitung'};
const views = Object.fromEntries(['home','resources','statistics','admin','systemOverview','divera'].map(view=>[view,()=>{requested.push(view);if(view==='admin')return false}]));
const navigation = new Function(
  'location','history','dialog','me','incidents','incident',...Object.keys(views),
  `let viewRequest=0;${navigationSource}; return {viewAllowed,setViewLocation,navigate,initialView};`
)(location,history,dialog,me,[{id:42}],id=>{requested.push(`incident:${id}`)},...Object.values(views));
await navigation.initialView();
assert.deepEqual(requested,['resources']);
assert.equal(location.search,'?view=resources');
assert.equal(navigation.viewAllowed('statistics'),true);
location.search='?view=resources&incident=42';
await navigation.initialView();
assert.equal(location.search,'?incident=42');
assert.deepEqual(requested,['resources','incident:42']);
location.search='?incident=43';
await navigation.initialView();
assert.equal(location.search,'?view=home');
assert.deepEqual(requested,['resources','incident:42','home']);
await navigation.navigate('incident',42);
assert.equal(location.search,'?incident=42');
assert.deepEqual(requested,['resources','incident:42','home','incident:42']);
await navigation.navigate('unknown');
assert.equal(location.search,'?view=home');
assert.deepEqual(requested,['resources','incident:42','home','incident:42','home']);
await navigation.navigate('admin');
assert.equal(location.search,'?view=home');
assert.deepEqual(requested,['resources','incident:42','home','incident:42','home','admin']);
me.role='fuehrungskraft';
await navigation.navigate('system');
assert.equal(location.search,'?view=home');
me.role='einheitsleitung';
assert.equal(navigation.viewAllowed('statistics'),true);
assert.equal(navigation.viewAllowed('admin'),false);
