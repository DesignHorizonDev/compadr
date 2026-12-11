// @vitest-environment node
// Every text of the console takes a style of the type scale of
// @compadr/tokens. A rule names the size of a style, never a size in pixels,
// and uses one of the three weights of the scale.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { typeScale } from '@compadr/tokens'
import { describe, expect, it } from 'vitest'

const SOURCES = fileURLToPath(new URL('..', import.meta.url))

function cssFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return cssFiles(path)
    return entry.name.endsWith('.css') ? [path] : []
  })
}

/** The values of a property in every style sheet, with their place. */
function declarations(property: string): { place: string; value: string }[] {
  const pattern = new RegExp(`(?<![-\\w])${property}:\\s*([^;]+);`, 'g')
  return cssFiles(SOURCES).flatMap(file => {
    const text = readFileSync(file, 'utf8')
    return [...text.matchAll(pattern)].map(match => ({
      place: `${relative(SOURCES, file)}:${text.slice(0, match.index).split('\n').length}`,
      value: (match[1] ?? '').trim(),
    }))
  })
}

describe('type scale', () => {
  it('gives every font size through a style of the scale', () => {
    const styles = Object.keys(typeScale)
    const allowed = new Set([
      'inherit',
      ...styles.map(style => `var(--compadr-type-${style}-size)`),
    ])
    const outside = declarations('font-size').filter(d => !allowed.has(d.value))
    expect(outside).toEqual([])
  })

  it('gives every line height through the scale, or 18px to a field or a count', () => {
    const allowed = new Set([
      '18px',
      ...Object.keys(typeScale).map(
        style => `var(--compadr-type-${style}-line)`
      ),
    ])
    const outside = declarations('line-height').filter(
      d => !allowed.has(d.value)
    )
    expect(outside).toEqual([])
  })

  it('uses the three weights of the scale', () => {
    const outside = declarations('font-weight').filter(
      d => !['400', '500', '600'].includes(d.value)
    )
    expect(outside).toEqual([])
  })
})
