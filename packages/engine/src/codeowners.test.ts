import { describe, expect, it } from 'vitest'
import {
  codeownersFile,
  ownerPatternMatcher,
  parseCodeowners,
} from './codeowners.ts'

describe('codeownersFile', () => {
  it('finds the file where the hosts look first', () => {
    expect(codeownersFile(new Set(['CODEOWNERS', '.github/CODEOWNERS']))).toBe(
      '.github/CODEOWNERS'
    )
    expect(codeownersFile(new Set(['docs/CODEOWNERS']))).toBe('docs/CODEOWNERS')
    expect(codeownersFile(new Set(['src/CODEOWNERS']))).toBeNull()
  })
})

describe('ownerPatternMatcher', () => {
  it('reads the patterns as the hosts do', () => {
    const cases: [string, string, boolean][] = [
      ['*', 'src/billing/invoice.ts', true],
      ['*.js', 'src/deep/a.js', true],
      ['*.js', 'src/a.ts', false],
      ['/docs/', 'docs/guide/a.md', true],
      ['/docs/', 'src/docs/a.md', false],
      ['docs/', 'src/docs/a.md', true],
      ['apps', 'packages/apps/web/a.ts', true],
      ['/build/logs/', 'build/logs/a.log', true],
      ['docs/*', 'docs/a.md', true],
      ['docs/*', 'docs/guide/a.md', true],
      ['docs/*.md', 'docs/guide/a.md', false],
      ['/packages/billing', 'packages/billing/src/a.ts', true],
      ['/packages/billing', 'packages/billing-old/a.ts', false],
      ['**/logs', 'deep/er/logs/a.log', true],
      ['/src/**/test.ts', 'src/a/b/test.ts', true],
      ['package.json', 'packages/x/package.json', true],
    ]
    for (const [pattern, file, expected] of cases) {
      expect([pattern, file, ownerPatternMatcher(pattern)(file)]).toEqual([
        pattern,
        file,
        expected,
      ])
    }
  })
})

describe('parseCodeowners', () => {
  const owners = parseCodeowners(
    [
      '# The platform team owns what no other rule names.',
      '*            @acme/platform',
      '/src/billing/   @acme/payments @ada   # two owners',
      '/src/billing/generated/',
      '[Docs]',
      '!/src/legacy/ @nobody',
      '/docs/my\\ notes/ docs@example.com',
      '',
    ].join('\n')
  )

  it('gives the owners of the last rule that matches', () => {
    expect(owners('README.md')).toEqual(['@acme/platform'])
    expect(owners('src/billing/invoice.ts')).toEqual(['@acme/payments', '@ada'])
    expect(owners('docs/my notes/a.md')).toEqual(['docs@example.com'])
  })

  it('gives no owner under a rule without owner', () => {
    expect(owners('src/billing/generated/client.ts')).toEqual([])
  })

  it('leaves out a section header and a negated pattern', () => {
    expect(owners('src/legacy/a.ts')).toEqual(['@acme/platform'])
  })

  it('gives no owner when no rule matches', () => {
    expect(parseCodeowners('/docs/ @acme/docs\n')('src/a.ts')).toEqual([])
  })
})
