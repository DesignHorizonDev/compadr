import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  classifyDocument,
  createInventory,
  documentTraits,
  headStatus,
} from './inventory.ts'
import { createFixtureRepo, type FixtureRepo } from './testing/fixture-repo.ts'

// A fictitious repository without decision records. Its design notes carry
// the decisions, in the forms that teams use.
const numbered = (n: number) =>
  Array.from(
    { length: n },
    (_, i) => `## ${i + 1}. Part ${i + 1}\n\nThe service must keep this rule.\n`
  ).join('\n')

const APPENDIX_H = `# Appendix H: Offline sync

**Status:** Approved on 2026-03-02. Amended twice since.

${numbered(4)}
**R6a — Queue the writes.** The client must queue every write while offline.
`

const FRONT_MATTER_RFC = `---
title: Storage engine
status: completed
---

# RFC 12: Storage engine

${numbered(3)}`

const DRAFT_STATUS = `# Exploration 01: Search

Status: proposed

The team explores two indexes.
`

const SUPERSEDED_NOTE = `# Appendix C: Old cache

Statut : remplacé par l'annexe H.

${numbered(3)}`

const LONG_UNDATED = `# Appendix A: Accounts

${numbered(3)}
${Array.from({ length: 70 }, (_, i) => (i % 5 === 0 ? 'The decision: accounts must use one email. The rule is authoritative.' : 'Context of the accounts.')).join('\n')}
`

const LATE_STATUS = `# Notes

${Array.from({ length: 40 }, () => 'Some text.').join('\n')}
Status: approved
`

let repo: FixtureRepo

beforeAll(() => {
  repo = createFixtureRepo([
    {
      date: '2026-03-02T09:00:00Z',
      files: {
        'README.md': '# Shop\n\nHow to run the shop.\n',
        'CONTRIBUTING.md': '# Contributing\n\nOpen a pull request.\n',
        '.github/pull_request_template.md': '## What changes\n',
        'docs/appendix-h.md': APPENDIX_H,
        'design/appendix-h.md': APPENDIX_H,
        'docs/appendix-c.md': SUPERSEDED_NOTE,
        'docs/appendix-a.md': LONG_UNDATED,
        'docs/exploration-01.md': DRAFT_STATUS,
        'docs/payments-draft.md': '# Payments\n\nIdeas.\n',
        'docs/notes.md': LATE_STATUS,
        'docs/guides/deploy.md': '# Deploy\n\nRun the script.\n',
        'rfcs/0012-storage.md': FRONT_MATTER_RFC,
        'rfcs/0013-index.md': '# RFC 13: Index\n\nAn index.\n',
        'rfcs/README.md': '# RFCs\n\nThe list of the RFCs.\n',
        'CHANGELOG.md': '# Changelog\n',
        'changelog.d/12.feature.md': 'Adds the queue.\n',
        'docs/adr/README.md': '# Decisions\n',
        'node_modules/lib/README.md': '# Lib\n',
        'src/sync.ts': '// Appendix H §2: queue the writes.\nexport {}\n',
      },
    },
  ])
})

afterAll(() => repo.remove())

describe('headStatus', () => {
  it('reads a status line in bold, and keeps its first sentence', () => {
    expect(headStatus(APPENDIX_H)).toBe('Approved on 2026-03-02')
  })

  it('reads the status of a YAML front matter', () => {
    expect(headStatus(FRONT_MATTER_RFC)).toBe('completed')
  })

  it('reads a French status line', () => {
    expect(headStatus(SUPERSEDED_NOTE)).toBe("remplacé par l'annexe H")
  })

  it('ignores a status line after the head of the document', () => {
    expect(headStatus(LATE_STATUS)).toBeNull()
  })
})

