import { describe, expect, it } from 'vitest'
import {
  applyFeatureEdit,
  FeatureGlossaryError,
  parseFeatureGlossary,
  writeFeatureGlossary,
  writeValidatedRules,
} from './features.ts'
import { FrontmatterEditError } from './frontmatter-edit.ts'
import { parseAdr } from './parse-adr.ts'

describe('parseFeatureGlossary', () => {
  it('reads the label and the main decision of each feature', () => {
    const glossary = parseFeatureGlossary(
      [
        'billing:',
        '  label: Billing and invoices',
        '  main: 3',
        'refunds:',
        "  main: '0012'",
        'Bad Id:',
        '  label: Left out',
      ].join('\n')
    )
    expect(glossary.features).toEqual([
      { id: 'billing', label: 'Billing and invoices', main: 3 },
      { id: 'refunds', label: 'refunds', main: 12 },
    ])
    expect(glossary.problems).toEqual([
      'Bad Id: not a feature identifier (lowercase-words)',
    ])
  })

  it('has no feature for an empty file and a problem for a list', () => {
    expect(parseFeatureGlossary('')).toEqual({ features: [], problems: [] })
    expect(parseFeatureGlossary('- billing').problems).toEqual([
      'features.yml is not a map',
    ])
    expect(parseFeatureGlossary('billing: [').problems[0]).toMatch(
      /^features\.yml is not valid YAML/
    )
  })
})

