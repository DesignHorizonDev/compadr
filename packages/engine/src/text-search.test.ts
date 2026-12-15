import { afterAll, describe, expect, it } from 'vitest'
import { forEachGitLine } from './git.ts'
import { createFixtureRepo } from './testing/fixture-repo.ts'
import {
  forEachLineWithText,
  MAX_PATTERN_BYTES,
  textGroups,
} from './text-search.ts'

// Names with every character that a regular expression reads as a
// construct, a space, a leading dash and a letter outside ASCII.
const NAMES = [
  'Appendix H',
  'a.b',
  'f(x)',
  'list[0]',
  'C++',
  '-lead',
  '--long',
  'a|b',
  'x*y',
  '^top',
  'end$',
  'q?',
  '{n}',
  'm{2,3}',
  'back\\slash',
  '\\d',
  'Annexe É',
  ']',
  '}',
  ')',
  'guide.md',
  '[a-z]',
  '(group)',
  'never-present',
]

// Lines that hold a name, and lines that a name read as an expression would match.
const CODE = [
  'see Appendix H for the rule',
  'AppendixH',
  'const v = a.b',
  'const v = aXb',
  'call f(x) twice',
  'call fx twice',
  'read list[0] first',
  'read list0 first',
  'written in C++',
  'written in CCC',
  'flag -lead and --long',
  'either a|b',
  'only a here, only b there: no',
  'x*y',
  'xxy',
  'at ^top',
  'at top',
  'the end$',
  'the end',
  'why q?',
  'why q',
  'count {n} and m{2,3}',
  'count n and mm',
  'a back\\slash and a \\d',
  'a backslash and a 7',
  'Annexe É',
  'Annexe E',
  'closing ] and } and )',
  'open guide.md',
  'open guidexmd',
  'class [a-z] of (group)',
  'class q of group',
  '',
].join('\n')

const fixture = createFixtureRepo([
  {
    date: '2026-01-05T10:00:00Z',
    files: {
      'src/code.ts': CODE,
      'src/other.ts': 'nothing to find\nAppendix H again\n',
      'src/legacy.txt': 'plain f(x)\n',
      'docs/guide.md': 'Appendix H\nf(x)\n',
    },
  },
])
afterAll(() => fixture.remove())

const commit = fixture.git('rev-parse', 'HEAD').trim()

async function rowsOfManyPatterns(
  texts: readonly string[],
  pathspec: readonly string[]
): Promise<string[]> {
  const rows: string[] = []
  await forEachGitLine(
    fixture.path,
    'grep',
    [
      '-n',
      '-z',
      '-I',
      '-F',
      ...texts.flatMap(text => ['-e', text]),
      commit,
      '--',
      ...pathspec,
    ],
    row => rows.push(row),
    { okExitCodes: [1] }
  )
  return rows
}

async function rowsOfSearch(
  texts: readonly string[],
  pathspec: readonly string[]
): Promise<string[]> {
  const rows: string[] = []
  await forEachLineWithText(fixture.path, commit, texts, pathspec, row =>
    rows.push(row)
  )
  return rows
}

describe('textGroups', () => {
  it('keeps the texts in one group, without duplicates', () => {
    expect(textGroups(['a.b', 'R6a', 'a.b'])).toEqual([['a.b', 'R6a']])
    expect(textGroups([])).toEqual([])
  })

  it('starts a new group at the limit of bytes', () => {
    // Each text counts its bytes and 8 bytes of command line: "éé" counts 12.
    expect(textGroups(['éé', 'éé', 'ab', 'cd', 'x'], 24)).toEqual([
      ['éé', 'ab'],
      ['cd', 'x'],
    ])
    expect(textGroups(['a long text', 'b'], 4)).toEqual([
      ['a long text'],
      ['b'],
    ])
  })

  it('keeps every group within the default limit', () => {
    const texts = Array.from(
      { length: 40_000 },
      (_, i) => `Design note ${i} of the project`
    )
    const groups = textGroups(texts)
    expect(groups.length).toBeGreaterThan(1)
    for (const group of groups) {
      expect(Buffer.byteLength(group.join(' -e ""'))).toBeLessThanOrEqual(
        MAX_PATTERN_BYTES
      )
    }
    expect(groups.flat()).toEqual(texts)
  })
})

