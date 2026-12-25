# PS Space

VS-Code-Extension für die Entwicklung von PowerShell-Modulen. Jede Sitzung und jeder Testlauf bekommt einen
neuen, leeren Space mit **Windows PowerShell 5.1** oder **PowerShell 7**. Danach wird er gelöscht.
Ohne WSL, Docker und Adminrechte.

## Installieren

`ps-space.vsix` herunterladen, dann in VS Code: Erweiterungen > `...` > **Aus VSIX installieren**. Oder:

```powershell
code --install-extension ps-space.vsix
```

## Benutzen

1. Projektordner öffnen und **PS Space: Projekt einrichten** ausführen (Strg+Umschalt+P). Das legt `psspace.json` an,
   auf Wunsch auch ein neues Modul.
2. In der Statusleiste auf **PS Space** klicken und einen Space öffnen. Dein Modul ist geladen.
3. Nach Codeänderungen startet **Strg+Alt+R** einen neuen, leeren Space.
4. Pester-Tests laufen über das Test-Symbol in der Seitenleiste, je PowerShell-Version getrennt.

```json
{
  "module": "MeinModul/MeinModul.psd1",
  "editions": ["5.1", "7"],
  "powershell7": "7.6.11",
  "dependencies": { "Pester": "5.7.1" },
  "env": { "MEINE_VARIABLE": "wert" },
  "path": ["tools"]
}
```

`RequiredModules` aus dem Manifest und deren Abhängigkeiten werden automatisch geladen. Bei Mindestversionen wird
die kleinste erlaubte Version genommen. Einträge unter `dependencies` haben Vorrang.
Zusätzliche Module im Terminal: `Install-SpaceModule <Name> [Version]`.

## Was in jedem Space neu ist

- Kopie deines Moduls und alle Abhängigkeiten (jedes Mal neu geladen)
- `PSModulePath`: nur der Space und die Module, die zu PowerShell und Windows gehören
- Cache der Modulanalyse, `TEMP`, `APPDATA`, `LOCALAPPDATA`, `USERPROFILE`, `$HOME`, Befehlsverlauf
- Umgebungsvariablen: nur eine feste Liste von Windows-Variablen
- kein PowerShell-Profil

Wiederverwendet wird nur das portable PowerShell 7 unter `%LOCALAPPDATA%\psspace\runtimes`. Seine Prüfsumme wird beim
Laden geprüft.

## Grenzen

- Registry, `C:\ProgramData`, installierte Programme und Dienste sind nicht getrennt. PS Space ist keine Sandbox.
- `[Environment]::GetFolderPath()` kann weiter echte Benutzerordner liefern.
- Neue PowerShell-Prozesse aus dem Space heraus (auch `Start-Job`) können wieder Benutzermodule sehen.
- Importieren Tests das Modul über einen Pfad wie `$PSScriptRoot/../`, nutzen sie die Dateien im Projekt statt der Kopie.
- Den Debugger bindet die Extension noch nicht ein. Im Terminal funktionieren `Set-PSBreakpoint` und `Wait-Debugger`.

## Entwickeln

- `node test/smoke.js` testet unter Windows mit 5.1 und 7. Die GitHub Action macht das bei jedem Push und packt die VSIX.
- `test/run.js` ist der Integrationstest in VS Code (Linux), `test/prepare.sh` baut sein Beispielprojekt.
