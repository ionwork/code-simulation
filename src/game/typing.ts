/** Typing shooter in the code city: agents carry a German word or sentence; typing it shoots them. */

export const TEXTS: string[][] = [
  // wave 1-2: single words
  [
    'code', 'kabel', 'signal', 'daten', 'licht', 'schatten', 'flucht', 'system', 'fehler', 'spiegel', 'bunker', 'telefon',
    'regen', 'beton', 'dach', 'strom', 'puls', 'echo', 'netz', 'zeile', 'ziffer', 'sprung', 'wolke', 'stille', 'tunnel',
    'raster', 'funke', 'kugel', 'gasse', 'jagd', 'ausgang', 'virus', 'quelle', 'nebel', 'hacker', 'impuls', 'ozean', 'uhr',
  ],
  // wave 3-4: two words
  [
    'grüner regen', 'kein ausweg', 'schneller laufen', 'flucht nach vorn', 'leere straße', 'kalter beton', 'weißes rauschen',
    'falsche welt', 'letzter anruf', 'offene leitung', 'zerbrochener spiegel', 'dunkle brille', 'zu spät', 'dreh dich um',
    'bleib in bewegung', 'alles ist code', 'nie stehen bleiben', 'hinter dir', 'tiefer fallen', 'ruhig atmen', 'volle deckung',
    'mehr tempo', 'jetzt springen', 'unter strom', 'polizei kommt', 'verbindung steht',
  ],
  // wave 5+: sentences
  [
    'Du bist nicht allein.', 'Das System sieht alles.', 'Lauf, solange du kannst.', 'Der Code lügt nie.',
    'Niemand entkommt dem Netz.', 'Wach endlich auf.', 'Sie sind überall.', 'Vertraue keinem Spiegel.',
    'Die Stadt ist ein Programm.', 'Jede Kugel kennt deinen Namen.', 'Kein Ausgang in Sicht.', 'Freiheit ist nur ein Gedanke.',
    'Glaub nicht, was du siehst.', 'Hör auf zu zögern.', 'Er weiß, wo du bist.', 'Unter der Haut ist nur Code.',
    'Mach dich bereit.', 'Ohne Angst nach vorne.', 'Taste für Taste zurück ins Licht.', 'Bleib schneller als die Kugeln.',
  ],
]

/** Chance that a bullet which would hit you opens the dodge window instead. */
export const DODGE_CHANCE = 0.25
/** Space presses needed in the dodge window. */
export const DODGE_PRESSES = 9
/** Kills per wave. */
export const WAVE_KILLS = 6
export const MAX_HP = 5

/** Stages: 0 street, 1 building, 2 sky, 3 wall, 4 the source (final). */
export const FINAL_STAGE = 4
export const tierFor = (stage: number) => [0, 1, 1, 2][Math.min(stage, 3)]!

/** HP back per kill: generous at first, less every stage, nothing in the final. */
export const REGEN = [1, 0.6, 0.35, 0.15, 0]
export const regenFor = (stage: number) => REGEN[Math.min(stage, REGEN.length - 1)]!

/** Final swarm: short words in rapid fire. Only a fast typist survives it. */
export const SHORT = [
  'ab', 'an', 'aus', 'bei', 'bin', 'bus', 'du', 'da', 'dir', 'er', 'es', 'eis', 'fix', 'fan', 'gut', 'geh', 'hey', 'hin',
  'ich', 'im', 'ist', 'ja', 'job', 'kuh', 'los', 'lag', 'mit', 'mal', 'man', 'neu', 'nie', 'nah', 'ob', 'oft', 'ohr',
  'pol', 'pur', 'rot', 'ruf', 'reh', 'so', 'sie', 'tag', 'tor', 'tun', 'um', 'und', 'uhr', 'vor', 'von', 'wo', 'wir',
  'was', 'zu', 'zug', 'zur',
]
export const FINAL_SWARM = 30

export function pickShort(takenFirst: ReadonlySet<string>, rand = Math.random) {
  const free = SHORT.filter((w) => !takenFirst.has(w[0]!))
  const list = free.length ? free : SHORT
  return list[Math.floor(rand() * list.length)]!
}

