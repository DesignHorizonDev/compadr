// @vitest-environment node
// A table of the class "signals" sits in a frame that scrolls sideways when
// the table is wider. Each of these tables is marked "signals-stack": in a
// narrow frame it shows a row as a block, and its markup names the roles
// that a row shown as a block would lose.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const SOURCES = fileURLToPath(new URL('..', import.meta.url))

function components(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return components(path)
    return entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx')
      ? [path]
      : []
  })
}

/** The markup of every table of the class "signals", with its file. */
function signalTables(): { file: string; markup: string }[] {
  return components(SOURCES).flatMap(path => {
    const text = readFileSync(path, 'utf8')
    return [...text.matchAll(/<table\b[\s\S]*?<\/table>/g)]
      .map(match => match[0])
      .filter(markup => /className="signals[ "]/.test(markup))
      .map(markup => ({ file: relative(SOURCES, path), markup }))
  })
}

describe('tables in a frame that scrolls', () => {
  it('finds the tables of the console', () => {
    expect(signalTables().length).toBeGreaterThan(0)
  })

  it('marks each table as one that stacks its rows in a narrow frame', () => {
    const plain = signalTables()
      .filter(
        table => !/<table\s+className="signals signals-stack/.test(table.markup)
      )
      .map(table => table.file)
    expect(plain).toEqual([])
  })

  it('names the role of the table, of each row and of each cell', () => {
    const unnamed = signalTables().flatMap(({ file, markup }) => {
      const opening = [
        ...markup.matchAll(/<(table|thead|tbody|tr|th|td)\b[^>]*>/g),
      ]
      return opening
        .filter(tag => !/\brole="/.test(tag[0]))
        .map(tag => `${file}: <${tag[1]}>`)
    })
    expect(unnamed).toEqual([])
  })

  it('stacks the rows from the width of the frame, not of the window', () => {
    const css = readFileSync(join(SOURCES, 'styles/shell.css'), 'utf8')
    expect(css).toMatch(
      /\.table-wrap:has\(\.signals-stack\)\s*\{\s*container-type: inline-size;/
    )
    expect(css).toMatch(
      /@container \(max-width: 560px\)\s*\{[\s\S]*?\.signals-stack td\s*\{\s*display: block;/
    )
  })

  it('keeps the header of a stacked table in the accessibility tree', () => {
    const css = readFileSync(join(SOURCES, 'styles/shell.css'), 'utf8')
    const header = /\.signals-stack thead\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    // The header leaves the screen by a clip, never by "display: none".
    expect(header).toContain('clip-path: inset(50%)')
    expect(header).not.toContain('display: none')
  })
})

describe('the shared table with stacked rows', () => {
  const css = readFileSync(join(SOURCES, 'ui/ui.css'), 'utf8')

  it('keeps a header without a sort button in the accessibility tree', () => {
    const rule =
      /\.ui-table-stack th:not\(:has\(\.ui-table-sort, input\)\),\s*\.ui-table-stack thead:not\(:has\(\.ui-table-sort, input\)\)\s*\{([^}]*)\}/.exec(
        css
      )?.[1]
    expect(rule).toContain('clip-path: inset(50%)')
    expect(rule).toContain('position: absolute')
  })

  it('writes "Sort by" only in a header with a sort button', () => {
    const selectors = [...css.matchAll(/([^{}]*)\{([^}]*)\}/g)]
      .filter(([, , body]) => body!.includes("content: 'Sort by'"))
      .map(([, selector]) => selector!.replace(/\/\*[\s\S]*?\*\//g, '').trim())
    expect(selectors).toEqual([
      '.ui-table-stack thead:has(.ui-table-sort) tr::before',
    ])
  })

  it('hides no header and no column header by "display: none"', () => {
    const hidden = [...css.matchAll(/([^{}]*)\{([^}]*)\}/g)]
      .filter(
        ([, selector, body]) =>
          /\.ui-table-stack (?:thead|th)\b/.test(selector!) &&
          body!.includes('display: none')
      )
      .map(([, selector]) => selector!.trim())
    expect(hidden).toEqual([])
  })
})
