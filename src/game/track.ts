/**
 * SYSTEMSTURM: the game's own track, composed in code and rendered once when the page loads.
 * 140 BPM psytrance in D minor: rolling bass, string stabs, tribal toms, a lead that only comes in at the drop.
 * The result is a WAV blob, so it runs through the same music bus as any other track (skips, stutter, slow-down on hits).
 */
const BPM = 140
const STEP = 60 / BPM / 4
const BARS = 48
const RATE = 44100
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12)

// One chord per bar, four-bar cycle: Dm, Bb, Gm, A.
const ROOTS = [38, 34, 31, 33]
const CHORDS = [
  [62, 65, 69],
  [58, 62, 65],
  [55, 58, 62],
  [57, 61, 64],
]
// The lead, one bar per chord, 16 steps each (0 = rest).
const LEAD = [
  [74, 0, 0, 74, 0, 77, 0, 81, 0, 79, 0, 77, 76, 0, 74, 0],
  [0, 0, 77, 0, 82, 0, 81, 0, 79, 0, 77, 0, 74, 0, 0, 0],
  [79, 0, 0, 79, 0, 82, 0, 86, 0, 84, 0, 82, 81, 0, 79, 0],
  [81, 0, 0, 85, 0, 88, 0, 86, 0, 85, 0, 81, 0, 0, 76, 0],
]
const STABS = [0, 3, 6, 10, 12, 14]
const TOMS: [number, number][] = [[0, 70], [3, 70], [6, 95], [8, 70], [10, 95], [12, 120], [13, 110], [14, 95], [15, 80]]

type Section = 'intro' | 'a' | 'break' | 'drop'
const section = (bar: number): Section => (bar < 8 ? 'intro' : bar < 24 ? 'a' : bar < 32 ? 'break' : 'drop')

const BAR = 16 * STEP
const CHUNK = 4
const TAIL = 2.5

/**
 * Rendered in 4-bar pieces, all at once: one offline graph for the whole track has thousands of idle nodes
 * that the browser still walks every block, which takes minutes. Reverb and echo tails spill into the next piece;
 * the last tail wraps to the start, so the loop is seamless.
 */
export async function renderTrack(): Promise<Blob> {
  const parts = await Promise.all(Array.from({ length: BARS / CHUNK }, (_, i) => renderBars(i * CHUNK)))
  const total = Math.round(BARS * BAR * RATE)
  const mix = [new Float32Array(total), new Float32Array(total)]
  parts.forEach((p, i) => {
    const start = Math.round(i * CHUNK * BAR * RATE)
    for (let c = 0; c < 2; c++) {
      const d = p.getChannelData(c)
      for (let j = 0; j < d.length; j++) mix[c]![(start + j) % total]! += d[j]!
    }
  })
  return wav(mix, RATE)
}

