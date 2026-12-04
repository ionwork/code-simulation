/**
 * Sound for the simulation. Effects are synthesised with Web Audio, so no sound files ship.
 * The music is your own track: it runs through a bus that can stutter, skip and choke when you get hit.
 */
import type { YouTubeTrack } from './youtube'

export type GameAudio = ReturnType<typeof createAudio>

export function createAudio() {
  const ctx = new AudioContext()
  const master = ctx.createGain()
  master.gain.value = 0.9
  master.connect(ctx.destination)
  const sfx = ctx.createGain()
  sfx.gain.value = 0.8
  sfx.connect(master)

  // White noise, reused by every effect that needs hiss or crunch.
  const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
  const nd = noise.getChannelData(0)
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1

  const crush = ctx.createWaveShaper()
  const curve = new Float32Array(1024)
  for (let i = 0; i < curve.length; i++) {
    const x = (i / curve.length) * 2 - 1
    curve[i] = Math.round(Math.tanh(x * 6) * 6) / 6
  }
  crush.curve = curve
  crush.connect(sfx)

  const env = (g: GainNode, t: number, peak: number, attack: number, dur: number) => {
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(peak, t + attack)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  }
  const tone = (type: OscillatorType, f0: number, f1: number, dur: number, vol: number, dest: AudioNode = sfx, delay = 0) => {
    const t = ctx.currentTime + delay
    const o = ctx.createOscillator()
    const g = ctx.createGain()
    o.type = type
    o.frequency.setValueAtTime(f0, t)
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur)
    env(g, t, vol, 0.005, dur)
    o.connect(g).connect(dest)
    o.start(t)
    o.stop(t + dur + 0.05)
  }
  const hiss = (dur: number, vol: number, type: BiquadFilterType, f0: number, f1: number, dest: AudioNode = sfx, attack = 0.005) => {
    const t = ctx.currentTime
    const s = ctx.createBufferSource()
    s.buffer = noise
    s.loop = true
    const f = ctx.createBiquadFilter()
    f.type = type
    f.frequency.setValueAtTime(f0, t)
    f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur)
    const g = ctx.createGain()
    env(g, t, vol, attack, dur)
    s.connect(f).connect(g).connect(dest)
    s.start(t, Math.random())
    s.stop(t + dur + 0.05)
  }

  // ---- Music bus: filter, then a stutter delay that only opens on hits ----
  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.value = 18000
  const musicGain = ctx.createGain()
  musicGain.gain.value = 0
  const stutter = ctx.createDelay(1)
  stutter.delayTime.value = 0.075
  const feedback = ctx.createGain()
  feedback.gain.value = 0
  const wet = ctx.createGain()
  wet.gain.value = 0
  filter.connect(musicGain).connect(master)
  filter.connect(stutter)
  stutter.connect(feedback).connect(stutter)
  stutter.connect(wet).connect(musicGain)

  let el: HTMLAudioElement | null = null
  let url = ''
  let lagUntil = 0
  let droneHum: { stop: () => void } | null = null
  let yt: YouTubeTrack | null = null

  return {
    ctx,
    resume: () => void ctx.resume(),
    /** Your track. Starts muted and fades in through update(). */
    setTrack(next: string) {
      yt?.destroy()
      yt = null
      url = next
      if (el) {
        el.pause()
        el.src = next
      } else {
        el = new Audio(next)
        el.loop = true
        el.preservesPitch = false
        el.crossOrigin = 'anonymous'
        ctx.createMediaElementSource(el).connect(filter)
      }
      void el.play().catch(() => {})
    },
    /** The official track via YouTube instead of a file. */
    setYouTube(next: YouTubeTrack) {
      yt = next
      el?.pause()
    },
    play() {
      void ctx.resume()
      yt?.play()
      if (el?.paused) void el.play().catch(() => {})
    },
    trackUrl: () => url,
    /** Back to the start of the track, for a new try. */
    restart() {
      if (el) el.currentTime = 0
      yt?.restart()
    },
    /** Called every frame. rate is the playback speed the game wants right now. */
    update(gain: number, cutoff: number, rate: number) {
      const t = ctx.currentTime
      musicGain.gain.setTargetAtTime(gain, t, 0.4)
      filter.frequency.setTargetAtTime(cutoff, t, 0.2)
      yt?.update(gain, rate)
      if (el) el.playbackRate = performance.now() < lagUntil ? 0.62 + Math.random() * 0.2 : rate
    },
    /** A hit makes the track skip back like a scratched disc, echo-stutter and choke. */
    musicHit(hard = false) {
      const t = ctx.currentTime
      lagUntil = performance.now() + (hard ? 900 : 380)
      wet.gain.cancelScheduledValues(t)
      feedback.gain.cancelScheduledValues(t)
      wet.gain.setValueAtTime(1, t)
      feedback.gain.setValueAtTime(0.82, t)
      wet.gain.setTargetAtTime(0, t + 0.25, 0.18)
      feedback.gain.setTargetAtTime(0, t + 0.25, 0.18)
      filter.frequency.setValueAtTime(700, t)
      yt?.hit(hard)
      if (!el) return
      const jumps = hard ? 6 : 3
      for (let i = 0; i < jumps; i++)
        setTimeout(() => {
          if (el && el.currentTime > 0.2) el.currentTime -= 0.11
        }, i * 85)
    },

    // ---- Effects ----
    tick: () => tone('square', 1500 + Math.random() * 500, 900, 0.03, 0.035),
    miss: () => {
      tone('sawtooth', 120, 70, 0.14, 0.16, crush)
      hiss(0.06, 0.12, 'highpass', 3000, 1500)
    },
    shot: () => {
      hiss(0.16, 0.55, 'highpass', 2500, 400)
      tone('sine', 150, 38, 0.22, 0.75)
      tone('square', 1100, 90, 0.09, 0.12, crush)
    },
    bigShot: () => {
      hiss(0.6, 0.7, 'lowpass', 6000, 120)
      tone('sine', 90, 25, 0.7, 0.9)
      tone('sawtooth', 600, 40, 0.5, 0.25, crush)
    },
    hit: () => {
      hiss(0.4, 0.9, 'bandpass', 900, 160, crush)
      tone('sawtooth', 70, 28, 0.45, 0.5, crush)
      tone('square', 2400, 300, 0.12, 0.12)
    },
    spawn: () => tone('sine', 2400, 260, 0.3, 0.05),
    boss: () => {
      tone('sawtooth', 38, 55, 2.4, 0.3, crush)
      tone('sawtooth', 39.5, 57, 2.4, 0.25)
      hiss(2.4, 0.3, 'bandpass', 150, 3500, sfx, 1.6)
    },
    slowmo: () => {
      tone('sine', 700, 60, 1.1, 0.35)
      hiss(1.2, 0.25, 'bandpass', 4000, 200)
    },
    dodged: () => hiss(0.45, 0.5, 'bandpass', 300, 4500),
    space: () => tone('triangle', 220 + Math.random() * 60, 180, 0.06, 0.12),
    droneOn() {
      droneHum?.stop()
      const t = ctx.currentTime
      const o = ctx.createOscillator()
      const lfo = ctx.createOscillator()
      const lg = ctx.createGain()
      const g = ctx.createGain()
      o.type = 'sawtooth'
      o.frequency.value = 95
      lfo.frequency.value = 22
      lg.gain.value = 18
      lfo.connect(lg).connect(o.frequency)
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(0.08, t + 0.5)
      o.connect(g).connect(crush)
      o.start(t)
      lfo.start(t)
      droneHum = {
        stop: () => {
          const s = ctx.currentTime
          g.gain.setTargetAtTime(0.0001, s, 0.05)
          o.stop(s + 0.3)
          lfo.stop(s + 0.3)
        },
      }
    },
    droneOff() {
      droneHum?.stop()
      droneHum = null
    },
    beep: () => {
      tone('square', 1320, 1320, 0.07, 0.09)
      tone('square', 1760, 1760, 0.07, 0.09, sfx, 0.09)
    },
    arrowOk: () => tone('square', 900, 1800, 0.08, 0.1),
    zap: () => {
      tone('square', 1700, 70, 0.3, 0.2, crush)
      hiss(0.35, 0.6, 'highpass', 5000, 300)
    },
    laser: () => {
      tone('sawtooth', 2600, 180, 0.4, 0.25, crush)
      tone('sine', 3200, 400, 0.4, 0.15)
    },
    breach: () => {
      hiss(1.1, 0.8, 'highpass', 200, 8000)
      tone('sine', 85, 26, 1, 0.9)
    },
    dive: () => {
      hiss(1.6, 0.5, 'bandpass', 250, 5000, sfx, 1.3)
      tone('sine', 60, 900, 1.7, 0.2)
    },
    chime: () => {
      tone('sine', 880, 880, 0.6, 0.25)
      tone('sine', 1320, 1320, 0.7, 0.2, sfx, 0.06)
      tone('sine', 1760, 1760, 0.8, 0.15, sfx, 0.12)
    },
    win: () => {
      ;[523, 659, 784, 1047, 1319].forEach((f, i) => tone('triangle', f, f, 1.2, 0.2, sfx, i * 0.12))
      hiss(2.5, 0.4, 'highpass', 8000, 500)
    },
    death: () => {
      hiss(2.2, 0.9, 'lowpass', 8000, 60, crush)
      tone('sawtooth', 220, 20, 2.4, 0.5, crush)
    },
  }
}
