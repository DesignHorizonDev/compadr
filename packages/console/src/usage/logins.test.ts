import { describe, expect, it } from 'vitest'
import { readByLogin } from './logins.ts'

describe('readByLogin', () => {
  it('gives null when the usage holds no list', () => {
    expect(readByLogin(undefined)).toBeNull()
    expect(readByLogin({ ann: 3 })).toBeNull()
    expect(readByLogin('ann')).toBeNull()
  })

  it('keeps the valid entries, the largest first and the calls without a person last', () => {
    expect(
      readByLogin([
        { login: null, credits: 40 },
        { login: 'bob', credits: 3 },
        { login: 'ann', credits: 3 },
        { login: 'cid', credits: 12 },
        { login: 'dan_acme', credits: 1 },
      ])
    ).toEqual([
      { login: 'cid', credits: 12 },
      { login: 'ann', credits: 3 },
      { login: 'bob', credits: 3 },
      { login: 'dan_acme', credits: 1 },
      { login: null, credits: 40 },
    ])
  })

  it('leaves out a malformed entry and a second entry for the same login', () => {
    expect(
      readByLogin([
        null,
        'ann',
        { credits: 2 },
        { login: '  ', credits: 2 },
        { login: 'bad login', credits: 2 },
        { login: 'eve\u001b[31m', credits: 2 },
        { login: 7, credits: 2 },
        { login: 'ann', credits: -1 },
        { login: 'ann', credits: 1.5 },
        { login: 'ann', credits: '2' },
        { login: 'ann', credits: 2 },
        { login: 'ann', credits: 5 },
        { login: null, credits: 1 },
        { login: null, credits: 6 },
      ])
    ).toEqual([
      { login: 'ann', credits: 2 },
      { login: null, credits: 1 },
    ])
  })
})
