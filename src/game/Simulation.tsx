import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  bossLines,
  DODGE_CHANCE,
  DODGE_PRESSES,
  droneSeq,
  droneWindow,
  findTarget,
  FINAL_STAGE,
  FINAL_SWARM,
  FINAL_TEXTS,
  MAX_HP,
  pickRow,
  pickShort,
  pickText,
  rank,
  regenFor,
  runSpeed,
  wpm,
  ZONE_LEN,
  type Arrow,
} from './typing'
import { createAudio, type GameAudio } from './sfx'
import { loadTrack, saveTrack } from './trackStore'
import { renderTrack } from './track'
import { createYouTubeTrack, OFFICIAL, type YouTubeTrack } from './youtube'

const GLYPHS = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ012345789Z:."=*+-<>|'
const glyph = () => GLYPHS[Math.floor(Math.random() * GLYPHS.length)]!
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const rand = (a: number, b: number) => a + Math.random() * (b - a)
/** Stable pseudo-random per world segment, so walls keep their look while they pass by. */
const hash = (n: number) => {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b)
  x ^= x >>> 13
  x = Math.imul(x, 0xc2b2ae35)
  return (x ^ (x >>> 16)) >>> 0
}
const GREEN = '#00ff66'
const MONO = '"Courier New", Courier, ui-monospace, monospace'
const KANA = '"MS Gothic", "Hiragino Kaku Gothic Pro", monospace'
/** Phones and tablets: lower canvas resolution, arrow buttons on screen. */
const TOUCH = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches

// World
const FAR = 70
const SPAWN_Z = 30
const STOP_Z = 3.4
const AGENT_H = 1.85
const DODGE_MS = 1700
const WALL_X = 2.4
const ROOM_H = 3
const SEG = 3
const ROOM_EVERY = 15
const DOOR = 0.85
const BOSS_SCALE = 2.3
const BOSS_STOP_Z = 7

/** Zones in running order. ground: how far below the eye the floor is; roll: camera roll. */
const ZONES = [
  { name: 'STRASSE', boss: 'WÄCHTER DER STRASSE', ground: 1.3, roll: 0, walls: 0 },
  { name: 'DURCHS GEBÄUDE', boss: 'WÄCHTER DER FLURE', ground: 1.3, roll: 0, walls: 1 },
  { name: 'HIMMEL · ALLES STEHT KOPF', boss: 'WÄCHTER DES HIMMELS', ground: 12, roll: Math.PI, walls: 0 },
  { name: 'DIE WAND IST DER BODEN', boss: 'WÄCHTER DER WAND', ground: 1.3, roll: -Math.PI / 2, walls: 0 },
  { name: 'DIE QUELLE', boss: 'DER KERN', ground: 1.3, roll: 0, walls: 1 },
] as const
const ARROW_GLYPH: Record<Arrow, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' }

/** Letter dive between zones, in ms: lift the letter, fall into it, turn to see the row, then wait for the missing letter. */
const DIVE_LIFT = 900
const DIVE_IN = 1700
const DIVE_TURN = 3000
/** Once the gap shows, this long to type the letter; after that it costs a life, and again every DIVE_REPEAT. */
const DIVE_GRACE = 3000
const DIVE_REPEAT = 2500
const DIVE_OUT = 700

/** A tile of glyphs: giant letters are filled with it, so every letter is made of letters. */
function makeTile() {
  const c = document.createElement('canvas')
  c.width = 120
  c.height = 120
  const g = c.getContext('2d')!
  g.fillStyle = '#012a10'
  g.fillRect(0, 0, 120, 120)
  g.font = `11px ${KANA}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  for (let y = 0; y < 10; y++)
    for (let x = 0; x < 10; x++) {
      g.fillStyle = Math.random() < 0.1 ? '#e0ffe8' : `rgba(0,${170 + Math.floor(Math.random() * 85)},80,${0.5 + Math.random() * 0.5})`
      g.fillText(glyph(), x * 12 + 6, y * 12 + 6)
    }
  return c
}
const SKY = 2

/**
 * Glyphs drawn once into a sheet: drawImage of a ready glyph costs a fraction of fillText, which looks up the font and
 * shapes the text on every call. One sheet per colour and size step (in device pixels), so a glyph is never scaled up
 * and at most halved: it looks the same as fillText. Glyphs bigger than the largest step still use fillText.
 */
const SHEET_CHARS = [...new Set(GLYPHS)]
const SHEET_STEPS = [28, 56, 112]
const sheets = new Map<string, { c: HTMLCanvasElement; px: number; cell: number }>()
function sheet(color: string, px: number) {
  const key = `${color}|${px}`
  let s = sheets.get(key)
  if (s) return s
  const cell = Math.ceil(px * 1.3)
  const c = document.createElement('canvas')
  c.width = 16 * cell
  c.height = Math.ceil(SHEET_CHARS.length / 16) * cell
  const g = c.getContext('2d')!
  g.font = `${px}px ${KANA}`
  g.textAlign = 'center'
  g.fillStyle = color
  SHEET_CHARS.forEach((ch, i) => g.fillText(ch, (i % 16) * cell + cell / 2, Math.floor(i / 16) * cell + px))
  sheets.set(key, (s = { c, px, cell }))
  return s
}
const SHEET_AT = new Map(SHEET_CHARS.map((ch, i) => [ch, i]))
/** Same as fillText(ch, x, y) with textAlign center, alphabetic baseline and a `size` px KANA font, in fillStyle `color`. */
function glyphAt(g: CanvasRenderingContext2D, color: string, ch: string, x: number, y: number, size: number, dpr: number) {
  const i = SHEET_AT.get(ch)
  const px = SHEET_STEPS.find((p) => p >= size * dpr)
  if (i === undefined || !px) {
    g.font = `${Math.round(size)}px ${KANA}`
    g.textAlign = 'center'
    g.fillStyle = color
    g.fillText(ch, x, y)
    return
  }
  const s = sheet(color, px)
  const k = size / px
  g.drawImage(s.c, (i % 16) * s.cell, Math.floor(i / 16) * s.cell, s.cell, s.cell, x - (s.cell * k) / 2, y - px * k, s.cell * k, s.cell * k)
}
const PALE = '#dcffe8'
const MINT = '#a8ffcc'

// ---------------------------------------------------------------------------------------------
// Sprites: towers and agents are shapes filled with glyphs.
// ---------------------------------------------------------------------------------------------

const CELL = 12
const FACE_W = 8
const FACE_H = 32

function paintCell(g: CanvasRenderingContext2D, x: number, y: number) {
  g.fillStyle = '#010d05'
  g.fillRect(x * CELL, y * CELL, CELL, CELL)
  const r = Math.random()
  if (r > 0.55) return
  g.fillStyle = r < 0.05 ? '#b8ffd0' : `rgba(0,${150 + Math.floor(Math.random() * 105)},70,${0.3 + Math.random() * 0.6})`
  g.fillText(glyph(), x * CELL + CELL / 2, y * CELL + CELL / 2 + 1)
}

function makeFace() {
  const c = document.createElement('canvas')
  c.width = FACE_W * CELL
  c.height = FACE_H * CELL
  const g = c.getContext('2d')!
  g.font = `${CELL - 1}px ${KANA}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  for (let y = 0; y < FACE_H; y++) for (let x = 0; x < FACE_W; x++) paintCell(g, x, y)
  return c
}

const SPR_W = 64
const SPR_H = 160
/** Walk frames 0-3, frame 4 is the aiming pose. */
/** The glow around a sprite, drawn once into a padded copy: a shadow blur on every draw is the most expensive thing a canvas does. */
function withGlow(spr: HTMLCanvasElement, pad: number, blur: number) {
  const c = document.createElement('canvas')
  c.width = spr.width + pad * 2
  c.height = spr.height + pad * 2
  const g = c.getContext('2d')!
  g.shadowColor = GREEN
  g.shadowBlur = blur
  g.drawImage(spr, pad, pad)
  return c
}
const GLOW_PAD = 16
const BOSS_PAD = 34

