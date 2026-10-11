# REPORT — Skin Final-Fixrunde

## Auftrag
I1, I2 und M1 aus `_auftrag/review.md` beheben. Regeln aus `fix-welle-auftrag.md`, T1/T2 und Plugin-Vertrag beachten. Diese Datei wurde als erste Aktion angelegt.

## Fundstellen
- I1: `kaffeeKachelActions.ts:optionWaehlen`, Plugin `optionAnwenden` schreibt ohne Kaffee-Kontext.
- I2: `useBrewingData.ts:selectProfile` schreibt direkt; Plugin kennt nur Kachel-Wahlen und behält Öffnungsvormerkungen.
- M1: `kaffeeHaken.test.ts:saveWizard` bildet die Speicherreihenfolge falsch ab.

## Änderungen mit Diff
I1 und M1 sind im Skin umgesetzt. I2 umfasst den Skin-Aufruf und den getesteten Plugin-Patch in `integration/kaffee-sync-nutzer-wahl.patch`; der Patch muss vor dem Skin ausgerollt werden.

### Ausgangsmessung
Aus `skin/`, `TMPDIR=$PWD/.test-tmp`, `npm test` (Exit 0):
```
ℹ tests 1002
ℹ pass 1002
ℹ fail 0
ℹ skipped 0
```
Vollständiger Output: `.test-tmp/baseline-test.log` (nicht im Diff).

## Offen
Keine offenen lokalen Fixes. Plugin-Patch muss vor Installation des Skins übernommen und installiert werden; kein Live-Deploy und kein Test auf einem echten Tablet durchgeführt. Die Vertragsdatei `_auftrag/plugin.js` bleibt unverändert.

## Commits


### I1/M1 — RED → GREEN
Kommando: `node --experimental-strip-types --test test/kaffeeKachel.test.ts test/kaffeeHaken.test.ts`.
RED (`.test-tmp/i1-m1-red.log`):
✖ wizard reports only an actually created profile after workflow failure (0.84475ms)
✖ I1: profil_aenderung selects the row and its alternative working profile before applying (0.192625ms)
✖ I1: profilwechsel selects the row and its alternative working profile before applying (0.071458ms)
✖ I1: workflow selects the row and its alternative working profile before applying (0.055667ms)
✖ I1: unsuccessful or queued selection does not apply or hide advice (404) (0.131084ms)
✖ I1: unsuccessful or queued selection does not apply or hide advice (202) (0.076709ms)
ℹ tests 71
ℹ pass 64
ℹ fail 7
✖ wizard reports only an actually created profile after workflow failure (0.84475ms)

I1: Vor `option-anwenden` wird über `kachel-waehlen` die Zeilen-Charge samt Arbeitsprofil gesetzt. Default ohne Titel, Alternative mit ihrem Titel; erst bestätigter Erfolg erlaubt die Anwendung. Fehler/Einreihung verstecken keine Analyse. `wiederholen` wählt nichts aus.
Spec-Entscheid: T1 §7 bietet Optionen je Kaffee; deshalb bleibt jeder Kaffee bedienbar. Die vorausgehende Kachel-Wahl erfüllt T1 §1/§7 (Profil, Batch, Dosis/Ertrag; Mahlgrad bleibt). Die anschließende `workflow`-Option ändert gemäß §5a nur Context. Das Arbeitsprofil aus `profil_titel` verhindert den falschen Rückfall auf den Default bei einer Analyse einer Alternative. Kein neuer Options-Request-Vertrag.
M1: `saveWizardProfile` in `newCoffeeOrchestrator.ts` ist jetzt die gemeinsame Produktionsfortsetzung von Wizard und Verhaltenstests. Meldung nach erfolgreicher Neuanlage, vor dem falliblen Workflow-Schreiben. Duplicate/POST-Fehler: null Meldungen; Workflow-Fehler: genau eine mit erzeugtem Profil. Quelltexttests prüfen nur die Verdrahtung.
GREEN inklusive `test/newCoffeeWizard.source.test.ts` (`.test-tmp/i1-m1-green.log`):
ℹ tests 84
ℹ suites 0
ℹ pass 84
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 704.616083

