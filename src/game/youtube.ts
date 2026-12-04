/**
 * The official track through YouTube's embedded player: YouTube licenses the music, nothing is hosted here.
 * The player is invisible and lets clicks through, so typing keeps focus. Where the browser refuses to start it
 * without a tap inside the player (iOS), it shows up for that one tap, only before the track has ever run, and hides
 * for good once it runs. Hits seek (the player buffers for a moment); that never brings it back.
 * Hits make it skip back, choke and slow down. The echo stutter of the own-file bus is not possible here (the audio stays inside YouTube).
 */
type YTPlayer = {
  playVideo(): void
  getPlayerState(): number
  setVolume(v: number): void
  setPlaybackRate(r: number): void
  getCurrentTime(): number
  seekTo(s: number, allowSeekAhead: boolean): void
}
declare global {
  interface Window {
    YT?: { Player: new (el: HTMLElement, opts: object) => YTPlayer }
    onYouTubeIframeAPIReady?: () => void
  }
}

/** Juno Reactor, The Matrix Reloaded: The Album (Warner upload, embedding allowed). */
export const OFFICIAL = { id: 'PB9Mi_hf7og', name: 'Mona Lisa Overdrive · Juno Reactor' }

export type YouTubeTrack = ReturnType<typeof createYouTubeTrack>

export function createYouTubeTrack(id: string, onFail: () => void) {
  const box = document.createElement('div')
  box.style.cssText =
    'position:fixed;left:50%;bottom:16px;width:192px;height:108px;margin-left:-96px;z-index:100;pointer-events:none;opacity:0;border:1px solid #00ff66'
  const show = (on: boolean) => {
    box.style.opacity = on ? '1' : '0'
    box.style.pointerEvents = on ? 'auto' : 'none'
  }
  const slot = document.createElement('div')
  box.append(slot)
  document.body.append(box)

  let player: YTPlayer | null = null
  let ready = false
  let want = false
  let state = -1
  let ran = false
  let vol = -1
  let rate = -1
  let lagUntil = 0

  const build = () => {
    if (!box.isConnected) return
    player = new window.YT!.Player(slot, {
      width: '192',
      height: '108',
      videoId: id,
      playerVars: { controls: 0, disablekb: 1, loop: 1, playlist: id, playsinline: 1, rel: 0 },
      events: {
        onReady: () => {
          ready = true
          if (want) player!.playVideo()
        },
        onError: onFail,
        onStateChange: (e: { data: number }) => {
          state = e.data
          if (state === 1) {
            ran = true
            show(false)
          }
        },
      },
    })
  }
  if (window.YT?.Player) build()
  else {
    const prev = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => {
      prev?.()
      build()
    }
    if (!document.querySelector('script[src*="youtube.com/iframe_api"]')) {
      const s = document.createElement('script')
      s.src = 'https://www.youtube.com/iframe_api'
      s.onerror = onFail
      document.head.append(s)
    }
  }

  return {
    play() {
      want = true
      // Called on every key: only when it is really stopped (not playing, not buffering after a hit).
      if (!ready || state === 1 || state === 3) return
      player!.playVideo()
      if (!ran) setTimeout(() => !ran && show(true), 1500)
    },
    restart() {
      if (ready) player!.seekTo(0, true)
    },
    /** Per frame; only changed values reach the player. YouTube knows only steps of 0.25 for the speed. */
    update(gain: number, r: number) {
      if (!ready) return
      const lag = performance.now() < lagUntil
      const v = Math.round((lag ? gain * 0.35 : gain) * 100)
      const pr = lag ? 0.75 : r < 0.62 ? 0.5 : r < 0.9 ? 0.75 : 1
      if (v !== vol) player!.setVolume((vol = v))
      if (pr !== rate) player!.setPlaybackRate((rate = pr))
    },
    /** A hit: the track jumps back like a scratched disc and chokes for a moment. */
    hit(hard: boolean) {
      lagUntil = performance.now() + (hard ? 900 : 380)
      if (!ready) return
      for (let i = 0; i < (hard ? 3 : 2); i++)
        setTimeout(() => {
          const t = player!.getCurrentTime()
          if (t > 1) player!.seekTo(t - 0.35, true)
        }, i * 130)
    },
    destroy() {
      box.remove()
    },
  }
}