function makeAgent(frame: number) {
  const c = document.createElement('canvas')
  c.width = SPR_W
  c.height = SPR_H
  const g = c.getContext('2d')!
  const swing = frame === 4 ? 0 : Math.sin((frame / 4) * Math.PI * 2)
  const limb = (x: number, y: number, ang: number, w: number, len: number, foot = false) => {
    g.save()
    g.translate(x, y)
    g.rotate(ang)
    g.fillRect(-w / 2, 0, w, len)
    if (foot) g.fillRect(-w / 2, len - 6, w + 5, 7)
    g.restore()
  }
  g.fillStyle = '#fff'
  limb(26, 92, swing * 0.35, 12, 64, true)
  limb(38, 92, -swing * 0.35, 12, 64, true)
  g.beginPath()
  g.moveTo(13, 37)
  g.lineTo(51, 37)
  g.lineTo(47, 98)
  g.lineTo(17, 98)
  g.closePath()
  g.fill()
  limb(13, 39, -swing * 0.3, 10, 52)
  if (frame === 4) {
    // Gun arm forward: foreshortened, the hand with the pistol in front of the chest.
    limb(51, 39, 0.9, 10, 26)
    g.fillRect(28, 52, 16, 12)
  } else limb(51, 39, swing * 0.3, 10, 52)
  g.fillRect(27, 26, 10, 12)
  g.beginPath()
  g.ellipse(32, 16, 10, 13, 0, 0, Math.PI * 2)
  g.fill()
  // Fill the silhouette with code.
  g.globalCompositeOperation = 'source-in'
  g.fillStyle = '#004d1c'
  g.fillRect(0, 0, SPR_W, SPR_H)
  g.globalCompositeOperation = 'source-atop'
  g.font = `7px ${KANA}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  for (let y = 0; y < SPR_H; y += 7)
    for (let x = 0; x < SPR_W; x += 6) {
      g.fillStyle = Math.random() < 0.08 ? '#d8ffe4' : `rgba(0,${160 + Math.floor(Math.random() * 95)},80,${0.5 + Math.random() * 0.5})`
      g.fillText(glyph(), x + 3, y + 4)
    }
  // Details on top: sunglasses, shirt and tie, gun.
  g.globalCompositeOperation = 'source-over'
  g.fillStyle = '#000'
  g.fillRect(21, 12, 22, 6)
  g.fillStyle = '#d8ffe4'
  g.fillRect(24, 13, 4, 1.5)
  g.fillRect(36, 13, 4, 1.5)
  g.fillStyle = 'rgba(200,255,220,.85)'
  g.beginPath()
  g.moveTo(27, 37)
  g.lineTo(32, 52)
  g.lineTo(37, 37)
  g.closePath()
  g.fill()
  g.fillStyle = '#00140a'
  g.beginPath()
  g.moveTo(32, 40)
  g.lineTo(30, 60)
  g.lineTo(32, 66)
  g.lineTo(34, 60)
  g.closePath()
  g.fill()
  if (frame === 4) {
    g.fillStyle = '#000'
    g.fillRect(30, 54, 12, 7)
  }
  return c
}

// ---------------------------------------------------------------------------------------------
// Game state lives in a ref; the canvas loop owns it, React only shows the HUD.
// ---------------------------------------------------------------------------------------------

interface Agent {
  x: number
  z: number
  text: string
  typed: number
  speed: number
  state: 'spawn' | 'walk' | 'aim' | 'dead'
  t: number
  walk: number
  fireIn: number
  variant: number
  /** Jetpack agents hover at y (below the eye is positive) instead of standing on the floor. */
  fly: boolean
  y: number
  /** Last drawn screen position: chest, head and height in px. */
  sx: number
  sy: number
  hx: number
  hy: number
  sh: number
  /** Guardians carry more sentences: each one typed is a hit. */
  boss?: { lines: string[]; max: number }
}
/** A drone made of code: flies in between the agents and wants a quick arrow-key sequence. */
interface Drone {
  x: number
  y: number
  z: number
  state: 'in' | 'prompt' | 'fire' | 'dead'
  seq: Arrow[]
  idx: number
  until: number
  t: number
  sx: number
  sy: number
  sr: number
}
interface Dive {
  t0: number
  word: string
  missing: number
  /** Where the letter was plucked from: the guardian or a building. */
  sx: number
  sy: number
  solvedAt: number
  wrongAt: number
  /** Next time being too slow costs a life. */
  hurtAt: number
}
interface Bullet {
  x0: number
  y0: number
  z0: number
  xEnd: number
  p: number
  dodgeable: boolean
  dodged: boolean
}
interface Bit {
  x: number
  y: number
  vx: number
  vy: number
  ch: string
  life: number
}
interface Game {
  agents: Agent[]
  bullets: Bullet[]
  bits: Bit[]
  tracers: { x: number; y: number; t: number }[]
  target: number | null
  hp: number
  corruption: number
  hitFlash: number
  glitchUntil: number
  kills: number
  wave: number
  spawnIn: number
  correct: number
  errors: number
  combo: number
  best: number
  started: number
  dodge: { until: number; got: number } | null
  dodgeResult: { ok: boolean; at: number } | null
  dying: number
  keyTimes: number[]
  liveWpm: number
  speed: number
  boost: number
  speedTier: number
  dist: number
  zone: number
  breach: number
  breachGlyphs: string[]
  zoneDist: number
  bossOn: boolean
  bosses: number
  dive: Dive | null
  finalKills: number
  drone: Drone | null
  droneIn: number
  drones: number
  freezeUntil: number
  score: number
  popups: { x: number; y: number; text: string; t: number }[]
  rings: { x: number; y: number; t: number; big: boolean }[]
  won: number
}
const newGame = (): Game => ({
  agents: [],
  bullets: [],
  bits: [],
  tracers: [],
  target: null,
  hp: MAX_HP,
  corruption: 0,
  hitFlash: 0,
  glitchUntil: 0,
  kills: 0,
  wave: 0,
  spawnIn: 1.2,
  correct: 0,
  errors: 0,
  combo: 0,
  best: 0,
  started: performance.now(),
  dodge: null,
  dodgeResult: null,
  dying: 0,
  keyTimes: [],
  liveWpm: 0,
  speed: 4,
  boost: 0,
  speedTier: 0,
  dist: 0,
  zone: 0,
  breach: 0,
  breachGlyphs: [],
  zoneDist: 0,
  bossOn: false,
  bosses: 0,
  dive: null,
  finalKills: 0,
  drone: null,
  droneIn: 9,
  drones: 0,
  freezeUntil: 0,
  score: 0,
  popups: [],
  rings: [],
  won: 0,
})

type Phase = 'title' | 'play' | 'dying' | 'end' | 'win'

interface Hud {
  hp: number
  kills: number
  wave: number
  combo: number
  wpm: number
  speed: number
  dist: number
  zone: number
  dodge: { got: number; left: number } | null
  dodgeResult: boolean | null
  boss: { hp: number; max: number } | null
  dive: 'fly' | 'type' | null
  drone: { seq: Arrow[]; idx: number; left: number; total: number } | null
  score: number
  swarm: number | null
}

export function Simulation({ onExit }: { onExit?: () => void }) {
  const cityRef = useRef<HTMLCanvasElement>(null)
  const shakeRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const hudRef = useRef<HTMLDivElement>(null)
  const composing = useRef('')
  const input = useRef<HTMLInputElement>(null)
  const game = useRef<Game>(newGame())
  const phaseRef = useRef<Phase>('title')
  const [phase, setPhaseState] = useState<Phase>('title')
  const [hud, setHud] = useState<Hud>({
    hp: MAX_HP,
    kills: 0,
    wave: 0,
    combo: 0,
    wpm: 0,
    speed: 0,
    dist: 0,
    zone: 0,
    dodge: null,
    dodgeResult: null,
    boss: null,
    dive: null,
    drone: null,
    score: 0,
    swarm: null,
  })
  const [banner, setBanner] = useState<{ text: string; n: number } | null>(null)
  const [track, setTrack] = useState<{ name: string; url: string } | null>(null)
  const [final, setFinal] = useState({ kills: 0, wave: 0, wpm: 0, acc: 100, secs: 0, best: 0, dist: 0, bosses: 0, drones: 0, score: 0 })
  const audio = useRef<GameAudio | null>(null)
  const trackRef = useRef(track)
  const ytRef = useRef<YouTubeTrack | null>(null)
  trackRef.current = track

  const setPhase = useCallback((p: Phase) => {
    phaseRef.current = p
    setPhaseState(p)
  }, [])
  const say = useCallback((text: string) => setBanner((b) => ({ text, n: (b?.n ?? 0) + 1 })), [])

  /** Audio needs a click or key first (browser rule); from then on your track runs the whole time. */
  const wake = useCallback(() => {
    if (!audio.current) audio.current = createAudio()
    const a = audio.current
    a.resume()
    const t = trackRef.current
    if (t?.url === 'youtube' && ytRef.current) a.setYouTube(ytRef.current)
    else if (t && a.trackUrl() !== t.url) a.setTrack(t.url)
    a.play()
  }, [])

  const toTitle = useCallback(() => {
    audio.current?.droneOff()
    game.current = newGame()
    setBanner(null)
    setPhase('title')
  }, [setPhase])
  const exit = onExit ?? toTitle

  // Your track: the copy next to the game (only on your machine) wins, else the one saved in this browser, else the official one via YouTube.
  useEffect(() => {
    let alive = true
    void (async () => {
      const local = `${import.meta.env.BASE_URL}track.mp3`
      try {
        const r = await fetch(local, { method: 'HEAD' })
        if (r.ok && r.headers.get('content-type')?.startsWith('audio')) {
          if (alive) setTrack({ name: 'Mona Lisa Overdrive', url: local })
          return
        }
      } catch {
        // No local copy: fall through to the saved one.
      }
      const f = await loadTrack()
      if (f) {
        if (alive) setTrack({ name: f.name, url: URL.createObjectURL(f) })
        return
      }
      // Nothing of yours: the official track via YouTube; if YouTube is blocked, the game's own track composed in code.
      if (!alive) return
      ytRef.current = createYouTubeTrack(OFFICIAL.id, () => {
        ytRef.current?.destroy()
        ytRef.current = null
        void renderTrack().then((w) => alive && setTrack({ name: 'SYSTEMSTURM', url: URL.createObjectURL(w) }))
      })
      setTrack({ name: OFFICIAL.name, url: 'youtube' })
    })()
    return () => {
      alive = false
      ytRef.current?.destroy()
      ytRef.current = null
    }
  }, [])
  useEffect(() => {
    if (track && audio.current) wake()
  }, [track, wake])

  const arrowRef = useRef<(k: Arrow) => void>(() => {})
  const hitRef = useRef<(g: Game, now: number) => void>(() => {})
  const record = useCallback((g: Game, now: number) => {
    const ms = now - g.started
    setFinal({
      kills: g.kills,
      wave: g.zone + 1,
      wpm: wpm(g.correct, ms),
      acc: g.correct + g.errors ? Math.round((g.correct / (g.correct + g.errors)) * 100) : 100,
      secs: Math.round(ms / 1000),
      best: g.best,
      dist: Math.round(g.dist),
      bosses: g.bosses,
      drones: g.drones,
      score: g.score,
    })
  }, [])
  useEffect(() => {
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return exit()
      if (e.key in ARROW_GLYPH) {
        e.preventDefault()
        arrowRef.current(e.key as Arrow)
      }
    }
    window.addEventListener('keydown', key)
    window.addEventListener('pointerdown', wake)
    window.addEventListener('keydown', wake)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('pointerdown', wake)
      window.removeEventListener('keydown', wake)
      document.body.style.overflow = overflow
    }
  }, [exit, wake])
  useEffect(() => () => void audio.current?.ctx.close(), [])

  // Phones: the on-screen keyboard covers the bottom, so the game shrinks to the part you can still see.
  useEffect(() => {
    const vv = window.visualViewport
    const el = frameRef.current
    if (!vv || !el) return
    const fit = () => {
      el.style.top = `${vv.offsetTop}px`
      el.style.height = `${vv.height}px`
    }
    fit()
    vv.addEventListener('resize', fit)
    vv.addEventListener('scroll', fit)
    return () => {
      vv.removeEventListener('resize', fit)
      vv.removeEventListener('scroll', fit)
    }
  }, [])

  // ------------------------------------------------------------------------------------------
  // Main loop: world, agents, bullets, corruption.
  // ------------------------------------------------------------------------------------------
  useEffect(() => {
    const city = cityRef.current
    // The rain has its own canvas for its fading trails, but is drawn into the city at the end of every frame:
    // one canvas on screen instead of two blended by the browser.
    const rain = document.createElement('canvas')
    // Opaque: the city always covers the whole screen, so the browser never blends it with what is below.
    const g1 = city?.getContext('2d', { alpha: false })
    const g2 = rain.getContext('2d')
    if (!city || !g1 || !g2) return

    const faces = Array.from({ length: 6 }, makeFace)
    const agentSprites = Array.from({ length: 3 }, () => Array.from({ length: 5 }, (_, f) => makeAgent(f)))
    // Glow baked in once: agents with a soft glow, the guardian's ghost copies with a wide one.
    const agentGlow = agentSprites.map((row) => row.map((spr) => withGlow(spr, GLOW_PAD, 14)))
    const bossGlow = agentSprites.map((row) => row.map((spr) => withGlow(spr, BOSS_PAD, 34)))
    const towers = Array.from({ length: 48 }, (_, i) => tower(1 + (i * FAR) / 48, false))
    const clouds = Array.from({ length: 140 }, () => ({ x: rand(-26, 26), y: rand(-4, 10), z: rand(1, FAR), ch: glyph() }))
    const streaks = Array.from({ length: 160 }, () => ({ a: Math.random() * Math.PI * 2, r: Math.random(), v: 0.4 + Math.random() }))
    const streakBins = Array.from({ length: 11 }, () => [] as typeof streaks)
    const field = Array.from({ length: 170 }, () => ({ x: rand(-16, 22), y: rand(-7, 7), z: rand(-8, 14), ch: glyph() }))
    // Copy of the city for effects that redraw it onto itself. Drawing a canvas onto itself makes the browser
    // copy the whole screen for every single call; copying once into here and drawing from the copy costs one.
    const snap = document.createElement('canvas')
    const sg = snap.getContext('2d')!
    const snapshot = () => {
      sg.globalCompositeOperation = 'copy'
      sg.drawImage(city, 0, 0)
      return snap
    }
    // The glyph tiles flicker during the dive: a few made up front and cycled, instead of a new one every 120 ms.
    const patterns = Array.from({ length: 6 }, () => g1.createPattern(makeTile(), 'repeat')!)
    let pattern = patterns[0]!
    let tileAt = 0
    // Scan lines: one pattern fill instead of a few hundred thin rectangles.
    const scan = document.createElement('canvas')
    scan.width = 1
    scan.height = 4
    const scg = scan.getContext('2d')!
    scg.fillRect(0, 0, 1, 1)
    scg.globalAlpha = 0.5
    scg.fillRect(0, 1, 1, 1)
    const scanPattern = g1.createPattern(scan, 'repeat')!
    let bgCache: { h: number; fly: boolean; grad: CanvasGradient } | null = null
    let hudBottom = 60
    let vignette: HTMLCanvasElement | null = null
    let shake = ''
    const FS = 16
    let W = 0
    let H = 0
    let dpr = 1
    let cols: { acc: number; y: number; v: number; prev: string }[] = []
    const resize = () => {
      dpr = Math.min(TOUCH ? 1.25 : 1.5, window.devicePixelRatio || 1)
      W = window.visualViewport?.width ?? window.innerWidth
      H = window.visualViewport?.height ?? window.innerHeight
      for (const c of [city, rain, snap]) {
        c.width = Math.round(W * dpr)
        c.height = Math.round(H * dpr)
      }
      g1.setTransform(dpr, 0, 0, dpr, 0, 0)
      g2.setTransform(dpr, 0, 0, dpr, 0, 0)
      cols = Array.from({ length: Math.ceil(W / FS) }, () => ({ acc: 0, y: -Math.floor(Math.random() * 60), v: 10 + Math.random() * 16, prev: glyph() }))
    }
    resize()
    window.addEventListener('resize', resize)
    window.visualViewport?.addEventListener('resize', resize)

    const cam = { ground: 1.3, roll: 0, walls: 0 }
    let travel = 0
    let runPhase = 0
    let prev = performance.now()
    let hudAt = 0
    let raf = 0
    let lastFilter = ''

    const hit = (g: Game, now: number) => {
      g.hp -= 1
      g.hitFlash = 1
      g.glitchUntil = now + 650
      g.freezeUntil = now + 130
      g.combo = 0
      g.boost = 0
      audio.current?.hit()
      audio.current?.musicHit(g.hp <= 1)
      if (g.hp <= 0 && phaseRef.current === 'play') {
        g.dying = now
        g.target = null
        g.drone = null
        audio.current?.droneOff()
        audio.current?.death()
        setPhase('dying')
      }
    }
    hitRef.current = hit

    const frame = (now: number) => {
      const realDt = Math.min(0.05, (now - prev) / 1000)
      prev = now
      const g = game.current
      const phase = phaseRef.current
      // Lag: hits stop the world for a moment (hitstop), and the more broken it is, the more often at random.
      // Only the world stops: the screen keeps drawing, so the glitches never stutter.
      const frozen = phase === 'play' && now < g.freezeUntil
      if (phase === 'play' && !frozen && Math.random() < g.corruption * 0.02) g.freezeUntil = now + rand(40, 60 + g.corruption * 120)
      const playing = phase === 'play'
      const slow = frozen ? 0 : g.dodge ? 0.18 : 1
      const dt = realDt * slow
      const targetCorr = phase === 'title' || phase === 'win' ? 0 : phase === 'dying' || phase === 'end' ? 1 : clamp01(1 - g.hp / MAX_HP)
      g.corruption += (targetCorr - g.corruption) * Math.min(1, realDt * 3)
      g.hitFlash = Math.max(0, g.hitFlash - realDt * 2.5)
      const corr = g.corruption

      // ---- Speed: the faster you type, the faster you run ----
      g.boost = Math.max(0, g.boost - realDt * 1.2)
      const want = playing ? runSpeed(g.liveWpm, g.wave, g.boost) : phase === 'title' ? 4 : phase === 'dying' ? 0.6 : phase === 'win' ? 9 : 1.5
      g.speed += (want - g.speed) * Math.min(1, realDt * 1.5)
      const v = g.speed * slow
      travel += v * realDt
      if (playing) {
        g.dist += v * realDt
        const tier = g.speed > 24 ? 3 : g.speed > 18 ? 2 : g.speed > 12 ? 1 : 0
        if (tier > g.speedTier) say(['', 'SCHNELLER', 'NOCH SCHNELLER', 'LICHTGESCHWINDIGKEIT'][tier]!)
        g.speedTier = tier
        const final = g.zone === FINAL_STAGE
        if (!g.bossOn && !g.dive && !final) g.zoneDist += v * realDt
        const spawnBoss = (lines: string[]) => {
          const taken = new Set(g.agents.map((a) => a.text[0]!))
          const first = Math.max(0, lines.findIndex((l) => !taken.has(l[0]!)))
          const text = lines.splice(first, 1)[0]!
          g.bossOn = true
          g.agents.push({
            x: 0,
            z: 24,
            text,
            typed: 0,
            speed: 2.4,
            state: 'spawn',
            t: 0,
            walk: 0,
            fireIn: 0,
            variant: 0,
            fly: g.zone === SKY,
            y: 0.9,
            sx: 0,
            sy: 0,
            hx: 0,
            hy: 0,
            sh: 0,
            boss: { lines, max: lines.length + 1 },
          })
          g.glitchUntil = now + 500
          say(ZONES[g.zone]!.boss)
          audio.current?.boss()
        }
        // End of the zone: the guardian steps out of the code.
        if (!g.bossOn && !g.dive && !final && g.zoneDist >= ZONE_LEN) spawnBoss(bossLines(3 + Math.floor(g.zone / 2)))
        // Final: after the swarm comes the core itself.
        if (final && !g.bossOn && !g.won && g.finalKills >= FINAL_SWARM) spawnBoss(bossLines(6, Math.random, FINAL_TEXTS))
        // Too slow on the missing letter: the code bites, and again every DIVE_REPEAT until you type it.
        if (g.dive && !g.dive.solvedAt && now - g.dive.t0 > DIVE_TURN + DIVE_GRACE && now > g.dive.hurtAt) {
          g.dive.hurtAt = now + DIVE_REPEAT
          hit(g, now)
        }
        // The missing letter is typed: fall into it and come out in the next zone.
        if (g.dive && g.dive.solvedAt && now - g.dive.solvedAt > DIVE_OUT) {
          g.dive = null
          const zone = Math.min(FINAL_STAGE, g.zone + 1)
          g.zone = zone
          g.wave = zone
          g.zoneDist = 0
          g.spawnIn = 1.5
          g.droneIn = rand(5, 9)
          audio.current?.breach()
          g.breach = now
          g.breachGlyphs = Array.from({ length: 10 }, glyph)
          g.glitchUntil = now + 300
          say(zone === FINAL_STAGE ? 'FINALE · DIE QUELLE' : ZONES[zone]!.name)
          for (let k = 0; k < 110; k++) {
            const ang = Math.random() * Math.PI * 2
            const sp = rand(250, 1100)
            g.bits.push({ x: W / 2, y: H / 2, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, ch: glyph(), life: rand(0.5, 1.2) })
          }
          for (const a of g.agents) {
            a.fly = zone === SKY
            a.y = rand(0.1, 1.2)
            if (zone === 1) a.x = clamp(a.x, -1.4, 1.4)
          }
        }
      }

      // ---- Camera follows the zone: up into the sky, upside down, onto the wall ----
      const zt = ZONES[phase === 'title' ? 0 : g.zone]!
      cam.ground += (zt.ground - cam.ground) * Math.min(1, realDt * 1.1)
      cam.roll += (zt.roll - cam.roll) * Math.min(1, realDt * 1.3)
      cam.walls += (zt.walls - cam.walls) * Math.min(1, realDt * 2.5)
      const deathT = phase === 'dying' || phase === 'end' ? Math.min(4, (now - g.dying) / 1000) : 0
      const roll =
        cam.roll +
        (g.zone === SKY && playing ? Math.sin(now / 1400) * 0.2 : 0) +
        (g.zone === FINAL_STAGE && (playing || phase === 'dying') ? now / 2600 : 0) +
        deathT * deathT * 0.8
      const flying = clamp01((cam.ground - 2) / 6)

      // ---- Simulation step ----
      if (playing) {
        g.spawnIn -= dt
        const alive = g.agents.filter((a) => a.state !== 'dead')
        const final = g.zone === FINAL_STAGE
        const maxAlive = final ? (g.bossOn ? 5 : 8) : Math.min(6, 2 + g.zone)
        if (g.spawnIn <= 0 && alive.length < maxAlive && !g.dive && !g.won && (!g.bossOn || final)) {
          const taken = new Set(alive.map((a) => a.text[0]!))
          const span = g.zone === 1 || final ? 1.4 : g.zone === SKY ? 2.8 : 2.1
          audio.current?.spawn()
          g.agents.push({
            x: rand(-span, span),
            z: SPAWN_Z + rand(-3, 3),
            text: final ? pickShort(taken) : pickText(g.zone, taken),
            typed: 0,
            speed: final ? rand(3, 3.8) : 1.7 + g.zone * 0.35 + rand(-0.2, 0.3),
            state: 'spawn',
            t: 0,
            walk: Math.random(),
            fireIn: 0,
            variant: Math.floor(Math.random() * 3),
            fly: g.zone === SKY,
            y: rand(0.1, 1.2),
            sx: 0,
            sy: 0,
            hx: 0,
            hy: 0,
            sh: 0,
          })
          g.spawnIn = final ? (g.bossOn ? 2.2 : 0.55) + rand(0, 0.25) : Math.max(1.1, 3.4 - g.zone * 0.45) + rand(0, 1)
        }
        for (const a of g.agents) {
          a.t += dt
          if (a.state === 'spawn' && a.t > 1.1) {
            a.state = 'walk'
            a.t = 0
          } else if (a.state === 'walk') {
            a.z -= a.speed * dt
            a.walk += dt * (1.2 + a.speed * 0.4)
            if (a.z <= (a.boss ? BOSS_STOP_Z : STOP_Z)) {
              a.state = 'aim'
              a.fireIn = a.boss ? 1.6 : 1.1
            }
          } else if (a.state === 'aim') {
            a.fireIn -= dt
            if (a.fireIn <= 0) {
              // 25 % luck: time slows down and you get a chance to dodge.
              const lucky = !!g.dodge || Math.random() < DODGE_CHANCE
              if (lucky && !g.dodge) {
                g.dodge = { until: now + DODGE_MS, got: 0 }
                audio.current?.slowmo()
              }
              const feet = a.fly ? a.y : cam.ground
              const scale = a.boss ? BOSS_SCALE : 1
              g.bullets.push({ x0: a.x + 0.12 * scale, y0: feet - AGENT_H * scale * 0.62, z0: a.z, xEnd: rand(-0.35, 0.35), p: 0, dodgeable: lucky, dodged: false })
              a.fireIn = a.boss ? (final ? 1.5 : Math.max(1.8, 3 - g.zone * 0.25)) : Math.max(1.3, 2.8 - g.zone * 0.3)
            }
          }
        }
        // Dodge window: enough space presses in time, or the bullets land.
        if (g.dodge) {
          if (g.dodge.got >= DODGE_PRESSES) {
            for (const b of g.bullets) if (b.dodgeable) b.dodged = true
            g.dodge = null
            g.dodgeResult = { ok: true, at: now }
            audio.current?.dodged()
          } else if (now > g.dodge.until) {
            for (const b of g.bullets) b.dodgeable = false
            g.dodge = null
            g.dodgeResult = { ok: false, at: now }
          }
        }
        for (const b of g.bullets) {
          // Regular bullets take 0.9 s; dodgeable ones are timed to land as the window closes.
          b.p += b.dodgeable && !b.dodged ? realDt / (DODGE_MS / 1000) : dt / 0.9
          if (b.p >= 1 && !b.dodged) hit(g, now)
        }
        g.bullets = g.bullets.filter((b) => b.p < (b.dodged ? 1.4 : 1))

        // ---- Drone: flies in between the agents and wants a quick arrow sequence ----
        if (!g.drone && !g.dive && !g.won && (!g.bossOn || final)) {
          g.droneIn -= dt
          if (g.droneIn <= 0) {
            g.drone = { x: rand(-1.5, 1.5), y: rand(-1.1, -0.4), z: 28, state: 'in', seq: droneSeq(g.zone), idx: 0, until: 0, t: 0, sx: 0, sy: 0, sr: 0 }
            g.droneIn = rand(10, 16) - g.zone * 1.2
            audio.current?.droneOn()
          }
        }
        const dr = g.drone
        if (dr) {
          dr.t += dt
          if (dr.state === 'in') {
            dr.z -= 10 * dt
            if (dr.z <= 5) {
              dr.z = 5
              dr.state = 'prompt'
              dr.until = now + droneWindow(g.zone) / slow
              audio.current?.beep()
            }
          } else if (dr.state === 'prompt' && now > dr.until) {
            dr.state = 'fire'
            dr.t = 0
            audio.current?.droneOff()
            audio.current?.laser()
            hit(g, now)
          } else if ((dr.state === 'fire' && dr.t > 0.4) || dr.state === 'dead') g.drone = null
        }
      }
      if (phase === 'dying' && now - g.dying > 2600) {
        record(g, now)
        setPhase('end')
      }
      // ---- Projection ----
      const speedK = clamp01((g.speed - 5) / 20)
      const bt = g.breach ? clamp01((now - g.breach) / 900) : 1
      const punch = bt < 1 ? Math.sin(bt * Math.PI) : 0
      const fl = (Math.min(H * 0.9, W * 0.8) / (1 + speedK * 0.5)) * (1 - punch * 0.55)
      runPhase += realDt * (4 + g.speed * 0.6) * slow
      const bob = (phase === 'play' ? 7 : 2) * (1 - flying * 0.7)
      const cx = W / 2 + Math.sin(runPhase / 2) * 4
      const cy = H * 0.42 + Math.abs(Math.sin(runPhase)) * bob
      const sx = (x: number, z: number) => cx + (x * fl) / z
      const sy = (y: number, z: number) => cy + (y * fl) / z
      const rc = Math.cos(roll)
      const rs = Math.sin(roll)
      const rot = (x: number, y: number): [number, number] => [W / 2 + (x - W / 2) * rc - (y - H / 2) * rs, H / 2 + (x - W / 2) * rs + (y - H / 2) * rc]
      const ground = cam.ground

      if (!bgCache || bgCache.h !== H || bgCache.fly !== flying > 0.5) {
        const grad = g1.createLinearGradient(0, 0, 0, H)
        grad.addColorStop(0, '#000')
        grad.addColorStop(1, flying > 0.5 ? '#000a04' : '#001407')
        bgCache = { h: H, fly: flying > 0.5, grad }
      }
      g1.fillStyle = bgCache.grad
      // Fast or broken: the last frame smears into the next one.
      g1.globalAlpha = phase === 'play' ? 1 - Math.min(0.55, Math.max(0, speedK - 0.45) + corr * 0.3) : 1
      g1.fillRect(0, 0, W, H)
      g1.globalAlpha = 1

      // Everything in the world is drawn through the rolled camera.
      g1.save()
      g1.translate(W / 2, H / 2)
      g1.rotate(roll)
      g1.translate(-W / 2, -H / 2)

      g1.lineWidth = 1
      const span = Math.max(W, H)
      for (let k = 0; k < 36; k++) {
        const z = 1 + k * 2 - (travel % 2)
        if (z < 0.6) continue
        g1.strokeStyle = `rgba(0,255,102,${0.18 * (1 - z / 72)})`
        g1.beginPath()
        g1.moveTo(-span, sy(ground, z))
        g1.lineTo(W + span, sy(ground, z))
        g1.stroke()
      }
      g1.strokeStyle = 'rgba(0,255,102,.07)'
      g1.beginPath()
      for (let x = -12; x <= 12; x += 2) {
        g1.moveTo(sx(x, 0.6), sy(ground, 0.6))
        g1.lineTo(sx(x, FAR), sy(ground, FAR))
      }
      g1.stroke()

      // Glyph clouds: you fly through them in the sky.
      if (flying > 0.02) {
        g1.textAlign = 'center'
        for (const c of clouds) {
          c.z -= v * realDt
          if (c.z < 0.5) {
            c.z += FAR
            c.x = rand(-26, 26)
            c.ch = glyph()
          }
          const size = Math.min(60, (0.35 * fl) / c.z)
          if (size < 4) continue
          g1.globalAlpha = flying * clamp01(1 - c.z / FAR) * 0.8
          glyphAt(g1, MINT, c.ch, sx(c.x, c.z), sy(c.y, c.z), size, dpr)
        }
        g1.globalAlpha = 1
      }

      for (const t of towers) {
        t.z -= v * realDt
        if (t.z + t.d < 0.35) Object.assign(t, tower(t.z + FAR, g.zone === SKY))
      }
      towers.sort((a, b) => b.z - a.z)
      for (const t of towers) {
        if (t.z < 0.35) continue
        const z0 = t.z
        const z1 = t.z + t.d
        const fog = clamp01(1 - z0 / FAR)
        g1.globalAlpha = fog * fog
        const inner = t.x > 0 ? t.x - t.hw : t.x + t.hw
        const outer = t.x > 0 ? t.x + t.hw : t.x - t.hw
        g1.fillStyle = '#021a0b'
        g1.strokeStyle = 'rgba(0,255,102,.4)'
        g1.beginPath()
        g1.moveTo(sx(inner, z0), sy(ground - t.h, z0))
        g1.lineTo(sx(inner, z1), sy(ground - t.h, z1))
        g1.lineTo(sx(inner, z1), sy(ground, z1))
        g1.lineTo(sx(inner, z0), sy(ground, z0))
        g1.closePath()
        g1.fill()
        g1.stroke()
        // Roof, seen from above in the sky.
        if (flying > 0.1) {
          g1.fillStyle = '#03260f'
          g1.beginPath()
          g1.moveTo(sx(inner, z0), sy(ground - t.h, z0))
          g1.lineTo(sx(outer, z0), sy(ground - t.h, z0))
          g1.lineTo(sx(outer, z1), sy(ground - t.h, z1))
          g1.lineTo(sx(inner, z1), sy(ground - t.h, z1))
          g1.closePath()
          g1.fill()
          g1.stroke()
        }
        const l = sx(Math.min(inner, outer), z0)
        const r = sx(Math.max(inner, outer), z0)
        const top = sy(ground - t.h, z0)
        const bot = sy(ground, z0)
        g1.drawImage(faces[t.face]!, l, top, r - l, bot - top)
        g1.strokeStyle = 'rgba(140,255,180,.55)'
        g1.strokeRect(l, top, r - l, bot - top)
        g1.globalAlpha = 1
      }

      // ---- Inside a building: corridor walls, windows, rooms with doors ----
      const list: { z: number; draw: () => void }[] = []
      const wa = cam.walls
      if (wa > 0.02) {
        const ceil = ground - ROOM_H
        const ZN = 0.45
        const ZF = 60
        const quad = (pts: [number, number, number][]) => {
          g1.beginPath()
          pts.forEach(([x, y, z], i) => (i ? g1.lineTo(sx(x, z), sy(y, z)) : g1.moveTo(sx(x, z), sy(y, z))))
          g1.closePath()
        }
        g1.globalAlpha = wa
        g1.fillStyle = '#020f07'
        for (const side of [-1, 1]) {
          quad([
            [side * WALL_X, ceil, ZN],
            [side * WALL_X, ceil, ZF],
            [side * WALL_X, ground, ZF],
            [side * WALL_X, ground, ZN],
          ])
          g1.fill()
        }
        g1.fillStyle = '#010a04'
        quad([
          [-WALL_X, ceil, ZN],
          [WALL_X, ceil, ZN],
          [WALL_X, ceil, ZF],
          [-WALL_X, ceil, ZF],
        ])
        g1.fill()
        g1.textAlign = 'center'
        const off = travel % SEG
        for (let k = 0; k < 20; k++) {
          const z = k * SEG + (SEG - off)
          if (z < ZN || z > ZF) continue
          const id = Math.round((travel + z) / SEG)
          const fog = clamp01(1 - z / ZF)
          g1.globalAlpha = wa * fog
          g1.strokeStyle = 'rgba(0,255,102,.45)'
          quad([
            [-WALL_X, ceil, z],
            [WALL_X, ceil, z],
            [WALL_X, ground, z],
            [-WALL_X, ground, z],
          ])
          g1.stroke()
          // Windows with the code rain outside, flickering ceiling lights.
          if (hash(id) % 3 === 0) {
            const side = hash(id + 9) % 2 ? 1 : -1
            g1.fillStyle = `rgba(120,255,170,${0.1 + (hash(id + Math.floor(now / 90)) % 10) / 100})`
            quad([
              [side * WALL_X, ground - 2.3, z + 0.4],
              [side * WALL_X, ground - 2.3, z + 2],
              [side * WALL_X, ground - 0.9, z + 2],
              [side * WALL_X, ground - 0.9, z + 0.4],
            ])
            g1.fill()
            g1.stroke()
          }
          if (hash(id + 3) % 4 === 0 && hash(id + Math.floor(now / 120)) % 6) {
            g1.fillStyle = 'rgba(210,255,225,.55)'
            quad([
              [-0.5, ceil, z + 1],
              [0.5, ceil, z + 1],
              [0.5, ceil, z + 1.6],
              [-0.5, ceil, z + 1.6],
            ])
            g1.fill()
          }
          // Code written on the walls.
          g1.globalAlpha = wa * fog * 0.55
          for (let j = 0; j < 4; j++) {
            const zz = z + ((hash(id * 13 + j) % 100) / 100) * SEG
            const yy = ceil + 0.4 + ((hash(id * 7 + j) % 100) / 100) * (ROOM_H - 0.8)
            const side = j % 2 ? 1 : -1
            const size = Math.min(60, (0.3 * fl) / zz)
            if (size < 4) continue
            glyphAt(g1, GREEN, GLYPHS[(hash(id * 31 + j) + Math.floor(now / 400)) % GLYPHS.length]!, sx(side * WALL_X * 0.97, zz), sy(yy, zz), size, dpr)
          }
        }
        // Room walls with a door you run through.
        const roomOff = travel % ROOM_EVERY
        for (let k = 0; k < 4; k++) {
          const z = k * ROOM_EVERY + (ROOM_EVERY - roomOff)
          if (z < ZN || z > ZF) continue
          const id = Math.round((travel + z) / ROOM_EVERY)
          list.push({
            z,
            draw: () => {
              g1.globalAlpha = wa * clamp01(1.2 - z / ZF)
              const face = faces[id % faces.length]!
              const doorTop = ground - 2.2
              for (const [x0, y0, x1, y1] of [
                [-WALL_X, ceil, -DOOR, ground],
                [DOOR, ceil, WALL_X, ground],
                [-DOOR, ceil, DOOR, doorTop],
              ] as const) {
                g1.drawImage(face, sx(x0, z), sy(y0, z), sx(x1, z) - sx(x0, z), sy(y1, z) - sy(y0, z))
              }
              const dx = sx(-DOOR, z)
              const dy = sy(doorTop, z)
              const dw = sx(DOOR, z) - dx
              const dh = sy(ground, z) - dy
              // Glow as wide soft strokes under the frame: looks like a blur, costs a line.
              g1.strokeStyle = 'rgba(0,255,102,.16)'
              g1.lineWidth = 12
              g1.strokeRect(dx, dy, dw, dh)
              g1.strokeStyle = 'rgba(0,255,102,.3)'
              g1.lineWidth = 6
              g1.strokeRect(dx, dy, dw, dh)
              g1.strokeStyle = '#b8ffd0'
              g1.lineWidth = 2
              g1.strokeRect(dx, dy, dw, dh)
              g1.lineWidth = 1
              g1.globalAlpha = 1
            },
          })
        }
        g1.globalAlpha = 1
      }

      // ---- Agents ----
      g.agents.forEach((a) => {
        if (a.state === 'dead') return
        list.push({
          z: a.z,
          draw: () => {
            const feet = a.fly ? a.y + Math.sin(now / 380 + a.walk * 3) * 0.12 : ground
            const h = (AGENT_H * (a.boss ? BOSS_SCALE : 1) * fl) / a.z
            const w = h * 0.4
            const x = sx(a.x, a.z) - w / 2
            const y = sy(feet, a.z) - h
            ;[a.sx, a.sy] = rot(x + w / 2, y + h * 0.35)
            ;[a.hx, a.hy] = rot(x + w / 2, y)
            a.sh = h
            const pose = a.state === 'aim' ? 4 : a.fly ? 0 : Math.floor(a.walk * 4) % 4
            const vi = (a.variant + Math.floor(now / 180)) % 3
            const spr = agentGlow[vi]![pose]!
            const k = w / SPR_W
            const pad = GLOW_PAD * k
            g1.globalAlpha = clamp01(1.25 - a.z / FAR)
            if (a.fly) {
              // Jetpack: two thrusters behind the shoulders, flames of code below.
              g1.fillStyle = '#0b3318'
              g1.fillRect(x + w * 0.04, y + h * 0.24, w * 0.18, h * 0.26)
              g1.fillRect(x + w * 0.78, y + h * 0.24, w * 0.18, h * 0.26)
              for (const nx of [x + w * 0.13, x + w * 0.87]) {
                const ny = y + h * 0.5
                const len = h * rand(0.3, 0.5)
                const fg = g1.createLinearGradient(nx, ny, nx, ny + len)
                fg.addColorStop(0, '#ffffff')
                fg.addColorStop(0.3, 'rgba(140,255,190,.85)')
                fg.addColorStop(1, 'rgba(0,255,102,0)')
                g1.fillStyle = fg
                g1.beginPath()
                g1.moveTo(nx - w * 0.09, ny)
                g1.lineTo(nx + w * 0.09, ny)
                g1.lineTo(nx, ny + len)
                g1.closePath()
                g1.fill()
              }
            }
            if (a.state === 'spawn') {
              // Materialise top-down out of the rain, with a bright scan line.
              const p = clamp01(a.t / 1.1)
              g1.drawImage(spr, 0, 0, SPR_W + GLOW_PAD * 2, GLOW_PAD + SPR_H * p, x - pad, y - pad, w + pad * 2, pad + h * p)
              g1.fillStyle = PALE
              g1.fillRect(x - 4, y + h * p - 1, w + 8, 2)
              for (let n = 0; n < 6; n++) glyphAt(g1, PALE, glyph(), x + Math.random() * w, y + h * p + Math.random() * h * (1 - p), 12, dpr)
            } else {
              if (a.boss) {
                // The guardian never quite holds still: ghost copies tear off to the sides.
                const ghost = bossGlow[vi]![pose]!
                const bp = BOSS_PAD * k
                g1.globalAlpha = 0.35
                const j = Math.sin(now / 90) * w * 0.12
                g1.drawImage(ghost, x - j - w * 0.06 - bp, y - bp, w + bp * 2, h + bp * 2)
                g1.drawImage(ghost, x + j + w * 0.06 - bp, y + Math.cos(now / 120) * h * 0.02 - bp, w + bp * 2, h + bp * 2)
                g1.globalAlpha = 1
              }
              g1.drawImage(spr, x - pad, y - pad, w + pad * 2, h + pad * 2)
            }
            g1.globalAlpha = 1
            if (a.state === 'aim' && a.fireIn < 0.45 && Math.floor(now / 70) % 2) {
              g1.fillStyle = '#ffffff'
              g1.beginPath()
              g1.arc(x + w * 0.55, y + h * 0.36, Math.max(2, w * 0.08), 0, Math.PI * 2)
              g1.fill()
            }
          },
        })
      })
      const drn = g.drone
      if (drn && drn.state !== 'dead') {
        list.push({
          z: drn.z,
          draw: () => {
            const bobY = drn.y + Math.sin(now / 260) * 0.08
            const px = sx(drn.x, drn.z)
            const py = sy(bobY, drn.z)
            const r = (0.34 * fl) / drn.z
            ;[drn.sx, drn.sy] = rot(px, py)
            drn.sr = r
            // Rotor rings spinning around a ball of code, one burning eye.
            // Glow as a soft gradient behind the ball and wide faint strokes under the rings: no shadow blur.
            const halo = g1.createRadialGradient(px, py, r * 0.8, px, py, r + 18)
            halo.addColorStop(0, 'rgba(0,255,102,.55)')
            halo.addColorStop(1, 'rgba(0,255,102,0)')
            g1.fillStyle = halo
            g1.fillRect(px - r - 18, py - r - 18, (r + 18) * 2, (r + 18) * 2)
            const lw = Math.max(1, r / 14)
            for (const [wd, col] of [
              [lw + 10, 'rgba(0,255,102,.14)'],
              [lw + 4, 'rgba(0,255,102,.3)'],
              [lw, '#b8ffd0'],
            ] as const) {
              g1.strokeStyle = col
              g1.lineWidth = wd
              g1.beginPath()
              for (const k of [0, 1]) {
                const rot0 = Math.sin(now / 300 + k * 2) * 0.25
                const a0 = now / 60 + k * 3
                g1.moveTo(px + Math.cos(rot0) * Math.cos(a0) * r * 2.1 - Math.sin(rot0) * Math.sin(a0) * r * 0.32, py - r * 0.15 + Math.sin(rot0) * Math.cos(a0) * r * 2.1 + Math.cos(rot0) * Math.sin(a0) * r * 0.32)
                g1.ellipse(px, py - r * 0.15, r * 2.1, r * 0.32, rot0, a0, a0 + Math.PI * 1.4)
              }
              g1.stroke()
            }
            pattern.setTransform(new DOMMatrix().translateSelf(px, py).scaleSelf(Math.max(0.2, r / 70)))
            g1.fillStyle = pattern
            g1.beginPath()
            g1.arc(px, py, r, 0, Math.PI * 2)
            g1.fill()
            g1.stroke()
            const blink = drn.state === 'prompt' ? Math.floor(now / 90) % 2 : 1
            const ex = px
            const ey = py + r * 0.1
            const er = r * 0.28
            const eye = g1.createRadialGradient(ex, ey, er * 0.9, ex, ey, er + 26)
            eye.addColorStop(0, 'rgba(255,255,255,.75)')
            eye.addColorStop(1, 'rgba(255,255,255,0)')
            g1.fillStyle = eye
            g1.fillRect(ex - er - 26, ey - er - 26, (er + 26) * 2, (er + 26) * 2)
            g1.fillStyle = blink ? '#ffffff' : '#00ff66'
            g1.beginPath()
            g1.arc(ex, ey, er, 0, Math.PI * 2)
            g1.fill()
          },
        })
      }
      list.sort((a, b) => b.z - a.z).forEach((d) => d.draw())

      // Bullets: rippling in slow motion, bending away when dodged.
      for (const b of g.bullets) {
        const p = Math.min(b.p, 1.4)
        const z = Math.max(0.35, b.z0 + (0.35 - b.z0) * Math.min(p, 1))
        let x = b.x0 + (b.xEnd - b.x0) * Math.min(p, 1)
        if (b.dodged) x += (p - 0.6) * (p - 0.6) * 6 * Math.sign(b.xEnd || 1)
        const y = b.y0 + (0.15 - b.y0) * Math.min(p, 1)
        const px = sx(x, z)
        const py = sy(y, z)
        const r = Math.min(40, Math.max(2, (0.03 * fl) / z))
        if (g.dodge || b.dodged) {
          for (let k = 1; k <= 4; k++) {
            g1.strokeStyle = `rgba(200,255,220,${0.35 / k})`
            g1.lineWidth = 1.5
            g1.beginPath()
            g1.ellipse(px, py, r * (1 + k * 0.9), r * (1 + k * 0.9) * 0.8, 0, 0, Math.PI * 2)
            g1.stroke()
          }
        }
        const halo = g1.createRadialGradient(px, py, r * 0.9, px, py, r + 14)
        halo.addColorStop(0, 'rgba(255,255,255,.8)')
        halo.addColorStop(1, 'rgba(255,255,255,0)')
        g1.fillStyle = halo
        g1.fillRect(px - r - 14, py - r - 14, (r + 14) * 2, (r + 14) * 2)
        g1.fillStyle = '#ffffff'
        g1.beginPath()
        g1.arc(px, py, r, 0, Math.PI * 2)
        g1.fill()
      }
      g1.restore()

      // Colour split that grows with speed and damage.
      const split = speedK * 6 + corr * 7
      if (split > 1.5 && phase !== 'title') {
        g1.globalCompositeOperation = 'lighter'
        g1.globalAlpha = 0.12
        const copy = snapshot()
        g1.drawImage(copy, split, 0, W, H)
        g1.drawImage(copy, -split, 0, W, H)
        g1.globalCompositeOperation = 'source-over'
        g1.globalAlpha = 1
      }

      // ---- Screen space: labels stay upright and readable, whatever the camera does ----
      g1.textAlign = 'start'
      g.agents.forEach((a, i) => {
        if (a.state !== 'walk' && a.state !== 'aim') return
        const targeted = g.target === i
        // The guardian's sentence is long: it sits large above the HUD instead of over its head.
        const size = a.boss
          ? Math.round(Math.min(34, Math.max(16, (W - 60) / (a.text.length * 0.62))))
          : Math.round(Math.min(26, Math.max(14, 12 + 34 / a.z)))
        g1.font = `bold ${size}px ${MONO}`
        const done = a.text.slice(0, a.typed)
        const next = a.text[a.typed] ?? ''
        // Corruption scrambles a letter for a frame, more often the worse it gets.
        const rest0 = a.text.slice(a.typed + 1)
        const rest = corr > 0.2 && Math.random() < corr * 0.06 ? rest0.replace(/./, glyph()) : rest0
        const tw = g1.measureText(a.text).width
        let lx: number
        let ly: number
        if (a.boss) {
          lx = (W - tw) / 2
          ly = H - 96
        } else {
          // Beyond the head, whichever way the camera has turned the agent.
          const dl = Math.hypot(a.hx - a.sx, a.hy - a.sy) || 1
          lx = clamp(a.hx + ((a.hx - a.sx) / dl) * size * 1.2 - tw / 2, 10, W - tw - 10)
          ly = clamp(a.hy + ((a.hy - a.sy) / dl) * size * 1.2 + size * 0.35, size + 10, H - 70)
        }
        g1.globalAlpha = a.boss ? 1 : clamp01(1.4 - a.z / 26)
        g1.fillStyle = 'rgba(0,0,0,.82)'
        g1.strokeStyle = targeted || a.boss ? '#ffffff' : 'rgba(0,255,102,.55)'
        g1.lineWidth = targeted ? 2 : 1
        g1.beginPath()
        g1.roundRect(lx - 10, ly - size, tw + 20, size * 1.5, 6)
        g1.fill()
        g1.stroke()
        g1.textBaseline = 'alphabetic'
        const wDone = g1.measureText(done).width
        const wNext = g1.measureText(next).width
        // Typed part fades back, the letter you need next sits in a bright box, the rest waits in white.
        g1.fillStyle = 'rgba(0,255,102,.45)'
        g1.fillText(done, lx, ly)
        const blink = targeted ? 0.75 + Math.sin(now / 90) * 0.25 : 0.55
        g1.fillStyle = targeted ? `rgba(220,255,232,${blink})` : 'rgba(0,255,102,.35)'
        g1.shadowColor = GREEN
        g1.shadowBlur = targeted ? 16 : 0
        g1.fillRect(lx + wDone - 1, ly - size * 0.85, wNext + 2, size * 1.1)
        g1.shadowBlur = 0
        g1.fillStyle = targeted ? '#000' : '#ffffff'
        g1.fillText(next, lx + wDone, ly)
        if (targeted) {
          g1.fillStyle = '#ffffff'
          g1.fillRect(lx + wDone - 1, ly + size * 0.3, wNext + 2, 3)
        }
        g1.fillStyle = targeted ? '#ffffff' : '#c8ffd8'
        g1.fillText(rest, lx + wDone + wNext, ly)
        g1.globalAlpha = 1
        if (targeted) {
          const rr = Math.max(14, a.sh * 0.28)
          g1.strokeStyle = '#ffffff'
          g1.lineWidth = 1.5
          g1.beginPath()
          g1.arc(a.sx, a.sy, rr, 0, Math.PI * 2)
          g1.moveTo(a.sx - rr - 6, a.sy)
          g1.lineTo(a.sx - rr + 6, a.sy)
          g1.moveTo(a.sx + rr - 6, a.sy)
          g1.lineTo(a.sx + rr + 6, a.sy)
          g1.stroke()
        }
      })
      const face = faces[Math.floor(Math.random() * faces.length)]!
      const fg = face.getContext('2d')!
      for (let i = 0; i < 8; i++) paintCell(fg, Math.floor(Math.random() * FACE_W), Math.floor(Math.random() * FACE_H))

      // Glyph shards of destroyed agents and broken walls.
      for (const b of g.bits) {
        b.x += b.vx * realDt
        b.y += b.vy * realDt
        b.vy += 500 * realDt
        b.life -= realDt
        g1.globalAlpha = clamp01(b.life)
        glyphAt(g1, MINT, b.ch, b.x + 7, b.y, 14, dpr)
      }
      g1.globalAlpha = 1
      g.bits = g.bits.filter((b) => b.life > 0)

      // Drone: arrows to press, a timer ring, and the laser when you miss.
      if (drn) {
        if (drn.state === 'prompt') {
          const left = clamp01((drn.until - now) / droneWindow(g.zone))
          g1.strokeStyle = left < 0.3 ? '#ffffff' : '#00ff66'
          g1.lineWidth = 4
          g1.beginPath()
          g1.arc(drn.sx, drn.sy, drn.sr * 2.4, -Math.PI / 2, -Math.PI / 2 + left * Math.PI * 2)
          g1.stroke()
          // Up to 7 arrows: they shrink until the whole row fits the screen, phones included.
          const size = Math.max(26, Math.min(64, W / 14, (W - 32) / (drn.seq.length * 1.25)))
          g1.font = `900 ${size}px ${MONO}`
          g1.textAlign = 'center'
          g1.textBaseline = 'middle'
          const gap = size * 1.25
          const x0 = clamp(drn.sx - ((drn.seq.length - 1) * gap) / 2, size, W - size - (drn.seq.length - 1) * gap)
          // Never over the HUD top left (on phones it spans the width): the row starts below it.
          const y0 = clamp(drn.sy - drn.sr * 2.4 - size, hudBottom + size * 0.6 + 8, H - 140)
          drn.seq.forEach((k, i) => {
            const x = x0 + i * gap
            const cur = i === drn.idx
            g1.fillStyle = i < drn.idx ? 'rgba(0,255,102,.25)' : cur ? `rgba(230,255,240,${0.8 + Math.sin(now / 60) * 0.2})` : 'rgba(0,0,0,.75)'
            g1.strokeStyle = cur ? '#ffffff' : 'rgba(0,255,102,.6)'
            g1.lineWidth = 2
            g1.beginPath()
            g1.roundRect(x - size * 0.55, y0 - size * 0.55, size * 1.1, size * 1.1, 8)
            g1.fill()
            g1.stroke()
            g1.fillStyle = cur ? '#000' : i < drn.idx ? 'rgba(0,255,102,.5)' : '#ffffff'
            g1.fillText(ARROW_GLYPH[k], x, y0 + 2)
          })
          g1.textAlign = 'start'
          g1.textBaseline = 'alphabetic'
        } else if (drn.state === 'fire') {
          const a = clamp01(1 - drn.t / 0.4)
          for (const [wdt, col] of [
            [18, `rgba(0,255,102,${a * 0.5})`],
            [6, `rgba(255,255,255,${a})`],
          ] as const) {
            g1.strokeStyle = col
            g1.lineWidth = wdt
            g1.beginPath()
            g1.moveTo(drn.sx, drn.sy)
            g1.lineTo(W / 2 + rand(-20, 20), H + 20)
            g1.stroke()
          }
        }
      }

      // Shock rings and score popups.
      for (const r of g.rings) {
        r.t += realDt
        const p = clamp01(r.t / 0.5)
        g1.strokeStyle = `rgba(220,255,232,${1 - p})`
        g1.lineWidth = (r.big ? 10 : 4) * (1 - p) + 1
        g1.beginPath()
        g1.arc(r.x, r.y, (r.big ? 500 : 150) * (1 - (1 - p) ** 3), 0, Math.PI * 2)
        g1.stroke()
      }
      g.rings = g.rings.filter((r) => r.t < 0.5)
      g1.font = `bold 20px ${MONO}`
      g1.textAlign = 'center'
      for (const pp of g.popups) {
        pp.t += realDt
        pp.y -= 50 * realDt
        g1.fillStyle = `rgba(230,255,240,${clamp01(1 - pp.t)})`
        g1.fillText(pp.text, pp.x, pp.y)
      }
      g1.textAlign = 'start'
      g.popups = g.popups.filter((pp) => pp.t < 1)

      // Your shots.
      for (const t of g.tracers) {
        t.t += realDt
        const a = clamp01(1 - t.t / 0.18)
        g1.strokeStyle = `rgba(230,255,240,${a})`
        g1.lineWidth = 3
        g1.beginPath()
        g1.moveTo(W * 0.62, H)
        g1.lineTo(t.x, t.y)
        g1.stroke()
        const flash = g1.createRadialGradient(W * 0.62, H, 0, W * 0.62, H, 120)
        flash.addColorStop(0, `rgba(255,255,255,${a})`)
        flash.addColorStop(1, 'rgba(0,255,102,0)')
        g1.fillStyle = flash
        g1.fillRect(W * 0.62 - 120, H - 120, 240, 120)
      }
      g.tracers = g.tracers.filter((t) => t.t < 0.18)

      // Speed streaks: they grow with your typing speed.
      const [scx, scy] = rot(cx, cy)
      const I = phase === 'play' ? 0.15 + speedK * 0.9 + punch : 0.1
      const m = Math.min(W, H)
      const maxR = Math.hypot(W, H) / 2
      g1.lineCap = 'round'
      g1.lineWidth = 1 + speedK
      // One path per brightness step (11 steps, finer than the eye can tell apart) instead of one per streak.
      for (const b of streakBins) b.length = 0
      for (const s of streaks) {
        s.r += s.v * (0.35 + I * 2) * realDt * slow
        if (s.r > 1) {
          s.r = Math.random() * 0.1
          s.a = Math.random() * Math.PI * 2
        }
        const alpha = Math.min(0.8, I * (s.r + 0.1) * 0.7)
        if (alpha > 0.004) streakBins[Math.round(alpha * 12.5)]!.push(s)
      }
      streakBins.forEach((bin, n) => {
        if (!bin.length) return
        g1.strokeStyle = `rgba(150,255,190,${n / 12.5})`
        g1.beginPath()
        for (const s of bin) {
          const r0 = s.r * maxR
          const len = (0.02 + I * 0.25) * m * (s.r + 0.15)
          g1.moveTo(scx + Math.cos(s.a) * r0, scy + Math.sin(s.a) * r0)
          g1.lineTo(scx + Math.cos(s.a) * (r0 + len), scy + Math.sin(s.a) * (r0 + len))
        }
        g1.stroke()
      })
      if (speedK > 0.3) {
        // Drawn once per screen size at full strength, then faded: a full-screen gradient every frame is costly.
        if (!vignette || vignette.width !== city.width || vignette.height !== city.height) {
          vignette = document.createElement('canvas')
          vignette.width = city.width
          vignette.height = city.height
          const vgc = vignette.getContext('2d')!
          vgc.scale(dpr, dpr)
          const vg = vgc.createRadialGradient(W / 2, H / 2, m * 0.3, W / 2, H / 2, maxR)
          vg.addColorStop(0, 'rgba(0,255,102,0)')
          vg.addColorStop(1, 'rgba(0,255,102,1)')
          vgc.fillStyle = vg
          vgc.fillRect(0, 0, W, H)
        }
        g1.globalAlpha = (speedK - 0.3) * 0.3
        g1.drawImage(vignette, 0, 0, W, H)
        g1.globalAlpha = 1
      }

      // ---- Letter dive between zones: into a letter, inside it a whole row, one letter missing ----
      const d = g.dive
      if (d && phase !== 'title') {
        const t = now - d.t0
        if (now - tileAt > 120) {
          tileAt = now
          pattern = patterns[(patterns.indexOf(pattern) + 1 + Math.floor(Math.random() * (patterns.length - 1))) % patterns.length]!
        }
        const ease = (p: number) => p * p * (3 - 2 * p)
        const first = d.word[0]!.toUpperCase()
        /** A letter made of letters, glowing at the edges. sxk squeezes it like it turns in 3D. */
        const bigLetter = (ch: string, x: number, y: number, s: number, alpha: number, sxk = 1) => {
          if (s < 3) return
          g1.save()
          g1.translate(x, y)
          g1.scale(sxk, 1)
          g1.font = `900 ${Math.min(6000, s)}px ${MONO}`
          g1.textAlign = 'center'
          g1.textBaseline = 'middle'
          pattern.setTransform(new DOMMatrix().scale(Math.max(0.3, s / 300)))
          g1.globalAlpha = alpha
          g1.fillStyle = pattern
          g1.fillText(ch, 0, 0)
          // Glowing edge: a wide faint green stroke under the sharp one, instead of a shadow blur over a giant glyph.
          const lw = Math.max(1, s / 90)
          g1.lineWidth = lw + Math.min(40, s / 8)
          g1.strokeStyle = 'rgba(0,255,102,.22)'
          g1.strokeText(ch, 0, 0)
          g1.lineWidth = lw
          g1.strokeStyle = PALE
          g1.strokeText(ch, 0, 0)
          g1.restore()
        }
        if (t < DIVE_IN) {
          // Lift the letter out of the guardian or the wall, spin it through dimensions, fall into it.
          const lift = ease(clamp01(t / DIVE_LIFT))
          const fall = clamp01((t - DIVE_LIFT) / (DIVE_IN - DIVE_LIFT))
          g1.fillStyle = `rgba(0,0,0,${0.75 * lift + 0.25 * fall})`
          g1.fillRect(0, 0, W, H)
          const x = d.sx + (W / 2 - d.sx) * lift
          const y = d.sy + (H / 2 - d.sy) * lift
          const s = (40 + lift * lift * H * 0.75) * (1 + fall ** 3 * 14)
          for (let j = 3; j >= 1; j--)
            bigLetter(first, x + Math.cos(t / 150 + j) * j * 14 * lift, y + Math.sin(t / 170 + j) * j * 10 * lift, s * (1 + j * 0.14 * lift), 0.2, Math.cos(t / 260 + j * 1.3))
          bigLetter(first, x, y, s, 1, 0.7 + 0.3 * Math.cos(t / 240))
          if (fall > 0.55) {
            // Inside the letter: nothing but code.
            pattern.setTransform(new DOMMatrix().scale(2 + fall * 4))
            g1.globalAlpha = (fall - 0.55) / 0.45
            g1.fillStyle = pattern
            g1.fillRect(0, 0, W, H)
            g1.globalAlpha = 1
          }
        } else {
          // The camera turns: the one letter was only the front of a whole row.
          g1.fillStyle = 'rgba(0,0,0,.93)'
          g1.fillRect(0, 0, W, H)
          g1.save()
          g1.translate(-((t / 30) % 120), 0)
          pattern.setTransform(new DOMMatrix().scale(3))
          g1.globalAlpha = 0.07
          g1.fillStyle = pattern
          g1.fillRect(0, 0, W + 120, H)
          g1.restore()
          g1.globalAlpha = 1
          const turn = ease(clamp01((t - DIVE_IN) / (DIVE_TURN - DIVE_IN)))
          const phi = (Math.PI / 2) * (1 - turn) + turn * (0.55 + Math.sin(t / 1600) * 0.12)
          const n = d.word.length
          const S = 1.35
          const D = 9
          const mid = ((n - 1) * S) / 2
          const piv = mid * (1 - Math.sin(phi))
          const F = Math.min(H * 0.9, (W * 0.86 * D) / (n * S))
          const cP = Math.cos(phi)
          const sP = Math.sin(phi)
          const view = (x: number, y: number, z: number) => {
            const X = x - piv
            return { x: X * cP - z * sP, y, z: D + X * sP + z * cP }
          }
          // Solved: fly into the letter you typed.
          const out = d.solvedAt ? ease(clamp01((now - d.solvedAt) / DIVE_OUT)) : 0
          const m = view(d.missing * S, 0, 0)
          const cam3 = (p: { x: number; y: number; z: number }) => ({ x: p.x - m.x * out, y: p.y, z: p.z - (m.z - 0.3) * out })
          const items: { z: number; draw: () => void }[] = []
          for (const f of field) {
            const p = cam3(view(f.x, f.y, f.z))
            if (p.z < 0.3) continue
            items.push({
              z: p.z,
              draw: () => {
                const s = (0.35 * F) / p.z
                if (s < 4) return
                g1.globalAlpha = clamp01(1 - p.z / 30) * 0.7
                glyphAt(g1, GREEN, f.ch, W / 2 + (p.x * F) / p.z, H / 2 + (p.y * F) / p.z, Math.min(200, s), dpr)
                g1.globalAlpha = 1
              },
            })
          }
          for (let i = 0; i < n; i++) {
            const p = cam3(view(i * S, 0, 0))
            if (p.z < 0.3) continue
            items.push({
              z: p.z,
              draw: () => {
                const s = (1.15 * F) / p.z
                const px = W / 2 + (p.x * F) / p.z
                const py = H / 2 + (p.y * F) / p.z
                const fog = clamp01(1.3 - p.z / 30)
                if (i !== d.missing) return bigLetter(d.word[i]!.toUpperCase(), px, py, s, fog)
                if (d.solvedAt) {
                  bigLetter(d.word[i]!.toUpperCase(), px, py, s * (1 + Math.max(0, 0.3 - (now - d.solvedAt) / 1000)), 1)
                  return
                }
                // The gap: a glowing empty slot with a blinking cursor and a beam pointing at it.
                const wrong = now - d.wrongAt < 400
                const jx = wrong ? Math.sin(now / 20) * 8 : 0
                const bw = s * 0.62
                const bh = s * 0.86
                const beam = g1.createLinearGradient(0, 0, 0, py - bh / 2)
                beam.addColorStop(0, 'rgba(0,255,102,0)')
                beam.addColorStop(1, 'rgba(200,255,220,.35)')
                g1.fillStyle = beam
                g1.fillRect(px - bw / 2 + jx, 0, bw, py - bh / 2)
                g1.fillStyle = 'rgba(0,255,102,.1)'
                g1.strokeStyle = wrong ? '#ff3355' : `rgba(230,255,240,${0.6 + Math.sin(now / 120) * 0.4})`
                g1.lineWidth = Math.max(2, s / 50)
                g1.shadowColor = wrong ? '#ff3355' : GREEN
                g1.shadowBlur = 30
                g1.beginPath()
                g1.roundRect(px - bw / 2 + jx, py - bh / 2, bw, bh, s / 20)
                g1.fill()
                g1.stroke()
                g1.shadowBlur = 0
                if (Math.floor(now / 350) % 2) {
                  g1.fillStyle = '#ffffff'
                  g1.fillRect(px - bw * 0.3 + jx, py + bh * 0.3, bw * 0.6, Math.max(3, s / 30))
                }
                // Time left before it costs a life: a bar under the slot, red and blinking once it runs out.
                const typing = now - d.t0 - DIVE_TURN
                if (typing > 0) {
                  const left = clamp01(1 - typing / DIVE_GRACE)
                  const bh2 = Math.max(8, s / 12)
                  const bw2 = Math.max(bw * 1.8, 90)
                  const by = py + bh / 2 + bh2 * 1.5
                  g1.fillStyle = 'rgba(0,0,0,.7)'
                  g1.fillRect(px - bw2 / 2 - 2, by - 2, bw2 + 4, bh2 + 4)
                  g1.fillStyle = left > 0.3 ? '#dcffe8' : left > 0 || Math.floor(now / 150) % 2 ? '#ff3355' : 'rgba(255,51,85,.3)'
                  g1.fillRect(px - bw2 / 2, by, left > 0 ? bw2 * left : bw2, bh2)
                }
              },
            })
          }
          items.sort((a, b) => b.z - a.z).forEach((it) => it.draw())
          g1.textAlign = 'start'
          g1.textBaseline = 'alphabetic'
        }
      }

      // Breakthrough into a new zone: flash, warp, giant glyphs flying past.
      if (bt < 1) {
        g1.fillStyle = `rgba(200,255,220,${(1 - bt) ** 2 * 0.7})`
        g1.fillRect(0, 0, W, H)
        g1.textAlign = 'center'
        g1.textBaseline = 'middle'
        g.breachGlyphs.forEach((ch, i) => {
          const ang = (i / g.breachGlyphs.length) * Math.PI * 2 + bt * 1.5
          const d = bt * bt * maxR * 1.1
          g1.font = `${Math.round(40 + bt * bt * 800)}px ${KANA}`
          g1.fillStyle = `rgba(220,255,230,${1 - bt})`
          g1.fillText(ch, W / 2 + Math.cos(ang) * d, H / 2 + Math.sin(ang) * d)
        })
        g1.textAlign = 'start'
        g1.textBaseline = 'alphabetic'
      }

      if (g.dodge) {
        g1.fillStyle = 'rgba(220,255,235,.06)'
        g1.fillRect(0, 0, W, H)
      }

      // ---- Corruption: glitches grow with every hit, until everything breaks ----
      const storm = phase === 'dying' ? 1 + clamp01((now - g.dying) / 2000) : 0
      const glitchy = now < g.glitchUntil ? 1 : 0
      const level = Math.max(corr * 0.85, glitchy, storm)
      if (level > 0.05 && Math.random() < 0.1 + level * 0.8) {
        const strips = 2 + Math.floor(level * 18)
        const copy = snapshot()
        for (let i = 0; i < strips; i++) {
          const y = Math.random() * H
          const h = 3 + Math.random() * (20 + level * 60)
          g1.drawImage(copy, 0, y * dpr, W * dpr, h * dpr, (Math.random() - 0.5) * (30 + level * 160), y, W, h)
        }
        g1.globalAlpha = 0.25 * Math.min(1, level)
        g1.globalCompositeOperation = 'lighter'
        g1.drawImage(copy, (4 + level * 14) * (Math.random() < 0.5 ? -1 : 1), 0, W, H)
        g1.globalCompositeOperation = 'source-over'
        g1.globalAlpha = 1
        for (let i = 0; i < Math.floor(level * 12); i++) {
          g1.fillStyle = Math.random() < 0.5 ? 'rgba(0,0,0,.85)' : `rgba(0,255,102,${0.15 + level * 0.3})`
          g1.fillRect(Math.random() * W, Math.random() * H, rand(20, 40 + level * 220), rand(4, 10 + level * 60))
        }
        const gs = Math.round(rand(14, 40))
        g1.globalAlpha = 0.8
        for (let i = 0; i < Math.floor(level * 20); i++) glyphAt(g1, PALE, glyph(), Math.random() * W, Math.random() * H, gs, dpr)
        g1.globalAlpha = 1
      }
      if (level > 0.1) {
        g1.globalAlpha = 0.12 * Math.min(1, level)
        g1.fillStyle = scanPattern
        g1.fillRect(0, 0, W, H)
        g1.globalAlpha = 1
      }
      if (g.hitFlash > 0) {
        g1.fillStyle = `rgba(255,255,255,${g.hitFlash * 0.35})`
        g1.fillRect(0, 0, W, H)
      }

      // ---- Rain layer: rolls with the camera, so it falls upwards when the world is upside down ----
      g2.globalCompositeOperation = 'destination-out'
      g2.fillStyle = 'rgba(0,0,0,.06)'
      g2.fillRect(0, 0, W, H)
      g2.globalCompositeOperation = 'source-over'
      g2.globalAlpha = phase === 'play' ? 0.3 : 0.9
      cols.forEach((c, i) => {
        c.acc += c.v * (1 + level + speedK) * realDt * (g.dodge ? 0.18 : 1)
        if (level > 0.3 && Math.random() < level * 0.01) c.y += Math.floor(rand(-8, 8))
        while (c.acc >= 1) {
          c.acc -= 1
          const x = i * FS + FS / 2
          glyphAt(g2, GREEN, c.prev, x, c.y * FS, FS, dpr)
          c.y += 1
          c.prev = glyph()
          glyphAt(g2, PALE, c.prev, x, (c.y + 1) * FS, FS, dpr)
          if (c.y * FS > H && Math.random() > 0.96) c.y = -Math.floor(Math.random() * 20)
        }
      })
      g2.globalAlpha = 1
      // Into the city, turned with the camera (it falls upwards when the world is upside down), screen-blended.
      g1.save()
      g1.translate(W / 2, H / 2)
      g1.rotate(roll)
      const rsc = 1.05 + Math.abs(rs) * (Math.max(W, H) / Math.min(W, H) - 0.05)
      g1.scale(rsc, rsc)
      g1.globalCompositeOperation = 'screen'
      g1.drawImage(rain, -W / 2, -H / 2, W, H)
      g1.restore()

      // Whole screen: turns red with corruption, shakes on hits.
      const root = shakeRef.current
      if (root) {
        const s = corr * 10 + g.hitFlash * 18 + storm * 14 + punch * 10
        const t = s > 0.5 ? `translate(${(Math.random() - 0.5) * s}px, ${(Math.random() - 0.5) * s}px)` : ''
        if (t !== shake) root.style.transform = shake = t
        // Rounded, so the full-screen filter is only rebuilt when it visibly changes, not every frame.
        const f =
          corr > 0.01 || storm
            ? `hue-rotate(${Math.round(-Math.min(1, corr) * 26) * 5}deg) saturate(${(1 + corr * 0.8).toFixed(1)}) contrast(${(1 + corr * 0.35 + storm * 0.3).toFixed(1)})`
            : ''
        if (f !== lastFilter) root.style.filter = lastFilter = f
      }

      // ---- Your track: louder over time, muffled with corruption, tape-stop when you die ----
      const au = audio.current
      if (au) {
        const prog = phase === 'play' ? clamp01((now - g.started) / 150000) : 0
        const gain = phase === 'title' ? 0.45 : phase === 'win' ? 1 : Math.min(1, 0.45 + prog * 0.35 + g.zone * 0.05 + corr * 0.1)
        const cutoff = phase === 'end' ? 900 : g.dive ? 2600 : 18000 * (1 - corr * 0.85) ** 2 + 400
        const rate = phase === 'dying' ? Math.max(0.5, 1 - (now - g.dying) / 4000) : g.dodge ? 0.8 : 1 + speedK * 0.06
        au.update(gain, cutoff, rate)
      }

      // ---- HUD, ~7 times a second ----
      if (now - hudAt > 140) {
        hudAt = now
        // Measured here, a few times a second, not every frame: reading layout every frame stalls the browser.
        const hudBox = hudRef.current?.getBoundingClientRect()
        hudBottom = hudBox ? hudBox.bottom - (frameRef.current?.getBoundingClientRect().top ?? 0) : 60
        g.keyTimes = g.keyTimes.filter((k) => now - k < 6000)
        g.liveWpm = wpm(g.keyTimes.length, 6000)
        if (g.dodgeResult && now - g.dodgeResult.at > 1200) g.dodgeResult = null
        setHud({
          hp: g.hp,
          kills: g.kills,
          wave: g.wave,
          combo: g.combo,
          wpm: g.liveWpm,
          speed: Math.round(g.speed * 12),
          dist: Math.round(g.dist),
          zone: g.zone,
          dodge: g.dodge ? { got: g.dodge.got, left: Math.max(0, g.dodge.until - now) } : null,
          dodgeResult: g.dodgeResult ? g.dodgeResult.ok : null,
          boss: (() => {
            const b = g.agents.find((a) => a.boss)?.boss
            return b ? { hp: b.lines.length + 1, max: b.max } : null
          })(),
          dive: g.dive ? (now - g.dive.t0 >= DIVE_TURN && !g.dive.solvedAt ? 'type' : 'fly') : null,
          drone: g.drone && g.drone.state === 'prompt' ? { seq: g.drone.seq, idx: g.drone.idx, left: g.drone.until - now, total: droneWindow(g.zone) } : null,
          score: g.score,
          swarm: g.zone === FINAL_STAGE && !g.bossOn && !g.won ? g.finalKills : null,
        })
      }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
      window.visualViewport?.removeEventListener('resize', resize)
    }
  }, [say, setPhase, record])

  // ------------------------------------------------------------------------------------------
  // Input
  // ------------------------------------------------------------------------------------------
  const type = (ch: string) => {
    const g = game.current
    if (phaseRef.current !== 'play') return
    const au = audio.current
    if (g.dodge) {
      if (ch === ' ') {
        g.dodge.got++
        au?.space()
      }
      return
    }
    const miss = () => {
      g.errors++
      g.combo = 0
      g.glitchUntil = performance.now() + 140
      au?.miss()
    }
    // Between zones only the missing letter of the row counts.
    const d = g.dive
    if (d) {
      const now = performance.now()
      if (d.solvedAt || now - d.t0 < DIVE_TURN || ch === ' ') return
      if (ch.toLowerCase() === d.word[d.missing]!.toLowerCase()) {
        d.solvedAt = now
        g.correct++
        g.score += 300
        g.keyTimes.push(now)
        au?.chime()
      } else {
        d.wrongAt = now
        miss()
      }
      return
    }
    if (g.target === null) {
      if (ch === ' ') return
      const i = findTarget(
        g.agents.map((a) => ({ text: a.text, z: a.z, alive: a.state === 'walk' || a.state === 'aim' })),
        ch,
      )
      if (i < 0) return miss()
      g.target = i
      g.agents[i]!.typed = 0
    }
    const a = g.agents[g.target]
    if (!a || a.state === 'dead') {
      g.target = null
      return
    }
    if (ch !== a.text[a.typed]) return miss()
    a.typed++
    g.correct++
    g.combo++
    g.best = Math.max(g.best, g.combo)
    g.keyTimes.push(performance.now())
    au?.tick()
    if (a.typed < a.text.length) return
    const now = performance.now()
    const mult = 1 + Math.min(3, Math.floor(g.combo / 20))
    const pop = (text: string) => g.popups.push({ x: a.sx, y: a.sy - a.sh * 0.6, text, t: 0 })
    g.target = null
    g.tracers.push({ x: a.sx, y: a.sy, t: 0 })
    const burst = (n: number, power: number) => {
      for (let k = 0; k < n; k++)
        g.bits.push({
          x: a.sx + rand(-0.2, 0.2) * a.sh,
          y: a.sy + rand(-0.35, 0.65) * a.sh,
          vx: rand(-160, 160) * power,
          vy: rand(-260, 40) * power,
          ch: glyph(),
          life: rand(0.6, 1.3),
        })
    }
    if (a.boss && a.boss.lines.length) {
      // Guardian hit: it staggers back, sheds code and speaks its next sentence.
      const taken = new Set(g.agents.filter((x) => x !== a).map((x) => x.text[0]!))
      const k = Math.max(0, a.boss.lines.findIndex((l) => !taken.has(l[0]!)))
      a.text = a.boss.lines.splice(k, 1)[0]!
      a.typed = 0
      a.z += 4
      a.state = 'walk'
      g.hitFlash = 0.5
      g.glitchUntil = now + 350
      g.freezeUntil = now + 90
      g.score += 500 * mult
      g.rings.push({ x: a.sx, y: a.sy, t: 0, big: true })
      pop(`+${500 * mult}`)
      burst(70, 1.6)
      au?.bigShot()
      say('TREFFER')
      return
    }
    // Shot: the agent bursts into glyphs and you surge forward.
    a.state = 'dead'
    g.kills++
    g.boost = Math.min(8, g.boost + 2.5)
    // Natural regeneration: a full point per kill at first, less every stage, none in the final.
    g.hp = Math.min(MAX_HP, g.hp + regenFor(g.zone))
    if (g.zone === FINAL_STAGE && !a.boss) g.finalKills++
    const pts = a.text.length * 10 * mult
    g.score += pts
    pop(mult > 1 ? `+${pts} ×${mult}` : `+${pts}`)
    g.rings.push({ x: a.sx, y: a.sy, t: 0, big: !!a.boss })
    g.freezeUntil = now + (a.boss ? 160 : 35)
    burst(a.boss ? 260 : 46, a.boss ? 3 : 1)
    if (a.boss) au?.bigShot()
    else au?.shot()
    if (a.boss && g.zone === FINAL_STAGE) {
      // The core is down: the simulation is beaten.
      g.bosses++
      g.won = now
      g.agents = []
      g.bullets = []
      g.drone = null
      g.dodge = null
      au?.droneOff()
      au?.win()
      for (let k = 0; k < 300; k++) {
        const ang = Math.random() * Math.PI * 2
        const sp = rand(200, 1400)
        g.bits.push({ x: a.sx, y: a.sy, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, ch: glyph(), life: rand(0.8, 2) })
      }
      record(g, now)
      setPhase('win')
      return
    }
    if (a.boss) {
      // Guardian down: pluck one letter out of it, or out of a building, and dive into it.
      const fromBuilding = Math.random() < 0.4
      const row = pickRow()
      g.bossOn = false
      g.bosses++
      g.agents = []
      g.bullets = []
      g.drone = null
      au?.droneOff()
      au?.dive()
      g.dive = {
        t0: now,
        word: row.word,
        missing: row.missing,
        sx: fromBuilding ? window.innerWidth * (Math.random() < 0.5 ? 0.12 : 0.88) : a.sx,
        sy: fromBuilding ? window.innerHeight * 0.3 : a.sy,
        solvedAt: 0,
        hurtAt: 0,
        wrongAt: 0,
      }
      say(fromBuilding ? 'EIN BUCHSTABE LÖST SICH AUS DER WAND' : 'WÄCHTER GELÖSCHT')
      return
    }
    g.agents = g.agents.filter((x) => x.state !== 'dead')
    if (g.combo === 25) say('SAUBER')
    if (g.combo === 60) say('UNAUFHALTSAM')
    if (g.combo === 120) say('DU BIST DER CODE')
  }

  // Drone quicktime: the right arrow in time, or its laser hits you.
  arrowRef.current = (k: Arrow) => {
    const g = game.current
    const dr = g.drone
    if (phaseRef.current !== 'play' || !dr || dr.state !== 'prompt') return
    const au = audio.current
    const now = performance.now()
    if (k !== dr.seq[dr.idx]) {
      dr.state = 'fire'
      dr.t = 0
      au?.droneOff()
      au?.laser()
      hitRef.current(g, now)
      return
    }
    dr.idx++
    au?.arrowOk()
    if (dr.idx < dr.seq.length) {
      dr.until = now + droneWindow(g.zone)
      return
    }
    dr.state = 'dead'
    g.drones++
    const pts = 250 * (g.zone + 1)
    g.score += pts
    g.hp = Math.min(MAX_HP, g.hp + regenFor(g.zone))
    g.popups.push({ x: dr.sx, y: dr.sy - dr.sr * 2, text: `+${pts} DROHNE`, t: 0 })
    g.rings.push({ x: dr.sx, y: dr.sy, t: 0, big: false })
    g.freezeUntil = now + 50
    for (let i = 0; i < 70; i++) {
      const ang = Math.random() * Math.PI * 2
      const sp = rand(120, 600)
      g.bits.push({ x: dr.sx, y: dr.sy, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, ch: glyph(), life: rand(0.5, 1.1) })
    }
    au?.droneOff()
    au?.zap()
  }

  const begin = () => {
    wake()
    audio.current?.restart()
    game.current = newGame()
    setBanner(null)
    setPhase('play')
    say('WELLE 1 · STRASSE')
    input.current?.focus()
  }

  const refocus = useCallback(() => input.current?.focus(), [])

  return createPortal(
    <div
      ref={frameRef}
      className="fixed inset-x-0 top-0 z-[95] h-dvh touch-manipulation select-none overflow-hidden bg-black text-[#00ff66]"
      onClick={refocus}
      style={{ fontFamily: MONO }}>
      <div ref={shakeRef} className="absolute inset-0">
        <canvas ref={cityRef} className="absolute inset-0 h-full w-full" />
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_45%,rgba(0,0,0,.8))]" />

        <input
          ref={input}
          aria-label="Texteingabe"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          className="fixed left-0 top-0 h-px w-px opacity-0"
          onKeyDown={(e) => {
            // Wrong target picked: Backspace lets it go.
            const g = game.current
            if (e.key === 'Backspace' && g.target !== null) {
              const a = g.agents[g.target]
              if (a) a.typed = 0
              g.target = null
            }
          }}
          onInput={(e) => {
            // Android keyboards build words while you type (composition): only count what is new, clear when the word is done.
            const el = e.currentTarget
            const v = el.value
            const prev = composing.current
            if (v.startsWith(prev)) for (const ch of v.slice(prev.length)) type(ch)
            if ((e.nativeEvent as InputEvent).isComposing) composing.current = v
            else {
              el.value = ''
              composing.current = ''
            }
          }}
          onCompositionEnd={(e) => {
            e.currentTarget.value = ''
            composing.current = ''
          }}
          onBlur={() => phaseRef.current === 'play' && setTimeout(refocus, 0)}
        />

        <button
          type="button"
          onClick={exit}
          className="absolute right-4 top-4 z-20 rounded border border-[#00ff66]/40 px-3 py-1 text-xs tracking-[0.3em] text-[#00ff66]/80 hover:border-[#00ff66] hover:text-[#00ff66]">
          {onExit ? 'ESC · VERLASSEN' : 'ESC · MENÜ'}
        </button>

        {phase === 'title' && (
          <div className="absolute inset-0 z-10 flex flex-col items-center gap-5 overflow-y-auto px-5 py-14 text-center [justify-content:safe_center] sm:gap-7">
            <h1 className="text-4xl font-bold tracking-[0.25em] [animation:mx-banner-in_1.2s_ease-out_both] [text-shadow:0_0_18px_#00ff66,0_0_40px_rgba(0,255,102,.5)] sm:text-7xl">
              SIMULATION
            </h1>
            <div className="max-w-lg space-y-2 rounded bg-black/70 p-4 text-xs leading-relaxed text-[#9dffc0] [animation:fade-in_1s_ease-out_.8s_both] sm:text-sm">
              <p>Du rennst durch die Stadt aus Code. Agenten tauchen aus der Schrift auf und kommen auf dich zu.</p>
              <p>Tippe das Wort über einem Agenten, um ihn abzuschießen. Der erste Buchstabe wählt das Ziel, Backspace löst es wieder.</p>
              <p>Je schneller du tippst, desto schneller rennst du: durch Gebäude, durch Zimmer, hoch in den Himmel, wo alles Kopf steht. Am Ende jeder Zone wartet ein Wächter, danach fällst du in einen Buchstaben und musst den fehlenden schnell tippen, sonst kostet es Leben.</p>
              <p>Drohnen wollen Pfeiltasten: die gezeigten Pfeile schnell drücken. Bist du zu langsam, schießen alle zurück. Mit 25 % Glück kommt die Zeitlupe: LEERTASTE hämmern.</p>
              <p>Jeder Abschuss heilt dich, aber jede Welle weniger. Im Finale gar nicht mehr: dort wartet ein Schwarm, dann DER KERN. Nur wer richtig schnell tippt, kommt durch.</p>
            </div>
            <div className="flex flex-col items-center gap-2 text-xs text-[#9dffc0]/80 [animation:fade-in_1s_ease-out_1.2s_both]">
              <span>{track ? `♪ ${track.name}` : '♪ Track lädt …'}</span>
              <label className="cursor-pointer rounded border border-[#00ff66]/40 px-3 py-1 tracking-[0.2em] hover:border-[#00ff66] hover:text-[#00ff66]">
                {track ? 'ANDERE MUSIK' : 'MUSIK LADEN'}
                <input
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (!f) return
                    ytRef.current?.destroy()
                    ytRef.current = null
                    setTrack({ name: f.name, url: URL.createObjectURL(f) })
                    void saveTrack(f)
                  }}
                />
              </label>
            </div>
            <button
              type="button"
              autoFocus
              onClick={begin}
              className="border border-[#00ff66] bg-[#00ff66]/10 px-10 py-3 text-lg font-bold tracking-[0.5em] shadow-[0_0_30px_-6px_#00ff66] transition hover:bg-[#00ff66] hover:text-black [animation:fade-in_1s_ease-out_1.5s_both]">
              EINTRETEN
            </button>
          </div>
        )}

        {(phase === 'play' || phase === 'dying') && (
          <>
            <div ref={hudRef} className="num pointer-events-none absolute left-0 top-0 z-10 flex flex-col gap-2 p-4 pt-16 text-xs tracking-[0.2em] sm:pt-4 sm:text-sm">
              <span>
                WELLE {hud.zone + 1}/{FINAL_STAGE + 1} · {ZONES[hud.zone]!.name}
              </span>
              <span className="flex items-center gap-2">
                INTEGRITÄT
                <span className="flex gap-1">
                  {Array.from({ length: MAX_HP }, (_, i) => (
                    <span key={i} className="h-3 w-5 bg-[#00ff66]/15">
                      <span className="block h-full bg-[#00ff66] shadow-[0_0_8px_#00ff66] transition-[width] duration-300" style={{ width: `${clamp01(hud.hp - i) * 100}%` }} />
                    </span>
                  ))}
                </span>
              </span>
              <span>STRECKE {hud.dist} M</span>
              {hud.swarm !== null && (
                <span className="text-white [text-shadow:0_0_10px_#00ff66]">
                  SCHWARM {hud.swarm}/{FINAL_SWARM}
                </span>
              )}
            </div>
            <div className="num pointer-events-none absolute bottom-0 left-0 z-10 flex flex-wrap gap-x-6 gap-y-1 p-4 text-xs tracking-[0.2em] sm:text-sm">
              <span>
                <span className="text-xl font-bold text-white [text-shadow:0_0_12px_#00ff66] sm:text-3xl">{hud.kills}</span> AGENTEN
              </span>
              <span>
                <span className="text-xl font-bold text-white sm:text-3xl">{String(hud.wpm).padStart(3, '0')}</span> WPM
              </span>
              <span>
                <span className="text-xl font-bold text-white sm:text-3xl">{hud.speed}</span> KM/H
              </span>
              <span>
                <span className="text-xl font-bold text-white sm:text-3xl">{hud.combo}</span> COMBO
              </span>
              <span>
                <span className="text-xl font-bold text-white [text-shadow:0_0_12px_#00ff66] sm:text-3xl">{hud.score}</span> PUNKTE
              </span>
            </div>
          </>
        )}

        {hud.drone && phase === 'play' && (
          // Touch screens have no arrow keys: buttons while a drone waits.
          <div className="absolute bottom-24 right-4 z-20 hidden grid-cols-3 gap-1.5 [@media(pointer:coarse)]:grid">
            {(['', 'ArrowUp', '', 'ArrowLeft', 'ArrowDown', 'ArrowRight'] as const).map((k, i) =>
              k ? (
                <button
                  key={k}
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onPointerDown={(e) => {
                    e.preventDefault()
                    arrowRef.current(k)
                  }}
                  className="h-14 w-14 rounded border border-[#00ff66] bg-black/70 text-2xl font-black text-white active:bg-[#00ff66] active:text-black">
                  {ARROW_GLYPH[k]}
                </button>
              ) : (
                <span key={i} />
              ),
            )}
          </div>
        )}

        {banner && phase === 'play' && (
          <div
            key={banner.n}
            className="pointer-events-none absolute inset-x-0 top-[14%] z-10 px-4 text-center text-xl font-bold text-white [animation:mx-banner_1400ms_ease-out_both] [text-shadow:0_0_20px_#00ff66,0_0_50px_#00ff66] sm:text-5xl">
            {banner.text}
          </div>
        )}

        {hud.boss && phase === 'play' && (
          <div className="pointer-events-none absolute inset-x-0 top-14 z-10 mx-auto flex w-[min(90vw,520px)] flex-col items-center gap-1.5 text-center sm:top-4">
            <span className="text-xs font-bold tracking-[0.4em] text-white [text-shadow:0_0_12px_#00ff66] sm:text-sm">{ZONES[hud.zone]!.boss}</span>
            <span className="flex w-full gap-1">
              {Array.from({ length: hud.boss.max }, (_, i) => (
                <span key={i} className={`h-2.5 flex-1 transition-colors duration-300 ${i < hud.boss!.hp ? 'bg-white shadow-[0_0_10px_#00ff66]' : 'bg-white/10'}`} />
              ))}
            </span>
          </div>
        )}

        {hud.dive === 'type' && phase === 'play' && (
          <div className="pointer-events-none absolute inset-x-0 bottom-[12%] z-10 text-center text-sm font-bold tracking-[0.4em] text-white [animation:mx-pulse_600ms_ease-in-out_infinite_alternate] [text-shadow:0_0_14px_#00ff66] sm:text-xl">
            TIPPE DEN FEHLENDEN BUCHSTABEN
          </div>
        )}

        {hud.dodge && phase === 'play' && (
          <div className="pointer-events-none absolute inset-x-0 top-[58%] z-10 flex flex-col items-center gap-3 text-center">
            <span className="text-xs tracking-[0.5em] text-[#dcffe8]">ZEITLUPE · GLÜCK GEHABT</span>
            <span className="text-4xl font-black tracking-[0.3em] text-white [animation:mx-pulse_180ms_ease-in-out_infinite_alternate] [text-shadow:0_0_24px_#00ff66,0_0_60px_#00ff66] sm:text-6xl">
              LEERTASTE!
            </span>
            <span className="h-3 w-64 overflow-hidden bg-white/15">
              <span
                className="block h-full bg-white shadow-[0_0_12px_#fff] transition-[width] duration-100"
                style={{ width: `${(hud.dodge.got / DODGE_PRESSES) * 100}%` }}
              />
            </span>
          </div>
        )}
        {hud.dodgeResult !== null && !hud.dodge && phase === 'play' && (
          <div className="pointer-events-none absolute inset-x-0 top-[58%] z-10 text-center text-3xl font-black tracking-[0.4em] text-white [animation:mx-banner_1200ms_ease-out_both] [text-shadow:0_0_20px_#00ff66] sm:text-5xl">
            {hud.dodgeResult ? 'AUSGEWICHEN' : 'GETROFFEN'}
          </div>
        )}

        {phase === 'dying' && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
            <span className="text-4xl font-black tracking-[0.2em] text-white [animation:mx-glitch-text_120ms_steps(2)_infinite] [text-shadow:4px_0_#ff0040,-4px_0_#00e5ff,0_0_30px_#ff2040] sm:text-8xl">
              SYSTEMFEHLER
            </span>
          </div>
        )}

        {phase === 'win' && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-6 bg-black/40 px-6 text-center">
            <p className="text-sm tracking-[0.6em] text-[#dcffe8] [animation:fade-in_1s_ease-out_both]">SIMULATION BESIEGT</p>
            <h2 className="text-4xl font-black tracking-[0.2em] text-white [animation:mx-banner-in_1.6s_ease-out_both] [text-shadow:0_0_24px_#00ff66,0_0_70px_#00ff66] sm:text-8xl">
              DU BIST DER CODE
            </h2>
            <p className="num text-4xl font-black text-white [animation:fade-in_1s_ease-out_1s_both] [text-shadow:0_0_20px_#00ff66] sm:text-6xl">{final.score} PUNKTE</p>
            <div className="num grid grid-cols-2 gap-x-10 gap-y-3 text-left text-sm tracking-[0.2em] [animation:fade-in_1s_ease-out_1.4s_both] sm:grid-cols-4">
              {[
                ['AGENTEN', String(final.kills)],
                ['WPM', String(final.wpm)],
                ['GENAUIGKEIT', `${final.acc} %`],
                ['ZEIT', `${final.secs} s`],
              ].map(([k, val]) => (
                <div key={k}>
                  <div className="text-[10px] text-[#9dffc0]/70">{k}</div>
                  <div className="text-3xl font-bold text-white [text-shadow:0_0_12px_#00ff66]">{val}</div>
                </div>
              ))}
            </div>
            <div className="flex gap-3 [animation:fade-in_1s_ease-out_2s_both]">
              <button type="button" onClick={begin} className="border border-[#00ff66] bg-[#00ff66]/10 px-6 py-2 font-bold tracking-[0.3em] hover:bg-[#00ff66] hover:text-black">
                NOCHMAL
              </button>
              <button type="button" onClick={exit} className="border border-[#00ff66]/40 px-6 py-2 tracking-[0.3em] hover:border-[#00ff66]">
                MENÜ
              </button>
            </div>
          </div>
        )}

        {phase === 'end' && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-6 bg-black/60 px-6 text-center">
            <h2 className="text-2xl font-bold tracking-[0.2em] [text-shadow:0_0_18px_#00ff66] sm:text-5xl">DU WURDEST GELÖSCHT</h2>
            <p className="num text-4xl font-black text-white [text-shadow:0_0_20px_#00ff66] sm:text-6xl">{final.score} PUNKTE</p>
            <p className="text-xl tracking-[0.3em] text-white [text-shadow:0_0_14px_#00ff66] sm:text-3xl">{rank(final.kills).toUpperCase()}</p>
            <div className="num grid grid-cols-2 gap-x-10 gap-y-4 text-left text-sm tracking-[0.2em] sm:grid-cols-4">
              {[
                ['AGENTEN', String(final.kills)],
                ['WELLE', String(final.wave)],
                ['STRECKE', `${final.dist} m`],
                ['WÄCHTER', String(final.bosses)],
                ['DROHNEN', String(final.drones)],
                ['WPM', String(final.wpm)],
                ['GENAUIGKEIT', `${final.acc} %`],
                ['BESTE COMBO', String(final.best)],
                ['ÜBERLEBT', `${final.secs} s`],
              ].map(([k, val]) => (
                <div key={k}>
                  <div className="text-[10px] text-[#9dffc0]/70">{k}</div>
                  <div className="text-3xl font-bold text-white [text-shadow:0_0_12px_#00ff66]">{val}</div>
                </div>
              ))}
            </div>
            <div className="flex gap-3">
              <button type="button" onClick={begin} className="border border-[#00ff66] bg-[#00ff66]/10 px-6 py-2 font-bold tracking-[0.3em] hover:bg-[#00ff66] hover:text-black">
                NOCHMAL
              </button>
              <button type="button" onClick={exit} className="border border-[#00ff66]/40 px-6 py-2 tracking-[0.3em] hover:border-[#00ff66]">
                VERLASSEN
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}

interface Tower {
  x: number
  hw: number
  h: number
  d: number
  z: number
  face: number
}
/** Towers keep a free street in the middle; in the sky you fly over the whole city. */
function tower(z: number, sky: boolean): Tower {
  const side = Math.random() < 0.5 ? -1 : 1
  const hw = 0.5 + Math.random() * 1.1
  const x = sky ? rand(-18, 18) : side * (3.4 + hw + Math.random() * 8)
  return { x, hw, h: 3 + Math.random() * (sky ? 7 : 11), d: 1 + Math.random() * 3, z, face: Math.floor(Math.random() * 6) }
}