### I2 — Skin RED → GREEN
`node --experimental-strip-types --test test/manuelleProfilwahl.test.ts`:
```
RED:   tests 8, pass 0, fail 8
GREEN: tests 8, pass 8, fail 0
```
Outputs: `.test-tmp/i2-red.log`, `.test-tmp/i2-green.log`.
Home und Bibliothek nutzen `manuelleProfilwahl`: erst bestätigtes `nutzer-wahl`, dann Workflow-PUT. Auch der Lesepfad bei erneutem Tipp auf das aktive Profil stimmt sich mit dem Plugin ab; er schreibt kein gespeichertes Rezept über ungespeicherte Einstellungen. Bei Netz-/HTTP-/Altplug-in-Fehler oder bloßer Einreihung kein Workflow-PUT. Ein ausstehender Plugin-Aufruf blockiert das Schreiben, nicht nur die UI-Abfrage.
Lieferform vorläufig gemäß angebotener Standardoption: Plugin-Patch in `skin/integration/`, Vertragsdatei unverändert. Echte Plugin-Integration wird separat geprüft.

### I1/I2 — vollständiger Plugin-Code, offline
`node --experimental-strip-types test/kaffeePlugin.integration.mjs ../_auftrag/plugin.js`:
```
ℹ tests 14
ℹ pass 9
ℹ fail 5
```
Die Kontrollprobe reproduziert I2. Alle acht I1-Kombinationen (vier Optionsarten × Default/Alternative) bestehen bereits gegen den unveränderten Vertrag. Die fünf I2-Proben verlangen den neuen Endpunkt und schlagen erwartungsgemäß fehl.

`patch -o .test-tmp/plugin-patched.js ../_auftrag/plugin.js < integration/kaffee-sync-nutzer-wahl.patch`
`node --experimental-strip-types test/kaffeePlugin.integration.mjs .test-tmp/plugin-patched.js`:
```
ℹ tests 14
ℹ pass 14
ℹ fail 0
```
Belegt: spätere Home-/Bibliothekswahl bleibt nach tatsächlichem Plugin-Auftragsabschluss; laufender automatischer PUT wird vor manueller Wahl abgewartet; verspätete Öffnungsantwort stellt keine Vormerkung wieder her; ungelesener persistenter Zustand erlaubt keine vorzeitige Bestätigung. Keine echten Netzwerkaufrufe, kein Code-Ausschneiden. Logs: `.test-tmp/plugin-red.log`, `.test-tmp/plugin-green.log`. Patch-Lieferung und Wiederholung in `integration/README.md`.

### Erste vollständige Prüfungen und Korrektur
`npm test`: 1016 Tests, 1014 bestanden, 2 fehlgeschlagen (`.test-tmp/full-first-attempt.log`). Bestandsschutz erkannt: erneute Wahl des aktiven Profils darf kein gespeichertes Rezept über ungespeicherte Einstellungen schreiben. Dieser Lesepfad bleibt erhalten und ruft nun die Plugin-Barriere vor `getWorkflow` auf. Der M7-Verdrahtungstest verweist auf den neuen koordinierten Schreiber.
`npx tsc --noEmit -p tsconfig.app.json`: Exit 0.
`npm run i18n:check`: Exit 0. Keine Katalogänderungen, daher kein neuer de-Review nötig.
`npm run lint`: Exit 0, zunächst zusätzliche Warnungen aus temporären vollständigen Plugin-Kopien. Die beiden erzeugten Kopien wurden nach der Integrationsprüfung gelöscht. `.test-tmp/` wird im Skin ignoriert und bleibt außerhalb des Ergebnis-Diffs; keine Lint-Regeln abgeschwächt.

### Abschließende Pflichtprüfungen
Alle Kommandos aus `skin/`, mit `TMPDIR=$PWD/.test-tmp`. Die vollständigen Logs liegen dort und sind ignoriert.

| Kommando | Ergebnis |
| --- | --- |
| `npm test` | Exit 0; 1016/1016 bestanden (Bestand 1002, +14), 0 übersprungen |
| `npx tsc --noEmit -p tsconfig.app.json` | Exit 0, keine Ausgabe |
| `npm run lint` | Exit 0; genau 5 Bestandswarnungen, 0 neue |
| `npm run build -- --configLoader native` | Exit 0 |
| `npm run i18n:check` | Exit 0; 0 missing, 0 needs review, 0 unapproved |

Aus `final-test.log`:
```
ℹ tests 1016
ℹ suites 0
ℹ pass 1016
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 3762.604667
```