describe('classifyDocument', () => {
  const classify = (path: string, text: string) =>
    classifyDocument(documentTraits(path, text))

  it('takes a decided design note as a probable decision', () => {
    expect(classify('docs/appendix-h.md', APPENDIX_H)).toEqual({
      class: 'probable-decision',
      marks: [],
    })
  })

  it('marks a probable decision without a status', () => {
    expect(classify('docs/appendix-a.md', LONG_UNDATED)).toEqual({
      class: 'probable-decision',
      marks: ['no-status'],
    })
  })

  it('takes a proposed document or a draft name as a draft', () => {
    expect(classify('docs/exploration-01.md', DRAFT_STATUS).class).toBe('draft')
    expect(classify('docs/payments-draft.md', '# Payments\n').class).toBe(
      'draft'
    )
  })

  it('marks a superseded decision', () => {
    expect(classify('docs/appendix-c.md', SUPERSEDED_NOTE)).toEqual({
      class: 'probable-decision',
      marks: ['superseded'],
    })
  })

  it('takes the documents of a design folder as probable decisions', () => {
    expect(classify('rfcs/0013-index.md', '# RFC 13: Index\n')).toEqual({
      class: 'probable-decision',
      marks: ['no-status'],
    })
    expect(classify('rfcs/README.md', '# RFCs\n').class).toBe('guide')
  })

  it('takes the rules of work and the guides apart', () => {
    expect(classify('CONTRIBUTING.md', APPENDIX_H).class).toBe('working-rules')
    expect(classify('.github/template.md', APPENDIX_H).class).toBe(
      'working-rules'
    )
    expect(classify('docs/guides/deploy.md', APPENDIX_H).class).toBe('guide')
    expect(classify('README.md', '# Shop\n').class).toBe('guide')
  })
})

describe('createInventory', () => {
  it('lists and classes the documents outside the decision records', async () => {
    const status = repo.git('status', '--porcelain', '--ignored')
    const inventory = await createInventory(repo.path, {
      generatorVersion: '0.0.0',
      now: new Date('2026-12-09T10:00:00Z'),
    })
    expect(repo.git('status', '--porcelain', '--ignored')).toBe(status)

    expect(inventory.repository.decisionsDir).toBe('docs/adr')
    expect(inventory.releaseNotes).toBe(2)
    expect(
      inventory.documents.map(d => [d.path, d.class, d.marks.join(',')])
    ).toEqual([
      ['design/appendix-h.md', 'probable-decision', 'copy'],
      ['docs/appendix-a.md', 'probable-decision', 'no-status'],
      ['docs/appendix-c.md', 'probable-decision', 'superseded'],
      ['docs/appendix-h.md', 'probable-decision', ''],
      ['rfcs/0012-storage.md', 'probable-decision', ''],
      ['rfcs/0013-index.md', 'probable-decision', 'no-status'],
      ['docs/exploration-01.md', 'draft', ''],
      ['docs/payments-draft.md', 'draft', ''],
      ['README.md', 'guide', ''],
      ['docs/adr/README.md', 'guide', ''],
      ['docs/guides/deploy.md', 'guide', ''],
      ['docs/notes.md', 'guide', ''],
      ['rfcs/README.md', 'guide', ''],
      ['.github/pull_request_template.md', 'working-rules', ''],
      ['CONTRIBUTING.md', 'working-rules', ''],
    ])
    const appendix = inventory.documents.find(
      d => d.path === 'docs/appendix-h.md'
    )!
    expect(appendix).toMatchObject({
      title: 'Appendix H: Offline sync',
      shortNames: ['Appendix H'],
      rules: ['R6a'],
      status: 'Approved on 2026-03-02',
      copyOf: null,
    })
    expect(
      inventory.documents.find(d => d.path === 'design/appendix-h.md')!.copyOf
    ).toBe('docs/appendix-h.md')
  })

  it('names the documents that assist.exclude keeps from the service', async () => {
    const excluded = createFixtureRepo([
      {
        date: '2026-03-02T09:00:00Z',
        files: {
          'compadr.yml': 'assist:\n  exclude:\n    - docs/private\n',
          'docs/private/plan.md': APPENDIX_H,
          'docs/public.md': APPENDIX_H.replace('Offline', 'Online'),
        },
      },
    ])
    try {
      const inventory = await createInventory(excluded.path, {
        generatorVersion: '0.0.0',
      })
      expect(
        inventory.documents.map(d => [d.path, d.excludedFromAssist])
      ).toEqual([
        ['docs/private/plan.md', true],
        ['docs/public.md', false],
      ])
    } finally {
      excluded.remove()
    }
  })
})

describe('a document about decisions', () => {
  const GUIDE_ABOUT_DECISIONS = `# Reference\n\n${Array.from({ length: 80 }, () => 'A decision record must name its rule.').join('\n')}\n`

  it('stays a guide without the structure of a record', () => {
    expect(
      classifyDocument(
        documentTraits('docs/reference.md', GUIDE_ABOUT_DECISIONS)
      )
    ).toEqual({ class: 'guide', marks: [] })
  })

  it('stays a guide as a README', () => {
    const readme = `${GUIDE_ABOUT_DECISIONS}\n${numbered(4)}`
    expect(classifyDocument(documentTraits('README.md', readme)).class).toBe(
      'guide'
    )
  })
})
