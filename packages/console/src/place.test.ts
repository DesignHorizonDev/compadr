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
    expect(readPlace('/nowhere', '?view=decisions')).toEqual({
      unknown: '/nowhere',
    })
    expect(readPlace('/decisions/abc', '')).toEqual({ view: 'decisions' })
    expect(readPlace('/decisions/0', '')).toEqual({ view: 'decisions' })
    expect(readPlace('/', '?view=nowhere&decision=1e3')).toEqual({})
    expect(readPlace('/', '')).toEqual({})
  })
})

describe('readPlace, other names', () => {
  it('reads a former name of a view as the view', () => {
    expect(readPlace('/ai-credits', '')).toEqual({ view: 'usage' })
    expect(placeAddress(readPlace('/ai-credits', ''))).toBe('/usage')
  })

  it('reads a former name in the first form of the address', () => {
    expect(readPlace('/', '?view=ai-credits')).toEqual({ view: 'usage' })
    expect(placeAddress(readPlace('/', '?view=ai-credits'))).toBe('/usage')
  })

  it('keeps the path of an unknown page in its address', () => {
    const place = readPlace('/no/such/page/', '?repository=billing-api')
    expect(place).toEqual({
      unknown: '/no/such/page',
      repository: 'billing-api',
    })
    expect(placeAddress(place)).toBe('/no/such/page?repository=billing-api')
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

describe('the address of a feature', () => {
  it('reads a declared feature and a proposed one', () => {
    expect(readPlace('/features/trash', '')).toEqual({
      view: 'feature-map',
      feature: { id: 'trash', proposed: false },
    })
    expect(
      readPlace('/features/proposed/billing', '?repository=atlas')
    ).toEqual({
      view: 'feature-map',
      feature: { id: 'billing', proposed: true },
      repository: 'atlas',
    })
  })

  it('names no page for a path that is not a feature', () => {
    expect(readPlace('/features/Trash', '')).toEqual({
      unknown: '/features/Trash',
    })
    expect(readPlace('/features/proposed', '')).toEqual({
      view: 'feature-map',
      feature: { id: 'proposed', proposed: false },
    })
    expect(readPlace('/features/a/b', '')).toEqual({ unknown: '/features/a/b' })
  })

  it('writes the address of a feature, and of the map without one', () => {
    expect(
      placeAddress({
        view: 'feature-map',
        feature: { id: 'trash', proposed: false },
        repository: 'atlas',
      })
    ).toBe('/features/trash?repository=atlas')
    expect(
      placeAddress({
        view: 'feature-map',
        feature: { id: 'billing', proposed: true },
      })
    ).toBe('/features/proposed/billing')
    expect(placeAddress({ view: 'feature-map' })).toBe('/feature-map')
  })

  it('opens the map at /features, and writes its own address', () => {
    expect(readPlace('/features', '?repository=atlas')).toEqual({
      view: 'feature-map',
      repository: 'atlas',
    })
    expect(placeAddress(readPlace('/features', ''))).toBe('/feature-map')
  })

  it('reads and writes the feature that the Drift view shows alone', () => {
    const place = readPlace('/drift', '?feature=proposed/vfs&repository=pebble')
    expect(place).toEqual({
      view: 'drift',
      repository: 'pebble',
      feature: { id: 'vfs', proposed: true },
    })
    expect(placeAddress(place)).toBe(
      '/drift?repository=pebble&feature=proposed%2Fvfs'
    )
    expect(readPlace('/drift', '?feature=Not%20an%20id')).toEqual({
      view: 'drift',
    })
    // Another view leaves the parameter out.
    expect(placeAddress(readPlace('/decisions', '?feature=trash'))).toBe(
      '/decisions'
    )
  })
})