async function renderBars(first: number) {
  const ctx = new OfflineAudioContext(2, Math.ceil((CHUNK * BAR + TAIL) * RATE), RATE)

  const comp = ctx.createDynamicsCompressor()
  comp.threshold.value = -14
  comp.ratio.value = 4
  const out = ctx.createGain()
  out.gain.value = 0.9
  comp.connect(out).connect(ctx.destination)
  // Everything but the kick pumps under it.
  const duck = ctx.createGain()
  duck.connect(comp)

  const noise = ctx.createBuffer(1, RATE, RATE)
  const nd = noise.getChannelData(0)
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1

  const room = ctx.createConvolver()
  const ir = ctx.createBuffer(2, RATE * 2.2, RATE)
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c)
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3
  }
  room.buffer = ir
  const verb = ctx.createGain()
  verb.gain.value = 0.35
  verb.connect(room).connect(duck)

  const echo = ctx.createDelay(1)
  echo.delayTime.value = STEP * 3
  const fb = ctx.createGain()
  fb.gain.value = 0.38
  const echoPan = ctx.createStereoPanner()
  echoPan.pan.value = 0.5
  echo.connect(fb).connect(echo)
  echo.connect(echoPan).connect(duck)

  const env = (p: AudioParam, t: number, peak: number, a: number, d: number) => {
    p.setValueAtTime(0.0001, t)
    p.exponentialRampToValueAtTime(peak, t + a)
    p.exponentialRampToValueAtTime(0.0001, t + a + d)
  }
  const amp = (t: number, peak: number, a: number, d: number, dest: AudioNode, pan = 0) => {
    const g = ctx.createGain()
    g.gain.value = 0.0001
    env(g.gain, t, peak, a, d)
    if (pan) {
      const p = ctx.createStereoPanner()
      p.pan.value = pan
      g.connect(p).connect(dest)
    } else g.connect(dest)
    return g
  }
  const osc = (type: OscillatorType, f: number, t: number, len: number, into: AudioNode, detune = 0) => {
    const o = ctx.createOscillator()
    o.type = type
    o.frequency.value = f
    o.detune.value = detune
    o.connect(into)
    o.start(t)
    o.stop(t + len + 0.05)
    return o
  }
  const hiss = (t: number, len: number, type: BiquadFilterType, f: number, into: AudioNode) => {
    const s = ctx.createBufferSource()
    s.buffer = noise
    s.loop = true
    const fl = ctx.createBiquadFilter()
    fl.type = type
    fl.frequency.value = f
    s.connect(fl).connect(into)
    s.start(t, Math.random() * 0.5)
    s.stop(t + len + 0.05)
    return fl
  }

  const kick = (t: number) => {
    const o = osc('sine', 160, t, 0.4, amp(t, 1, 0.002, 0.38, comp))
    o.frequency.setValueAtTime(170, t)
    o.frequency.exponentialRampToValueAtTime(42, t + 0.12)
    hiss(t, 0.02, 'highpass', 3000, amp(t, 0.25, 0.001, 0.015, comp))
    duck.gain.setValueAtTime(0.35, t)
    duck.gain.linearRampToValueAtTime(1, t + 0.2)
  }
  const bass = (t: number, f: number, bright: number) => {
    const fl = ctx.createBiquadFilter()
    fl.type = 'lowpass'
    fl.Q.value = 7
    env(fl.frequency, t, 300 + bright * 2200, 0.004, 0.09)
    fl.connect(amp(t, 0.42, 0.003, 0.1, duck))
    osc('sawtooth', f, t, 0.12, fl)
    osc('square', f / 2, t, 0.12, fl)
  }
  const hat = (t: number, open: boolean, pan: number) =>
    hiss(t, open ? 0.16 : 0.04, 'highpass', open ? 7000 : 9000, amp(t, open ? 0.11 : 0.07, 0.001, open ? 0.14 : 0.03, duck, pan))
  const clap = (t: number, vol = 0.32) => {
    for (const dt of [0, 0.012, 0.024]) {
      const g = amp(t + dt, vol, 0.001, dt === 0.024 ? 0.16 : 0.01, duck)
      g.connect(verb)
      hiss(t + dt, 0.18, 'bandpass', 1500, g)
    }
  }
  const tom = (t: number, f: number, vol: number) => {
    const o = osc('sine', f * 1.6, t, 0.45, amp(t, vol, 0.002, 0.4, duck))
    o.frequency.exponentialRampToValueAtTime(f, t + 0.06)
    hiss(t, 0.05, 'lowpass', 900, amp(t, vol * 0.3, 0.001, 0.04, duck))
  }
  const strings = (t: number, notes: number[], len: number, peak: number, cut: number, attack = 0.006) => {
    const fl = ctx.createBiquadFilter()
    fl.type = 'lowpass'
    fl.frequency.value = cut
    const g = amp(t, peak, attack, len, duck)
    g.connect(verb)
    fl.connect(g)
    for (const n of notes) for (const d of [-14, 0, 14]) osc('sawtooth', hz(n), t, attack + len, fl, d)
    return fl
  }
  const lead = (t: number, n: number, len: number, vol: number) => {
    const fl = ctx.createBiquadFilter()
    fl.type = 'lowpass'
    fl.frequency.value = 4200
    const g = amp(t, vol, 0.004, len, duck)
    g.connect(echo)
    g.connect(verb)
    fl.connect(g)
    for (const d of [-9, 9]) osc('sawtooth', hz(n), t, len, fl, d)
    osc('square', hz(n - 12), t, len, fl)
  }
  const pluck = (t: number, n: number) => {
    const g = amp(t, 0.06, 0.002, 0.09, echo, 0)
    g.connect(duck)
    osc('square', hz(n), t, 0.1, g)
  }
  const riser = (t: number, len: number) => {
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(0.28, t + len)
    g.connect(duck)
    g.connect(verb)
    const fl = hiss(t, len, 'bandpass', 300, g)
    fl.frequency.exponentialRampToValueAtTime(9000, t + len)
    fl.Q.value = 3
    const o = osc('sawtooth', 110, t, len, amp(t + len * 0.5, 0.05, len * 0.5, 0.01, duck))
    o.frequency.exponentialRampToValueAtTime(1760, t + len)
  }
  const crash = (t: number) => {
    const g = amp(t, 0.22, 0.002, 1.8, duck)
    g.connect(verb)
    hiss(t, 1.9, 'highpass', 5000, g)
  }

  const bar = BAR
  for (let b = first; b < first + CHUNK; b++) {
    const s = section(b)
    const c = b % 4
    const t0 = (b - first) * bar
    const root = ROOTS[c]!
    const chord = CHORDS[c]!
    const lastOfPhrase = b % 4 === 3

    if (b === 8 || b === 32) crash(t0)
    if (s === 'intro') strings(t0, chord, bar, 0.09, 400 + b * 220, bar * 0.6)
    if (s === 'break') {
      strings(t0, [...chord, chord[0]! + 12], bar * 0.95, 0.1, 2600, 0.3)
      if (b >= 26) for (let i = 0; i < 16; i++) if (LEAD[c]![i]) lead(t0 + i * STEP, LEAD[c]![i]! - 12, STEP * 1.6, 0.05)
    }
    if (b === 6) riser(t0, bar * 2)
    if (b === 28) riser(t0, bar * 4)

    for (let i = 0; i < 16; i++) {
      const t = t0 + i * STEP
      const beat = i % 4
      if (s !== 'break' && beat === 0) kick(t)
      if (s === 'break' && b >= 30 && (b === 31 || i % 2 === 0)) clap(t, 0.08 + (i / 16 + (b - 30)) * 0.12)
      if ((b >= 4 || s !== 'intro') && s !== 'break' && beat !== 0) {
        const n = beat === 3 && i === 15 && lastOfPhrase ? root + 12 : root
        bass(t, hz(n), s === 'drop' ? 0.9 : s === 'a' ? 0.6 : 0.2 + (b - 4) * 0.08)
      }
      if (s !== 'break' && b >= 2) {
        hat(t, false, i % 2 ? 0.35 : -0.35)
        if (beat === 2) hat(t, true, 0)
      }
      if ((s === 'a' || s === 'drop') && (i === 4 || i === 12)) clap(t)
      if ((s === 'a' || s === 'drop') && STABS.includes(i)) strings(t, chord, STEP * 1.4, s === 'drop' ? 0.07 : 0.055, 3800)
      if (s === 'break' || (lastOfPhrase && i >= 12 && s !== 'intro')) {
        const tm = TOMS.find(([st]) => st === i)
        if (tm) tom(t, tm[1], s === 'break' ? 0.5 : 0.4)
      }
      if (s === 'drop' || (s === 'a' && b >= 16)) {
        const n = LEAD[c]![i]
        if (n) {
          let len = 1
          while (i + len < 16 && !LEAD[c]![i + len] && len < 3) len++
          lead(t, s === 'drop' ? n : n - 12, STEP * len * 0.95, s === 'drop' ? 0.085 : 0.055)
        }
      }
      if (s === 'drop' && b >= 40) pluck(t, chord[i % 3]! + 24 - (i % 4 === 3 ? 12 : 0))
    }
  }

  return ctx.startRendering()
}

/** 16-bit PCM WAV. */
function wav(data: Float32Array[], rate: number) {
  const ch = data.length
  const n = data[0]!.length
  const v = new DataView(new ArrayBuffer(44 + n * ch * 2))
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF')
  v.setUint32(4, 36 + n * ch * 2, true)
  str(8, 'WAVEfmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, ch, true)
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * ch * 2, true)
  v.setUint16(32, ch * 2, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, n * ch * 2, true)
  let o = 44
  for (let i = 0; i < n; i++)
    for (const d of data) {
      v.setInt16(o, Math.max(-1, Math.min(1, d[i]!)) * 32767, true)
      o += 2
    }
  return new Blob([v], { type: 'audio/wav' })
}
