# Web Live Tracker

Web Live Tracker ist eine Browser-Erweiterung für Chrome und Firefox auf dem Computer. Sie speichert verfügbare Anfragen und Antworten aus dem ausgewählten Tab auf deiner Festplatte. Die Dateien sind nach deiner Kennung, dem Datum und der Webadresse sortiert.

| Browser | Installation und Benutzung |
| --- | --- |
| Chrome | [Deutsche Anleitung für Chrome](chrome/README_DE.md) |
| Firefox | [Deutsche Anleitung für Firefox](firefox/README_DE.md) |

Die ZIP-Dateien für Chrome und Firefox findest du im Bereich **Releases** des GitHub-Repositorys. Dort stehen auch die Titel der zugehörigen Story und Aufgaben.

[English](README.md)

## Eigene Plugins

Öffne **Plugins → Add plugin** im DevTools-Panel. Jeder Editor enthält ein Beispiel. Prüfe den Code und wähle **Review permissions** und **Approve and enable**. Aktiviere nur vertrauenswürdige Skripte. Sie können passende Antworten lesen und Daten an erlaubte Ziele senden. Zum Bearbeiten zuerst **Disable** wählen. Skripte, Freigaben und Aktivierungsstatus werden im Browserprofil gespeichert. Änderungen am Code löschen die Freigabe. Ergebnisse und Protokolle werden nicht gespeichert. Ab Firefox 151 laufen Plugins über QuickJS in einem separaten Worker. Chrome verwendet eine isolierte Sandbox.

Das Beispiel verarbeitet JSON von URLs mit der Endung `/api/documents`. Bei `{"documents":[{"title":"Guide","url":"/guide.pdf"}]}` zeigt es den Titel an und speichert die PDF im Unterordner `plugins/` der Aufzeichnung.

Pro Ausführung gelten drei Sekunden und maximal zehn Links. HTTPS-Ziele desselben Ursprungs sind enthalten. Weitere HTTPS-Ursprünge oder `["*"]` für alle HTTPS-Ziele stehen in `permissions.downloads`. Der Tracker fragt während des Downloads nicht erneut nach. Weiterleitungen und Anmeldedaten sind ausgeschlossen. Der Server muss CORS erlauben. Das Panel für laufende Downloads geöffnet lassen.
