import { describe, expect, it } from 'vitest'
import {
  findDatedRecordNames,
  isRecordFileName,
  parseAdrFileName,
  parseDatedFileName,
} from './adr-file.ts'

describe('parseAdrFileName', () => {
  it('reads the number and the slug', () => {
    expect(parseAdrFileName('0012-use-postgres.md')).toEqual({
      number: 12,
      slug: 'use-postgres',
    })
  })

  it('keeps the slug as written', () => {
    expect(parseAdrFileName('0003-Garder_le_dépôt.md')).toEqual({
      number: 3,
      slug: 'Garder_le_dépôt',
    })
  })

  it.each([
    'README.md',
    'template.md',
    '12-short-number.md',
    '0012-no-extension',
    '0012-.md',
    '0012-wrong-extension.mdx',
    '20200924-use-markdown.md',
    '2020-09-24-use-markdown.md',
    '123456-too-long.md',
    '12345-above-the-highest-number.md',
  ])('rejects %s', fileName => {
    expect(parseAdrFileName(fileName)).toBeNull()
  })

  it.each([
    ['adr-001-use-postgres.md', 1, 'use-postgres'],
    ['ADR-0012-use-postgres.md', 12, 'use-postgres'],
    ['ADR0012.md', 12, ''],
    ['adr_0012_use_postgres.md', 12, 'use_postgres'],
    ['001-use-postgres.md', 1, 'use-postgres'],
    ['00012-use-postgres.md', 12, 'use-postgres'],
    ['0012_use_postgres.md', 12, 'use_postgres'],
    ['0012.md', 12, ''],
  ])('reads %s', (fileName, number, slug) => {
    expect(parseAdrFileName(fileName)).toEqual({ number, slug })
  })
})

describe('parseDatedFileName', () => {
  it('reads the date, the slug and the name of a Log4brains record', () => {
    expect(parseDatedFileName('20200924-use-markdown.md')).toEqual({
      date: '2020-09-24',
      slug: 'use-markdown',
      name: '20200924-use-markdown',
    })
  })

  it('reads a date written with dashes', () => {
    expect(parseDatedFileName('2020-09-24-use-markdown.md')).toEqual({
      date: '2020-09-24',
      slug: 'use-markdown',
      name: '2020-09-24-use-markdown',
    })
  })

  it.each([
    '0012-use-postgres.md',
    '20201399-not-a-date.md',
    '20210229-not-a-leap-year.md',
    '20200924.md',
    '20200924-use-markdown.mdx',
    'README.md',
  ])('rejects %s', fileName => {
    expect(parseDatedFileName(fileName)).toBeNull()
  })
})

describe('isRecordFileName', () => {
  it.each([
    ['0012-use-postgres.md', true],
    ['20200924-use-markdown.md', true],
    ['index.md', false],
    ['template.md', false],
  ])('%s gives %s', (fileName, expected) => {
    expect(isRecordFileName(fileName)).toBe(expected)
  })
})

describe('findDatedRecordNames', () => {
  it('reads a name with letters outside ASCII', () => {
    expect(
      findDatedRecordNames('see [it](20200924-décision-é.md) and 2020-09-25-ça')
    ).toEqual(['20200924-décision-é', '2020-09-25-ça'])
  })
})
