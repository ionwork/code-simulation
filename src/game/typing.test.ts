import { describe, expect, it } from 'vitest'
import { ARROWS, bossLines, droneSeq, droneWindow, findTarget, FINAL_TEXTS, pickRow, pickShort, pickText, regenFor, runSpeed, SHORT, TEXTS, wpm } from './typing'

describe('Code-Simulation (Agenten-Shooter)', () => {
  it('lebende Agenten haben nie denselben Anfangsbuchstaben', () => {
    for (let wave = 0; wave < 8; wave++) {
      const taken = new Set<string>()
      for (let i = 0; i < 6; i++) {
        const t = pickText(wave, taken)
        expect(taken.has(t[0]!)).toBe(false)
        taken.add(t[0]!)
      }
    }
  })

  it('jede Stufe hat genug verschiedene Anfangsbuchstaben', () => {
    for (const tier of TEXTS) expect(new Set(tier.map((t) => t[0])).size).toBeGreaterThanOrEqual(8)
  })

  it('Zielwahl: nächster lebender Agent mit passendem Buchstaben', () => {
    const agents = [
      { text: 'kabel', z: 12, alive: true },
      { text: 'kugel', z: 6, alive: false },
      { text: 'daten', z: 4, alive: true },
    ]
    expect(findTarget(agents, 'k')).toBe(0)
    expect(findTarget(agents, 'd')).toBe(2)
    expect(findTarget(agents, 'x')).toBe(-1)
  })

  it('WPM: 5 Zeichen = 1 Wort', () => {
    expect(wpm(250, 60000)).toBe(50)
    expect(wpm(10, 0)).toBe(0)
  })

  it('schneller tippen = schneller laufen, mit Obergrenze', () => {
    expect(runSpeed(80, 0, 0)).toBeGreaterThan(runSpeed(30, 0, 0))
    expect(runSpeed(1000, 20, 10)).toBe(30)
  })

  it('Boss bekommt verschiedene Sätze', () => {
    const lines = bossLines(5)
    expect(new Set(lines).size).toBe(5)
  })

  it('Buchstabenreihe: fehlender Buchstabe nie der erste und immer im Wort', () => {
    for (let i = 0; i < 200; i++) {
      const { word, missing } = pickRow()
      expect(word.length).toBeGreaterThanOrEqual(5)
      expect(missing).toBeGreaterThanOrEqual(1)
      expect(missing).toBeLessThan(word.length)
    }
  })

  it('Regeneration sinkt von Welle zu Welle, im Finale keine', () => {
    expect(regenFor(0)).toBe(1)
    for (let w = 1; w <= 4; w++) expect(regenFor(w)).toBeLessThan(regenFor(w - 1))
    expect(regenFor(4)).toBe(0)
  })

  it('Finaler Schwarm: nur 2-3 Buchstaben, genug verschiedene Anfänge', () => {
    for (const w of SHORT) expect(w.length).toBeLessThanOrEqual(3)
    expect(new Set(SHORT.map((w) => w[0])).size).toBeGreaterThanOrEqual(18)
    const taken = new Set<string>()
    for (let i = 0; i < 8; i++) taken.add(pickShort(taken)[0]!)
    expect(taken.size).toBe(8)
  })

  it('Drohne: mehr Pfeile und weniger Zeit in späteren Wellen', () => {
    expect(droneSeq(0)).toHaveLength(3)
    expect(droneSeq(4)).toHaveLength(7)
    for (const a of droneSeq(4)) expect(ARROWS).toContain(a)
    expect(droneWindow(4)).toBeLessThan(droneWindow(0))
  })

  it('Endboss nimmt seine eigenen Sätze', () => {
    for (const l of bossLines(4, Math.random, FINAL_TEXTS)) expect(FINAL_TEXTS).toContain(l)
  })
})