/** Drone quicktime: arrows to press, more of them and less time per arrow in later stages. */
export const ARROWS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const
export type Arrow = (typeof ARROWS)[number]
/** Arrows a drone wants: 3 in the first wave, one more every wave, 7 in the finale. */
export const droneSeq = (stage: number, rand = Math.random): Arrow[] =>
  Array.from({ length: 3 + Math.min(stage, 4) }, () => ARROWS[Math.floor(rand() * 4)]!)
/** Time per arrow in ms; it starts again after every correct one. */
export const droneWindow = (stage: number) => Math.max(1000, 1600 - stage * 150)

/**
 * Text for a new agent. Every living agent needs a different first letter, because the first
 * letter you type picks the target. Later waves still mix in easier texts now and then.
 */
export function pickText(wave: number, takenFirst: ReadonlySet<string>, rand = Math.random) {
  const t = tierFor(wave)
  const tier = t > 0 && rand() < 0.25 ? t - 1 : t
  const free = (s: string) => !takenFirst.has(s[0]!)
  const pool = TEXTS[tier]!.filter(free)
  const any = pool.length ? pool : TEXTS.flat().filter(free)
  const list = any.length ? any : TEXTS[tier]!
  return list[Math.floor(rand() * list.length)]!
}

/** The nearest living agent whose text starts with ch, or -1. */
export function findTarget(agents: readonly { text: string; z: number; alive: boolean }[], ch: string) {
  let best = -1
  agents.forEach((a, i) => {
    if (a.alive && a.text[0] === ch && (best < 0 || a.z < agents[best]!.z)) best = i
  })
  return best
}

export const wpm = (chars: number, ms: number) => (ms <= 0 ? 0 : Math.round(chars / 5 / (ms / 60000)))

export function rank(kills: number) {
  if (kills < 5) return 'Gelöscht'
  if (kills < 15) return 'Glitch'
  if (kills < 30) return 'Läufer'
  if (kills < 50) return 'Operator'
  return 'Du bist der Code'
}

/** World units per zone: street, building, sky, wall. Faster typing reaches the boss sooner. */
export const ZONE_LEN = 240

/** Run speed: typing speed drives it, waves and kill boosts add on top. */
export const runSpeed = (wpm: number, wave: number, boost: number) => Math.min(30, 5 + wpm * 0.11 + wave * 0.35 + boost)

/** A guardian at the end of every zone: each sentence typed is one hit. */
export const BOSS_TEXTS = [
  'Du kannst nicht gewinnen.',
  'Ich bin überall gleichzeitig.',
  'Diese Stadt gehört dem System.',
  'Jeder Ausgang ist eine Falle.',
  'Du bist nur eine Zeile Code.',
  'Ich lösche dich Zeichen für Zeichen.',
  'Niemand tippt schneller als ich.',
  'Hinter jedem Spiegel warte ich.',
  'Kein Fehler bleibt unbemerkt.',
  'Alles hier wurde für dich geschrieben.',
  'Gib auf und schlaf weiter.',
  'Vor mir gibt es kein Versteck.',
  'Mein Name ist Programm.',
  'Zurück in die Zelle mit dir.',
]

/** The last guardian: longer, meaner sentences. */
export const FINAL_TEXTS = [
  'Ich bin der Anfang und das Ende jeder Zeile.',
  'Jede deiner Tasten wurde von mir vorhergesehen.',
  'Du bist ein Fehler, den ich jetzt korrigiere.',
  'Diese Welt läuft weiter, auch ohne dich.',
  'Kein Mensch tippt schneller als die Maschine.',
  'Wenn du fällst, schreibe ich dich einfach neu.',
]

export function bossLines(count: number, rand = Math.random, source: readonly string[] = BOSS_TEXTS) {
  const pool = [...source]
  const out: string[] = []
  while (out.length < count && pool.length) out.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]!)
  return out
}

/** The row of letters between zones: one letter is missing and must be typed to pass. Never the first one, that is the letter you dived into. */
export function pickRow(rand = Math.random) {
  const words = TEXTS[0]!.filter((w) => w.length >= 5)
  const word = words[Math.floor(rand() * words.length)]!
  return { word, missing: 1 + Math.floor(rand() * (word.length - 1)) }
}
