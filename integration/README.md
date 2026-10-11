# Plugin-Vertrag und Offline-Integration

Die parallel entwickelte Plugin-Route bleibt unverändert:

`POST /api/v1/plugins/kaffee-sync.reaplugin/nutzer-wahl {}`

- Verwirft und persistiert alle Öffnungsvormerkungen; erhöht die vorhandene Wahlgeneration, sodass verspätete Antworten sie nicht wiederherstellen.
- Wartet auf die vorhandene Workflow-Schreibfolge. Bereits laufende automatische PUTs sind vor der Antwort abgeschlossen; noch wartende automatische Wahlen prüfen ihre Generation erneut.
- Antwort `200 {ok:true}` erst nach dieser Barriere. Ungelesener Öffnungsspeicher: 503; falsche Methode: 405; nichtleerer/ungültiger Body: 400. Kein Dienstzugriff erforderlich.

Der Skin kann vor oder nach dem Plugin ausgerollt werden. Bei 404 (älteres/fehlendes Plugin) oder Verbindungsfehler schreibt die manuelle Profilwahl wie bisher weiter. Ein 503 wird nach 150 ms einmal erneut versucht; bleibt die Abstimmung nicht verfügbar, geht die Wahl ebenfalls weiter. Barriere-Requests sind auf jeweils 1000 ms begrenzt. Jeder solche Rückfall wird mit `console.warn` und HTTP-Status protokolliert. Andere Fehler und eine lediglich eingereihte Antwort bleiben Fehler. Die Wiederwahl nutzt denselben Ablauf. Ohne bestätigte Barriere kann ein älteres Plugin weiterhin einen automatischen Öffnungsnachlauf ausführen; dessen Schutz benötigt die neue Route.

Eine modulweite Skin-Generation verbindet die Vorwahl einer Option mit deren Anwendung. Kachelwahl, Optionsanwendung und manuelle Profilwahl teilen eine Schreibfolge über Komponentenwechsel hinweg. Überholte wartende Requests entfallen vor dem Schreiben; bereits versandte Requests laufen vor der nächsten Wahl zu Ende. Die Generation ist nur intern und fügt dem Plugin-Body keine Felder hinzu. Ein bereits versandter Plugin-Auftrag lässt sich vom Skin nicht intern abbrechen. Insbesondere ist ein Transportabbruch keine Bestätigung, dass entfernte Schreibzugriffe beendet sind.

Erforderliche Offline-Gegenprobe aus `skin/` mit einer vollständigen Plugin-Datei (alle HTTP-Aufrufe simuliert):

```sh
export TMPDIR="$PWD/.test-tmp"
mkdir -p "$TMPDIR"
npm run test:integration -- ../_auftrag/plugin.js
```

Nach Übernahme der parallel gebauten Route denselben Befehl mit dem Pfad zur aktualisierten Plugin-Datei wiederholen. Die bereitgestellte Datei enthält die Route noch nicht: Die fünf strikten Plugin-Barriereprüfungen schlagen damit erwartungsgemäß fehl. Sie werden weder übersprungen noch in Erfolg umgedeutet. Ein separater Skin-Kompatibilitätstest belegt die weiterhin mögliche manuelle Wahl.

Die Integration lädt den vollständigen Plugin-Code in einer VM, ohne Quelltext-Ausschneiden, Umschreiben oder Zugriff auf private Zustände. Tests sind auf 3 s, explizite Warteproben auf 1,5 s begrenzt. Numerische Auftrags-ID `1` und Rückmeldung `/tablet/auftraege/1/erledigt` entsprechen dem Vertrag. Nach `complete()` werden Rückmeldung, Profilkennung und persistierter Verarbeitungserfolg geprüft. Eine Kontrollprobe weist den tatsächlichen automatischen Öffnungsnachlauf nach; die I1-Probe verzögert eine Profilantwort und verwendet die Produktions-Lebenszyklusfunktionen zum Ab-/Anmelden der Kachel.

`npm test` enthält zusätzlich Generation-, Reihenfolge-, Retry- und Kompatibilitätstests gegen die Produktionsfunktionen. Die Plugin-Integration bleibt ein eigener Pflichtlauf, da ihr vollständiger Plugin-Stand als Argument übergeben wird. Dieser Arbeitsbaum liefert und installiert keinen Plugin-Patch.
