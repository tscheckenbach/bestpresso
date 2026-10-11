# Plugin-Erweiterung für die manuelle Profilwahl

`kaffee-sync-nutzer-wahl.patch` ergänzt den bereitgestellten Plugin-Stand 0.6.0 um:

`POST /api/v1/plugins/kaffee-sync.reaplugin/nutzer-wahl {}`

- Verwirft und persistiert alle Öffnungsvormerkungen; erhöht die vorhandene Wahlgeneration, sodass verspätete Antworten sie nicht wiederherstellen.
- Wartet auf die vorhandene Workflow-Schreibfolge. Bereits laufende automatische PUTs sind vor der Antwort abgeschlossen; noch wartende automatische Wahlen prüfen ihre Generation erneut.
- Antwort `200 {ok:true}` erst nach dieser Barriere. Ungelesener Öffnungsspeicher: 503; falsche Methode: 405; nichtleerer/ungültiger Body: 400. Kein Dienstzugriff erforderlich.

Den Patch vor diesem Skin in den Plugin-Quellstand übernehmen und das Plugin mit dem bestehenden Plugin-Ausrollverfahren installieren. Dieser Arbeitsbaum installiert nichts. Der Skin verweigert die manuelle Profilwahl bei fehlender/fehlgeschlagener Bestätigung und zeigt den vorhandenen übersetzten Auswahlfehler. Das alte Plugin allein reicht für diesen Skin daher nicht aus.

Offline-Gegenprobe aus `skin/` mit der gelieferten Vertragsdatei (alle HTTP-Aufrufe simuliert):

```sh
export TMPDIR="$PWD/.test-tmp"
mkdir -p "$TMPDIR"
patch -o "$TMPDIR/plugin-patched.fixture" ../_auftrag/plugin.js < integration/kaffee-sync-nutzer-wahl.patch
node --experimental-strip-types test/kaffeePlugin.integration.mjs "$TMPDIR/plugin-patched.fixture"
```

Der Test lädt die vollständige Plugin-Datei in einer VM, ohne Quelltext-Ausschneiden, Umschreiben oder Zugriff auf private Zustände. Ausgangsdatei und `node_modules` bleiben unverändert. Die Regressionen testen den echten Skin-Handler, die echte Transportfunktion sowie Plugin-Aufträge und Öffnungsnachlauf. Ohne Patch reproduziert die Kontrollprobe das Überschreiben; fünf I2-Proben schlagen fehl.
