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
  const matches = (pattern: string, file: string) =>
    ownerPatternMatcher(pattern)(file)
  const check = (cases: [string, string, boolean][]) => {
    for (const [pattern, file, expected] of cases) {
      expect([pattern, file, matches(pattern, file)]).toEqual([
        pattern,
        file,
        expected,
      ])
    }
  }

  it('matches every file with *', () => {
    check([
      ['*', 'README.md', true],
      ['*', 'src/billing/invoice.ts', true],
    ])
  })

  it('matches an extension at any depth with *.ext', () => {
    check([
      ['*.js', 'a.js', true],
      ['*.js', 'src/deep/a.js', true],
      ['*.js', 'src/a.ts', false],
      ['*.js', 'src/a.js.map', false],
    ])
  })

  it('matches a name without slash at any depth, as a file or as a folder', () => {
    check([
      ['package.json', 'package.json', true],
      ['package.json', 'packages/x/package.json', true],
      ['apps', 'apps/web/a.ts', true],
      ['apps', 'packages/apps/web/a.ts', true],
      ['apps', 'packages/apps-old/a.ts', false],
    ])
  })

  it('matches every file under a folder at any depth with dir/', () => {
    check([
      ['docs/', 'docs/a.md', true],
      ['docs/', 'docs/guide/a.md', true],
      ['docs/', 'src/docs/a.md', true],
      // The pattern names a folder: a file of that name is not matched.
      ['docs/', 'src/docs', false],
    ])
  })

  it('starts at the root with a leading slash', () => {
    check([
      ['/docs/', 'docs/guide/a.md', true],
      ['/docs/', 'src/docs/a.md', false],
      ['/build/logs/', 'build/logs/a.log', true],
      ['/build/logs/', 'deep/build/logs/a.log', false],
      ['/packages/billing', 'packages/billing/src/a.ts', true],
      ['/packages/billing', 'packages/billing-old/a.ts', false],
      ['/LICENSE', 'LICENSE', true],
      ['/LICENSE', 'docs/LICENSE', false],
    ])
  })

  it('starts at the root when a slash stands inside the pattern', () => {
    check([
      ['src/billing', 'src/billing/a.ts', true],
      ['src/billing', 'packages/src/billing/a.ts', false],
    ])
  })

  it('matches the files of one level only with dir/*', () => {
    check([
      ['docs/*', 'docs/a.md', true],
      ['docs/*', 'docs/guide/a.md', false],
      ['/docs/*', 'docs/guide/a.md', false],
      ['/apps/*/', 'apps/web/src/a.ts', true],
    ])
  })

  it('matches a folder whose name a wildcard completes', () => {
    check([
      ['/blocks/loki*', 'blocks/loki.yaml', true],
      ['/blocks/loki*', 'blocks/loki-promtail/README.md', true],
      ['/blocks/loki*', 'blocks/tempo/README.md', false],
      ['docs/*.md', 'docs/a.md', true],
      ['docs/*.md', 'docs/guide/a.md', false],
    ])
  })

  it('matches any number of folders with **', () => {
    check([
      ['**/logs', 'logs/a.log', true],
      ['**/logs', 'deep/er/logs/a.log', true],
      ['/src/**', 'src/a.ts', true],
      ['/src/**', 'src/a/b/c.ts', true],
      ['/src/**', 'lib/src/a.ts', false],
      ['/src/**/test.ts', 'src/test.ts', true],
      ['/src/**/test.ts', 'src/a/b/test.ts', true],
      ['/src/**/test.ts', 'src/a/b/other.ts', false],
      ['/src/**/*.md', 'src/a/b/c.md', true],
    ])
  })

  it('matches one character of a name with ?', () => {
    check([
      ['/v?/api.ts', 'v1/api.ts', true],
      ['/v?/api.ts', 'v10/api.ts', false],
    ])
  })

  it('reads the other characters as they are', () => {
    check([
      ['/src/a+b(1).ts', 'src/a+b(1).ts', true],
      ['/src/a.ts', 'src/abts', false],
    ])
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
      '^[Optional]',
      '!/src/legacy/ @nobody',
      '/src/[a-c]*/ @nobody',
      '\\#notes/ @nobody',
      '/docs/my\\ notes/ docs@example.com',
      '/docs/* @acme/docs',
      '',
    ].join('\r\n')
  )

  it('gives the owners of the last rule that matches', () => {
    expect(owners('README.md')).toEqual(['@acme/platform'])
    expect(owners('src/billing/invoice.ts')).toEqual(['@acme/payments', '@ada'])
  })

  it('reads a space that a backslash escapes, and an address', () => {
    expect(owners('docs/my notes/a.md')).toEqual(['docs@example.com'])
  })

  it('gives a nested file to the rule before a rule of one level', () => {
    expect(owners('docs/a.md')).toEqual(['@acme/docs'])
    expect(owners('docs/guide/a.md')).toEqual(['@acme/platform'])
  })

  it('gives no owner under a rule without owner', () => {
    expect(owners('src/billing/generated/client.ts')).toEqual([])
  })

  it('leaves out a section header', () => {
    expect(owners('Docs')).toEqual(['@acme/platform'])
    expect(owners('Optional')).toEqual(['@acme/platform'])
  })

  it('leaves out a negated pattern', () => {
    expect(owners('src/legacy/a.ts')).toEqual(['@acme/platform'])
  })

  it('leaves out a pattern with a character range', () => {
    expect(owners('src/apps/a.ts')).toEqual(['@acme/platform'])
    expect(owners('src/[a-c]x/a.ts')).toEqual(['@acme/platform'])
  })

  it('leaves out a pattern that a backslash escapes to start with #', () => {
    expect(owners('#notes/a.md')).toEqual(['@acme/platform'])
  })

  it('reads a comment at the end of a line and a line of comment', () => {
    expect(parseCodeowners('# all\n/src/ @a # the team\n')('src/a.ts')).toEqual(
      ['@a']
    )
  })

  it('gives no owner when no rule matches', () => {
    expect(parseCodeowners('/docs/ @acme/docs\n')('src/a.ts')).toEqual([])
  })
})
