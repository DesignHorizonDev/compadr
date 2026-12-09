import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ABOUT } from './about.ts'

describe('the text of "Local and hosted"', () => {
  it('imports nothing, so that a page bundles it alone', () => {
    const source = readFileSync(new URL('./about.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/^\s*import\s/m)
    expect(source).not.toMatch(/\bimport\(|\brequire\(/)
  })

  it('names the two modes and their commands', () => {
    expect(ABOUT.modes.map(mode => [mode.id, mode.name, mode.command])).toEqual(
      [
        ['local', 'Local console', 'npx compadr console'],
        ['hosted', 'Hosted portal', 'npx compadr portal'],
      ]
    )
    for (const mode of ABOUT.modes) {
      expect(mode.features.length).toBeGreaterThan(0)
    }
  })

  it('gives no figure, so no price, quota or volume', () => {
    const texts = [
      ABOUT.title,
      ...ABOUT.modes.flatMap(mode => [mode.summary, ...mode.features]),
      ...ABOUT.links.map(link => link.label),
    ]
    for (const text of texts) {
      expect(text).not.toMatch(/\d|[$€£%]/)
    }
  })

  it('links the pricing page of the site and the command of the portal', () => {
    expect(ABOUT.links).toEqual([
      {
        label: 'Pricing of the hosted portal',
        target: 'https://compadr.io/pricing/',
        kind: 'url',
      },
      {
        label: 'Open the portal of your team',
        target: 'npx compadr portal',
        kind: 'command',
      },
    ])
  })
})
