# SIMULATION

Ein Tipp-Shooter in einer Stadt aus Code. Agenten kommen auf dich zu, du tippst ihre Wörter, um sie abzuschießen.
Je schneller du tippst, desto schneller rennst du: Straße, Gebäude, Himmel kopfüber, die Wand, und am Ende die Quelle.

- Wächter am Ende jeder Zone, danach ein Buchstaben-Tauchgang: tippe den fehlenden Buchstaben.
- Drohnen: Pfeiltasten-Quicktime.
- 25 % Glück bei Treffern: Zeitlupe, Leertaste hämmern.
- Regeneration pro Abschuss, von Welle zu Welle weniger, im Finale keine.
- Finale: Schwarm aus kurzen Wörtern, dann DER KERN.

## Musik

Standard ist der offizielle Track „Mona Lisa Overdrive“ von Juno Reactor über den eingebetteten YouTube-Player (unten rechts, `src/game/youtube.ts`). Es wird keine Musikdatei gehostet. Treffer lassen ihn zurückspringen, leiser und langsamer werden.
Ist YouTube blockiert, läuft **SYSTEMSTURM**, ein per Code komponierter Track (`src/game/track.ts`).
Eigene Musik: lokal als `public/track.mp3` ablegen (in `.gitignore`) oder online einmal mit „ANDERE MUSIK“ wählen, der Browser speichert sie.

## Entwickeln

```
npm install
npm run dev
npm test
```
