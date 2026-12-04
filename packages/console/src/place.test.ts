import { describe, expect, it } from 'vitest'
import { placeAddress, readPlace } from './place.ts'

describe('readPlace', () => {
  it('reads the view and the decision from the path', () => {
    expect(readPlace('/decisions/12', '?repository=billing-api')).toEqual({
      view: 'decisions',
      decision: 12,
      repository: 'billing-api',
    })
    expect(readPlace('/integrations/', '')).toEqual({ view: 'integrations' })
  })

  it('reads the report and the file from the query', () => {
    expect(
      readPlace('/files', '?report=api-main&file=src%2Fa.ts&ref=mail')
    ).toEqual({ view: 'files', report: 'api-main', file: 'src/a.ts' })
  })

  it('still reads the first form of the addresses', () => {
    expect(readPlace('/', '?view=decisions&decision=3')).toEqual({
      view: 'decisions',
      decision: 3,
    })
  })

  it('leaves out an unknown view and a decision that is not a number', () => {
    expect(readPlace('/nowhere', '?view=decisions')).toEqual({})
    expect(readPlace('/decisions/abc', '')).toEqual({ view: 'decisions' })
    expect(readPlace('/decisions/0', '')).toEqual({ view: 'decisions' })
    expect(readPlace('/', '?view=nowhere&decision=1e3')).toEqual({})
    expect(readPlace('/', '')).toEqual({})
  })
})

describe('placeAddress', () => {
  it('gives each view its path', () => {
    expect(placeAddress({})).toBe('/')
    expect(placeAddress({ view: 'drift' })).toBe('/drift')
    expect(placeAddress({ view: 'decisions', decision: 3 })).toBe(
      '/decisions/3'
    )
    expect(
      placeAddress({ view: 'files', report: 'api-main', file: 'src/a.ts' })
    ).toBe('/files?report=api-main&file=src%2Fa.ts')
  })

  it('keeps the parameters that the console does not own', () => {
    expect(
      placeAddress({ view: 'drift' }, '?view=people&decision=2&ref=mail')
    ).toBe('/drift?ref=mail')
  })

  it('gives back the place it writes', () => {
    const place = {
      view: 'files',
      repository: 'billing api',
      file: 'a b/c&d.ts',
    } as const
    const [path, query = ''] = placeAddress(place).split('?')
    expect(readPlace(path!, `?${query}`)).toEqual(place)
  })
})
