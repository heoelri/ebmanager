import assert from 'node:assert/strict';

export async function checkReportWorkflow({login, close, baseUrl}) {
  const sessions = [];
  async function signIn(email) {
    const session = await login(email);
    sessions.push(session);
    return session.page;
  }
  async function json(page, path) {
    const response = await page.request.get(`${baseUrl}/api/${path}`);
    assert.equal(response.status(), 200, path);
    return response.json();
  }
  async function write(page, method, path, action, status = 200) {
    const [response] = await Promise.all([
      page.waitForResponse(response => response.request().method() === method &&
        new URL(response.url()).pathname === `/api/${path}`),
      action()
    ]);
    assert.equal(response.status(), status, `${method} ${path}: ${await response.text()}`);
    return response.json();
  }
  try {
    const author = await signIn('fuehrung.mitte@demo.local');
    const title = `Browser-Berichtsworkflow ${Date.now()}`;
    await author.getByText('Einsatz anlegen', {exact: true}).click();
    const incidentForm = author.locator('#incident');
    await incidentForm.getByLabel('Stichwort').fill(title);
    await incidentForm.getByLabel('Zeitpunkt').fill('2026-09-21T10:00');
    await incidentForm.getByText('Einheiten auswählen', {exact: true}).click();
    await incidentForm.getByLabel('Löschzug Mitte', {exact: true}).check();
    const {id} = await write(author, 'POST', 'incidents',
      () => incidentForm.getByRole('button', {name: 'Anlegen', exact: true}).click(), 201);
    const url = `${baseUrl}/?incident=${id}`;
    const open = async page => {
      await page.goto(url, {waitUntil: 'networkidle'});
      await page.getByRole('heading', {name: title, exact: true}).waitFor();
    };
    // Szenario: Einheitsbericht als Entwurf anlegen
    // Gegeben: Eine Führungskraft hat einen Einsatz für ihre Einheit angelegt.
    // Wenn: Sie gibt laufende Nummer, Einsatzzeiten, Einsatzart und Verlauf ein und speichert.
    // Dann: Der Einheitsbericht wird angelegt und bleibt für die Führungskraft bearbeitbar.
    await open(author);
    const form = author.locator('#report');
    await form.getByLabel('Laufende Nummer').fill(`E2E-${id}`);
    await form.locator('[name=departedAt]').fill('10:05');
    await form.locator('[name=arrivedAt]').fill('10:10');
    await form.locator('[name=endedAt]').fill('11:00');
    await form.getByLabel('Einsatzart').selectOption({index: 1});
    await form.getByLabel('Einsatzverlauf').fill('Erster Browserbericht');
    const {id: reportId} = await write(author, 'POST', `incidents/${id}/reports`,
      () => form.getByRole('button', {name: 'Speichern', exact: true}).click(), 201);
    await author.getByRole('button', {name: 'Bearbeiten', exact: true}).waitFor();

    async function report(page, status, narrative) {
      const reports = await json(page, `incidents/${id}/reports`);
      assert.equal(reports.length, 1);
      const value = reports[0];
      assert.equal(value.id, reportId);
      assert.equal(value.status, status);
      assert.equal(value.narrative, narrative);
      await page.getByText(narrative, {exact: true}).waitFor();
      assert.equal(value.running_number, `E2E-${id}`);
      assert.equal(value.alarmed_at, '2026-09-21T08:00:00.000Z');
      assert.equal(value.departed_at, '2026-09-21T08:05:00.000Z');
      assert.equal(value.arrived_at, '2026-09-21T08:10:00.000Z');
      assert.equal(value.ended_at, '2026-09-21T09:00:00.000Z');
      return value;
    }
    async function edit(page, text) {
      await page.getByRole('button', {name: 'Bearbeiten', exact: true}).click();
      const editForm = page.locator('#edit');
      await editForm.getByLabel('Einsatzverlauf').fill(text);
      await write(page, 'PUT', `reports/${reportId}`,
        () => editForm.getByRole('button', {name: 'Speichern', exact: true}).click());
      await page.locator('#dialog').waitFor({state: 'hidden'});
      await page.getByRole('button', {name: 'Bearbeiten', exact: true}).waitFor();
    }
    async function submit(page, action, label) {
      await write(page, 'POST', `reports/${reportId}/${action}`,
        () => page.getByRole('button', {name: label, exact: true}).click());
      await page.getByRole('button', {name: label, exact: true}).waitFor({state: 'hidden'});
      assert.equal(await page.getByRole('button', {name: 'Bearbeiten', exact: true}).count(), 0);
    }
    async function returnReport(page, action, label, comment) {
      await page.getByRole('button', {name: label, exact: true}).click();
      const returnForm = page.locator('#returnReport');
      await returnForm.getByLabel('Kommentar').fill(comment);
      await write(page, 'POST', `reports/${reportId}/${action}`,
        () => returnForm.getByRole('button', {name: 'Zurückgeben', exact: true}).click());
      await page.locator('#dialog').waitFor({state: 'hidden'});
      await page.getByRole('button', {name: label, exact: true}).waitFor({state: 'hidden'});
    }
    // Szenario: Änderungen am Entwurf nach dem Neuladen
    // Gegeben: Eine Führungskraft hat einen Entwurf mit Einsatzzeiten gespeichert.
    // Wenn: Sie ändert den Einsatzverlauf und öffnet den Einsatz erneut.
    // Dann: Der Entwurf enthält die Änderung und behält seine Einsatzzeiten.
    await open(author);
    const initial = await report(author, 'author_draft', 'Erster Browserbericht');
    await edit(author, 'Bearbeiteter Browserbericht');
    await open(author);
    const edited = await report(author, 'author_draft', 'Bearbeiteter Browserbericht');
    assert.equal(edited.revision, initial.revision + 1);

    // Szenario: Schreibschutz nach der Übergabe
    // Gegeben: Der bearbeitete Bericht liegt als Entwurf vor.
    // Wenn: Die Führungskraft sendet ihn an die Einheitsführung.
    // Dann: Die Führungskraft sieht den Nur-Lese-Hinweis, die Einheitsführung den Prüfbericht.
    await submit(author, 'submit-to-unit', 'An Einheitsführung senden');
    await author.getByText(/Der Einsatzbericht ist für Sie jetzt nur noch lesbar/).waitFor();
    const leader = await signIn('leitung.mitte@demo.local');
    await open(leader);
    await report(leader, 'unit_review', 'Bearbeiteter Browserbericht');

    // Szenario: Rückgabe an die Führungskraft
    // Gegeben: Der Bericht liegt der Einheitsführung zur Prüfung vor.
    // Wenn: Sie gibt ihn mit einem Kommentar an die Führungskraft zurück.
    // Dann: Die Führungskraft kann den Bericht wieder bearbeiten und erneut einreichen.
    await returnReport(leader, 'return-to-author', 'An Führungskraft zurückgeben', 'Bitte Verlauf ergänzen.');
    await open(author);
    await report(author, 'author_draft', 'Bearbeiteter Browserbericht');
    await edit(author, 'Ergänzter Browserbericht');
    await submit(author, 'submit-to-unit', 'An Einheitsführung senden');

    // Szenario: Erster Gesamtbericht nach Übergabe
    // Gegeben: Der überarbeitete Bericht liegt der Einheitsführung vor.
    // Wenn: Die Einheitsführung leitet ihn an die Wehrführung weiter.
    // Dann: Die Wehrführung sieht den Bericht und kann den Gesamtbericht speichern.
    await open(leader);
    await submit(leader, 'submit-to-command', 'An Wehrführung senden');
    const command = await signIn('wehrleitung@demo.local');
    await open(command);
    await report(command, 'wehr_review', 'Ergänzter Browserbericht');
    async function consolidate(text) {
      const form = command.locator('#consolidate');
      await form.getByLabel('Konsolidierter Bericht').fill(text);
      await write(command, 'PUT', `incidents/${id}/consolidation`,
        () => form.getByRole('button', {name: 'Speichern', exact: true}).click());
      await command.getByRole('button', {name: 'Gesamtbericht als PDF', exact: true}).waitFor();
      await open(command);
      assert.equal(await command.getByLabel('Konsolidierter Bericht').inputValue(), text);
      const incident = (await json(command, 'incidents')).find(item => item.id === id);
      assert(incident.consolidated_at);
      assert.equal(incident.consolidated_text, text);
    }
    const draft = 'Erster Gesamtbericht aus dem Browser';
    await consolidate(draft);

    // Szenario: Rückgabe hebt den Abschluss des Gesamtberichts auf
    // Gegeben: Die Wehrführung hat den Gesamtbericht bereits abgeschlossen.
    // Wenn: Sie gibt den Einheitsbericht mit einem Kommentar an die Einheitsführung zurück.
    // Dann: Der Arbeitsstand bleibt sichtbar, aber Konsolidierung und PDF sind nicht verfügbar.
    await returnReport(command, 'return-to-unit', 'An Einheitsführung zurückgeben', 'Bitte abschließend prüfen.');
    await open(command);
    const returned = (await json(command, 'incidents')).find(item => item.id === id);
    assert.equal(returned.consolidated_at, null);
    assert.equal(returned.consolidated_text, draft);
    await command.getByText('Bisheriger Arbeitsstand:', {exact: true}).waitFor();
    await command.getByText(draft).waitFor();
    assert.equal(await command.locator('#consolidate').count(), 0);
    assert.equal(await command.getByRole('button', {name: 'Gesamtbericht als PDF', exact: true}).count(), 0);

    // Szenario: Abschluss nach erneuter Übergabe
    // Gegeben: Der zurückgegebene Bericht liegt wieder der Einheitsführung vor.
    // Wenn: Sie überarbeitet ihn und sendet ihn erneut an die Wehrführung.
    // Dann: Die Wehrführung kann den bisherigen Arbeitsstand abschließen und der Prüfverlauf bleibt erhalten.
    await open(leader);
    await report(leader, 'unit_review', 'Ergänzter Browserbericht');
    await edit(leader, 'Abschließend geprüfter Browserbericht');
    await submit(leader, 'submit-to-command', 'An Wehrführung senden');
    await open(command);
    assert.equal(await command.getByLabel('Konsolidierter Bericht').inputValue(), draft);
    const final = await report(command, 'wehr_review', 'Abschließend geprüfter Browserbericht');
    assert.deepEqual(final.history.map(item => item.to_status),
      ['author_draft', 'unit_review', 'author_draft', 'unit_review', 'wehr_review', 'unit_review', 'wehr_review']);
    assert(final.history.some(item => item.comment === 'Bitte Verlauf ergänzen.'));
    assert(final.history.some(item => item.comment === 'Bitte abschließend prüfen.'));
    await consolidate('Abgeschlossener Gesamtbericht aus dem Browser');

    // Szenario: Abmeldung beendet nur die eigene Sitzung
    // Gegeben: Führungskraft und Einheitsführung sind in getrennten Sitzungen angemeldet.
    // Wenn: Die Führungskraft meldet sich ab.
    // Dann: Ihr Sitzungscookie ist gelöscht und ungültig, die andere Sitzung bleibt aktiv.
    const cookie = (await author.context().cookies()).find(item => item.name === '__Host-session');
    assert(cookie?.secure && cookie.httpOnly && cookie.sameSite === 'Strict');
    await write(author, 'POST', 'logout',
      () => author.getByRole('button', {name: 'Abmelden', exact: true}).click());
    await author.getByRole('heading', {name: 'Anmelden', exact: true}).waitFor();
    assert(!(await author.context().cookies()).some(item => item.name === '__Host-session'));
    const replay = await author.request.get(`${baseUrl}/api/me`, {headers: {Cookie: `${cookie.name}=${cookie.value}`}});
    assert.equal(replay.status(), 401);
    assert.equal((await leader.request.get(`${baseUrl}/api/me`)).status(), 200);
  } finally {
    for (const session of sessions) await close(session);
  }
}