describe('forEachLineWithText', () => {
  it('gives the rows of git grep -F with one -e per text', async () => {
    const pathspec = ['.', ':(exclude)*.md']
    const expected = await rowsOfManyPatterns(NAMES, pathspec)
    expect(expected.length).toBeGreaterThan(15)
    expect(await rowsOfSearch(NAMES, pathspec)).toEqual(expected)
  })

  it('gives the same rows for each name alone', async () => {
    for (const name of NAMES) {
      expect(await rowsOfSearch([name], ['.']), name).toEqual(
        await rowsOfManyPatterns([name], ['.'])
      )
    }
    // Two git commands per name: a busy machine takes more than the default
    // five seconds.
  }, 30_000)

  it('finds no line that a name read as an expression would match', async () => {
    const rows = await rowsOfSearch(NAMES, ['src/code.ts'])
    const contents = rows.map(row => row.split('\0')[2])
    for (const line of [
      'AppendixH',
      'const v = aXb',
      'call fx twice',
      'read list0 first',
      'written in CCC',
      'only a here, only b there: no',
      'xxy',
      'at top',
      'the end',
      'why q',
      'count n and mm',
      'a backslash and a 7',
      'Annexe E',
      'open guidexmd',
      'class q of group',
    ]) {
      expect(contents, line).not.toContain(line)
    }
  })

  it('keeps the pathspec', async () => {
    const rows = await rowsOfSearch(['Appendix H'], ['*.md'])
    expect(rows).toEqual([`${commit}:docs/guide.md\u00001\u0000Appendix H`])
  })

  it('finds the same lines with more texts than one command holds', async () => {
    const absent = Array.from(
      { length: 12_000 },
      (_, i) => `Design note ${i} of the project (draft)`
    )
    // The names are spread over the commands.
    const texts = absent.flatMap((text, i) =>
      i % 400 === 0 && NAMES[i / 400] !== undefined
        ? [NAMES[i / 400]!, text]
        : text
    )
    expect(textGroups(texts).length).toBeGreaterThan(1)
    const rows = await rowsOfSearch(texts, ['.'])
    const expected = await rowsOfManyPatterns(NAMES, ['.'])
    expect([...new Set(rows)].sort()).toEqual([...expected].sort())
  }, 30_000)

  it('searches nothing without a text', async () => {
    expect(await rowsOfSearch([], ['.'])).toEqual([])
  })
})

describe('forEachLineWithText on a very long line', () => {
  // One line of 300 000 characters that holds short names thousands of
  // times, as a page with an embedded image does.
  const SHORT = ['K3', 'M7', 'T2a', 'W9', 'Z5']
  const ABSENT = Array.from({ length: 12 }, (_, i) => `design-note-${i}.md`)
  const alphabet =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let state = 7
  const embedded = Array.from({ length: 300_000 }, () => {
    state = (state * 1103515245 + 12345) & 0x7fffffff
    return alphabet[(state >> 16) % alphabet.length]
  }).join('')
  const page = createFixtureRepo([
    {
      date: '2026-01-05T10:00:00Z',
      files: {
        'site/page.html': `<p>T2a</p>\n<img src="data:image/png;base64,${embedded}">\n<p>none</p>\n`,
      },
    },
  ])
  afterAll(() => page.remove())

  it('gives the output of git grep -F with one -e per text', async () => {
    const head = page.git('rev-parse', 'HEAD').trim()
    const texts = [...SHORT, ...ABSENT]
    const expected = page.git(
      'grep',
      '-n',
      '-z',
      '-I',
      '-F',
      ...texts.flatMap(text => ['-e', text]),
      head,
      '--',
      '.'
    )
    const rows: string[] = []
    await forEachLineWithText(page.path, head, texts, ['.'], row =>
      rows.push(row)
    )
    expect(rows).toHaveLength(2)
    expect(rows[1]!.length).toBeGreaterThan(300_000)
    expect(rows.map(row => `${row}\n`).join('')).toBe(expected)
  }, 30_000)
})
