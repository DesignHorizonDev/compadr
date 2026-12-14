// @vitest-environment node
// Every text of the console takes a style of the type scale of
// @compadr/tokens. A rule names the size of a style, never a size in pixels,
// and uses one of the three weights of the scale. A field takes a class of
// the fields: without one, the browser gives it its own size, border and
// height, which no rule of a style sheet shows.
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

function components(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return components(path)
    return entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx')
      ? [path]
      : []
  })
}

/** The classes that give a field its font, its border and its padding. */
const FIELD_CLASSES = ['select', 'search', 'ui-table-search', 'review-text']

/** The fields that the browser draws by itself, whatever the style sheet. */
const DRAWN_BY_THE_BROWSER = ['checkbox', 'radio', 'hidden']

/**
 * The fields where a person types or chooses a value, with their place. An
 * opening tag ends at the first ">" that is not the arrow of a function.
 */
function fields(): { place: string; classes: string[] }[] {
  return components(SOURCES).flatMap(file => {
    const text = readFileSync(file, 'utf8')
    return [...text.matchAll(/<(?:input|select|textarea)\b(?:=>|[^>])*>/g)]
      .filter(match => {
        const type = /\btype="([\w-]+)"/.exec(match[0])?.[1] ?? 'text'
        return !DRAWN_BY_THE_BROWSER.includes(type)
      })
      .map(match => ({
        place: `${relative(SOURCES, file)}:${text.slice(0, match.index).split('\n').length}`,
        classes: (/\bclassName="([^"]*)"/.exec(match[0])?.[1] ?? '').split(' '),
      }))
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

  it('gives every field a class of the fields', () => {
    expect(fields().length).toBeGreaterThan(10)
    const outside = fields().filter(
      field => !field.classes.some(name => FIELD_CLASSES.includes(name))
    )
    expect(outside).toEqual([])
  })
})
