# SIMULATION

**Jetzt spielen:** https://ionwork.github.io/code-simulation/

Ein Typeracer-ähnliches Tipp-Game, mit dem ich an meinen Tipp-Skills feile: je schneller und sauberer du tippst, desto weiter kommst du.
Weil ich Matrix feiere, habe ich mir dafür mein eigenes Game gebaut: grüner Code-Regen, eine Stadt aus Schriftzeichen und Agenten, die auf dich zukommen.

Du tippst die Wörter über den Agenten, um sie abzuschießen. Dein Tipp-Tempo treibt den Lauf an: Straße, Gebäude, Himmel kopfüber, die Wand, und am Ende die Quelle.

- Wächter am Ende jeder Zone, danach ein Buchstaben-Tauchgang: tippe den fehlenden Buchstaben, bevor die Zeit abläuft.
- Drohnen: Pfeiltasten-Quicktime.
- 25 % Glück bei Treffern: Zeitlupe, Leertaste hämmern.
- Regeneration pro Abschuss, von Welle zu Welle weniger, im Finale keine.
- Finale: Schwarm aus kurzen Wörtern, dann DER KERN.
- Am Ende: WPM, Genauigkeit und beste Combo, damit du deinen Fortschritt siehst.
- Läuft im Browser auf PC, Tablet und Handy.

## Musik

Standard ist der offizielle Track „Mona Lisa Overdrive“ von Juno Reactor über den unsichtbar eingebetteten YouTube-Player (`src/game/youtube.ts`). Es wird keine Musikdatei gehostet. Treffer lassen ihn zurückspringen, leiser und langsamer werden.
Ist YouTube blockiert, läuft **SYSTEMSTURM**, ein per Code komponierter Track (`src/game/track.ts`).
Eigene Musik: lokal als `public/track.mp3` ablegen (in `.gitignore`) oder online einmal mit „ANDERE MUSIK“ wählen, der Browser speichert sie.

## Entwickeln

```
npm install
npm run dev
npm test
```