Aus `final-lint.log` (vollständige Warnungsliste):
```
review/stage-reasons/preview.tsx:24:10: warning react(only-export-components): Fast refresh only works when a file has exports. Move your component(s) to a separate file.
review/profile-library/main.tsx:21:10: warning react(only-export-components): Fast refresh only works when a file has exports. Move your component(s) to a separate file.
review/profile-library/main.tsx:26:10: warning react(only-export-components): Fast refresh only works when a file has exports. Move your component(s) to a separate file.
review/profile-library/main.tsx:34:10: warning react(only-export-components): Fast refresh only works when a file has exports. Move your component(s) to a separate file.
review/profile-library/main.tsx:35:10: warning react(only-export-components): Fast refresh only works when a file has exports. Move your component(s) to a separate file.
```

Aus `final-build.log`:
```
> tsc -b && vite build --configLoader native
vite v8.2.1 building client environment for production...
299 modules transformed.
✓ built in 365ms
```
Nur die bekannten Warnungen zu gemischtem statischem/dynamischem Import von `preferencesMirror.ts` und Chunkgröße >500 kB. Beide `tsBuildInfoFile`-Pfade wurden ausschließlich während des Builds nach `.test-tmp/` umgeleitet und im `finally` bytegenau zurückgesetzt; kein Konfigurations-Diff. Keine Schreibzugriffe in `node_modules`, keine neuen Abhängigkeiten. WebView-Ziele bleiben unverändert.

Aus `final-i18n.log`:
```
de: 1298 current · 0 needs review · 0 missing
Interface literal audit: 0 unapproved; 32 documented exceptions.
```
Keine geänderten de/en-Schlüssel; vorhandene übersetzte Auswahlfehler werden wiederverwendet.

Erneute Integrationsprüfung nach Erhalt des aktiven Profil-Lesepfads:
`patch -o .test-tmp/plugin-patched.fixture ../_auftrag/plugin.js < integration/kaffee-sync-nutzer-wahl.patch`
`node --experimental-strip-types test/kaffeePlugin.integration.mjs .test-tmp/plugin-patched.fixture`
```
ℹ tests 14
ℹ pass 14
ℹ fail 0
ℹ skipped 0
```
Log: `.test-tmp/plugin-final.log`. `git diff --check`: Exit 0.

### Wesentliche Diff-Stellen
- `kaffeeKachelActions.ts`: bestätigte Auswahl von Charge/Arbeitsprofil vor Optionsanwendung, ohne Auswahl bei Wiederholen.
- `manuelleProfilwahl.ts`, `kaffeeSyncApi.ts`, `useBrewingData.ts`: gemeinsamer bestätigter Abbruchweg vor Home-/Bibliothekswahl, einschließlich rein lesender Aktualisierung des aktiven Profils.
- `newCoffeeOrchestrator.ts`, `NewCoffeeWizard.tsx`: gemeinsame Speicherfortsetzung; Verhaltenstests führen diese echte Funktion aus.
- `integration/kaffee-sync-nutzer-wahl.patch`: vollständiger separat übernehmbarer Plugin-Diff; `integration/README.md`: Vertrag, Installationsreihenfolge und Offline-Prüfkommando.

```diff
- const workflow = await updateWorkflow(workflowValuesForProfile(record, profile).patch)
+ const workflow = await manuelleProfilwahl(workflowValuesForProfile(record, profile).patch)

+ await bestaetigeManuelleProfilwahl()
  const workflow = await getWorkflow()
```

SCHNITTSTELLE: I1 nutzt unverändert `kachel-waehlen {decaid_batch_id, profil_titel?}`, danach `option-anwenden {analyse_id, option_nr}`; `wiederholen` ruft ausschließlich `option-anwenden` auf. Alternative Arbeitsprofile werden ausdrücklich gewählt, samt bestehendem Alternative-Ereignis.
SCHNITTSTELLE: I2 ergänzt Plugin-POST `nutzer-wahl {}`, Antwort `200 {ok:true}` nach Generationswechsel, persistiertem Verwerfen der Vormerkungen und Abschluss laufender Workflow-Schreibzugriffe. Patch liegt in `integration/kaffee-sync-nutzer-wahl.patch`; unverändertes Plugin 0.6.0 genügt nicht. Ohne Bestätigung bleibt die manuelle Wahl mit übersetztem Fehler aus; es gibt keinen unkoordinierten Fallback.
SCHNITTSTELLE: M1 verändert den `neue-sorte`-Body nicht. Nach erfolgreicher Profilanlage wird genau einmal im Hintergrund gemeldet, auch wenn der folgende Workflow-PUT fehlschlägt.
SCHNITTSTELLE: Keine Dienständerung, keine Migration und keine Installation ausgeführt. Keine Commits erstellt.