describe('writeFeatureGlossary', () => {
  it('starts a new glossary with a comment', () => {
    const text = writeFeatureGlossary(null, [
      { id: 'billing', label: 'Billing', main: 3 },
    ])
    expect(text).toMatch(/^# Features of the decision records/)
    expect(parseFeatureGlossary(text).features).toEqual([
      { id: 'billing', label: 'Billing', main: 3 },
    ])
  })

  it('gives back the text as it was when the entry already reads so', () => {
    const flow = 'billing:\n  label: Billing\n  paths: [src/billing/]\n'
    expect(
      writeFeatureGlossary(flow, [
        {
          id: 'billing',
          label: 'Billing',
          main: null,
          paths: ['src/billing/'],
        },
      ])
    ).toBe(flow)
    expect(
      writeFeatureGlossary(flow, [
        {
          id: 'billing',
          label: 'Billing',
          main: null,
          paths: ['src/billing/', 'src/invoices/'],
        },
      ])
    ).toBe(
      'billing:\n  label: Billing\n  paths:\n    - src/billing/\n    - src/invoices/\n'
    )
  })

  it('keeps the other features and the comments', () => {
    const text = writeFeatureGlossary(
      ['# Ours', 'billing:', '  label: Billing # kept', '  main: 3', ''].join(
        '\n'
      ),
      [
        { id: 'refunds', label: 'Refunds', main: 12 },
        { id: 'billing', label: 'Billing', main: null },
      ]
    )
    expect(text).toContain('# Ours')
    expect(text).toContain('# kept')
    expect(parseFeatureGlossary(text).features).toEqual([
      { id: 'billing', label: 'Billing', main: null },
      { id: 'refunds', label: 'Refunds', main: 12 },
    ])
  })

  it('writes the description and the paths, and keeps the other keys', () => {
    const existing = [
      'trash:',
      '  label: Trash',
      '  main: 35',
      '  description: Old text.',
      '  paths: [src/old/**]',
      '  decisions: [36]',
      '',
    ].join('\n')
    const entry = { id: 'trash', label: 'Trash and restore', main: 35 }
    const written = writeFeatureGlossary(existing, [
      {
        ...entry,
        description: 'Deleted items go to a trash.',
        paths: ['src/trash/**'],
      },
    ])
    expect(parseFeatureGlossary(written).features).toEqual([
      {
        ...entry,
        description: 'Deleted items go to a trash.',
        paths: ['src/trash/**'],
        decisions: [{ number: 36 }],
      },
    ])
    // Empty values remove the keys; absent ones keep them.
    const cleared = writeFeatureGlossary(written, [
      { ...entry, description: '', paths: [] },
    ])
    expect(cleared).not.toMatch(/description|paths/)
    expect(writeFeatureGlossary(written, [entry])).toBe(written)
    // A new file holds the entry with its paths.
    expect(
      parseFeatureGlossary(
        writeFeatureGlossary(null, [
          {
            id: 'billing',
            label: 'Billing',
            main: null,
            paths: ['packages/billing/**'],
          },
        ])
      ).features
    ).toEqual([
      {
        id: 'billing',
        label: 'Billing',
        main: null,
        paths: ['packages/billing/**'],
      },
    ])
  })

  it('refuses a path that the glossary would not read', () => {
    for (const path of ['/etc/passwd', '../outside', 'src/../..']) {
      expect(() =>
        writeFeatureGlossary(null, [
          { id: 't', label: 'T', main: null, paths: [path] },
        ])
      ).toThrow(`${path}: not a path of the repository (absolute, or with ..)`)
    }
  })

  it('refuses an invalid identifier', () => {
    expect(() =>
      writeFeatureGlossary(null, [{ id: 'Billing', label: 'B', main: 1 }])
    ).toThrow(FeatureGlossaryError)
  })
})

describe('applyFeatureEdit', () => {
  const RECORD = 'docs/adr/0012-refunds.md'

  it('adds a frontmatter to a record without one', () => {
    const markdown = '# 12. Refunds\n\nStatus: accepted\n'
    const result = applyFeatureEdit(markdown, { feature: 'billing', parent: 3 })
    expect(result).toMatch(
      /^---\ncompadr:\n {2}feature: billing\n {2}parent: 3\n---\n\n# 12/
    )
    expect(parseAdr(RECORD, result)).toMatchObject({
      status: 'accepted',
      feature: 'billing',
      parent: 3,
    })
  })

  it('keeps the other keys and removes the parent of a main decision', () => {
    const markdown = [
      '---',
      'status: accepted # kept',
      'compadr:',
      '  feature: old',
      '  parent: 7',
      '  anchors:',
      '    "src/a.ts#charge":',
      '      fingerprint: sha256:0123456789abcdef',
      '---',
      '# 12. Refunds',
      '',
    ].join('\n')
    const result = applyFeatureEdit(markdown, {
      feature: 'billing',
      parent: null,
    })
    expect(result).toContain('status: accepted # kept')
    expect(parseAdr(RECORD, result)).toMatchObject({
      feature: 'billing',
      parent: null,
      anchors: {
        'src/a.ts#charge': { fingerprint: 'sha256:0123456789abcdef' },
      },
    })
  })

  it('refuses a frontmatter that is not a map', () => {
    expect(() =>
      applyFeatureEdit('---\n- a\n---\n# 12. Refunds\n', {
        feature: 'billing',
        parent: null,
      })
    ).toThrow(FrontmatterEditError)
  })
})

describe('glossary entries that are not maps', () => {
  it('reads a bare entry and leaves out a scalar or a bad number', () => {
    const glossary = parseFeatureGlossary(
      ['billing:', 'refunds: 3', 'tax:', '  main: 10000'].join('\n')
    )
    expect(glossary.features).toEqual([
      { id: 'billing', label: 'billing', main: null },
      { id: 'tax', label: 'tax', main: null },
    ])
    expect(glossary.problems).toEqual([
      'refunds: not a map of label and main',
      'tax: main is not a decision number or a record name',
    ])
  })

  it('replaces such an entry when it writes the feature', () => {
    const text = writeFeatureGlossary('billing:\nrefunds: 3\n', [
      { id: 'billing', label: 'Billing', main: 3 },
      { id: 'refunds', label: 'Refunds', main: null },
    ])
    expect(parseFeatureGlossary(text)).toEqual({
      features: [
        { id: 'billing', label: 'Billing', main: 3 },
        { id: 'refunds', label: 'Refunds', main: null },
      ],
      problems: [],
    })
  })

  it('writes into an empty compadr key and refuses a scalar one', () => {
    const empty = applyFeatureEdit('---\ncompadr:\n---\n# 12. Refunds\n', {
      feature: 'billing',
      parent: 3,
    })
    expect(parseAdr('docs/adr/0012-refunds.md', empty)).toMatchObject({
      feature: 'billing',
      parent: 3,
    })
    expect(() =>
      applyFeatureEdit('---\ncompadr: yes\n---\n# 12. Refunds\n', {
        feature: 'billing',
        parent: null,
      })
    ).toThrow('compadr is not a map')
  })
})

describe('validated rules in the glossary', () => {
  const rules = {
    decision: 1,
    validated: '2026-11-16',
    model: 'compadr-assist-1',
    promptVersion: 'consolidate-2',
    chain: [{ decision: 1, hash: 'sha256:0123456789abcdef' }],
    rules: [
      {
        rule: 'An invoice is sent on the day of the order.',
        sources: [1],
        quote: 'An invoice is sent on the day of the order.',
      },
    ],
    replaced: [],
    conflicts: [],
  }

  it('writes them under the feature and reads them back', () => {
    const text = writeValidatedRules(
      '# Features\nbilling:\n  label: Billing\n  main: 1\n',
      'billing',
      rules
    )
    expect(text.startsWith('# Features\nbilling:\n  label: Billing\n')).toBe(
      true
    )
    expect(parseFeatureGlossary(text)).toEqual({
      features: [{ id: 'billing', label: 'Billing', main: 1, rules }],
      problems: [],
    })
  })

  it('leaves out rules that do not follow the schema, and keeps the feature', () => {
    const text = writeValidatedRules(
      'billing:\n  main: 1\n',
      'billing',
      rules
    ).replace('sha256:0123456789abcdef', 'md5:1')
    expect(parseFeatureGlossary(text)).toEqual({
      features: [{ id: 'billing', label: 'billing', main: 1 }],
      problems: [
        expect.stringMatching(
          /^billing: rules are left out \(chain\.0\.hash: /
        ),
      ],
    })
  })

  it('needs an entry for the feature', () => {
    expect(() =>
      writeValidatedRules('other:\n  main: 2\n', 'billing', rules)
    ).toThrow(FeatureGlossaryError)
  })
})

describe('the description, the paths and the decisions of an entry', () => {
  it('reads them, and leaves out the items that they cannot hold', () => {
    const glossary = parseFeatureGlossary(
      [
        'billing:',
        '  description: "  Sends the invoices.  "',
        '  paths: [src/billing/, /etc, src/../x, 3]',
        '  decisions: [1, "0002", docs/adr/20250301-tax-rules.md, 20250302-vat, two words, {a: 1}]',
        'exports:',
        '  description: 3',
        '  paths: src/exports',
        '  decisions: 7',
        '',
      ].join('\n')
    )
    expect(glossary.features).toEqual([
      {
        id: 'billing',
        label: 'billing',
        main: null,
        description: 'Sends the invoices.',
        paths: ['src/billing/'],
        decisions: [
          { number: 1 },
          { number: 2 },
          { name: '20250301-tax-rules' },
          { name: '20250302-vat' },
        ],
      },
      { id: 'exports', label: 'exports', main: null },
    ])
    expect(glossary.problems).toEqual([
      'billing: paths holds "/etc", which is left out',
      'billing: paths holds "src/../x", which is left out',
      'billing: paths holds 3, which is left out',
      'billing: decisions holds "two words", which is left out',
      'billing: decisions holds {"a":1}, which is left out',
      'exports: description is not a text',
      'exports: paths is not a list',
      'exports: decisions is not a list',
    ])
  })

  it('keeps them when the glossary writes the label of the feature', () => {
    const existing =
      'billing:\n  label: Billing\n  decisions: [1, 20250301-tax-rules]\n'
    expect(
      writeFeatureGlossary(existing, [
        { id: 'billing', label: 'Invoices', main: 1 },
      ])
    ).toBe(
      'billing:\n  label: Invoices\n  decisions: [1, 20250301-tax-rules]\n  main: 1\n'
    )
  })
})

describe('a main decision named by its record', () => {
  it('reads a number as main, and a file name as mainName', () => {
    const glossary = parseFeatureGlossary(
      [
        'billing:',
        '  main: "0003"',
        'tax:',
        '  main: docs/adr/20250301-tax-rules.md',
        'vat:',
        '  main: [1]',
        '',
      ].join('\n')
    )
    expect(glossary.features).toEqual([
      { id: 'billing', label: 'billing', main: 3 },
      { id: 'tax', label: 'tax', main: null, mainName: '20250301-tax-rules' },
      { id: 'vat', label: 'vat', main: null },
    ])
    expect(glossary.problems).toEqual([
      'vat: main is not a decision number or a record name',
    ])
  })

  it('writes a main decision named by its record', () => {
    expect(
      writeFeatureGlossary('tax:\n  label: Tax\n', [
        { id: 'tax', label: 'Tax', main: null, mainName: '20250301-tax-rules' },
      ])
    ).toBe('tax:\n  label: Tax\n  main: 20250301-tax-rules\n')
  })
})
