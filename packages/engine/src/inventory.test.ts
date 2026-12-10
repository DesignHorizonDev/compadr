import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  classifyDocument,
  createInventory,
  documentTraits,
  headStatus,
  isReleaseNote,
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
        'server/sync/queue.ts': [
          '// Appendix H §9 and R6a say how to queue.',
          '// The rule lives in docs/appendix-h.md §3.',
          '// See docs/missing.md for the old design.',
          '// https://example.com/docs/x.md is not in the repository.',
          'export {}',
          '',
        ].join('\n'),
        'server/storage/engine.go':
          '// RFC 12 section 2 picks the engine. RFC 1 is another text.\npackage storage\n',
        'web/app/page.tsx': "import notes from '../../docs/appendix-a.md'\n",
        // Paths that a script builds, that a test makes up, or that name a
        // release note: none of them is a broken citation.
        'scripts/package.sh':
          'cp README.md "$ARCHIVE_DIR/README.md"\ncp x build/out/notes.md\n',
        'server/sync/queue.test.ts': "const path = 'docs/made-up.md'\n",
        'scripts/release.ts': "const fragment = 'changelog.d/99.fix.md'\n",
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

describe('release notes', () => {
  it('counts the files and folders of release tooling, not a design note in notes/', () => {
    expect(isReleaseNote('CHANGELOG.md')).toBe(true)
    expect(isReleaseNote('packages/app/CHANGELOG.md')).toBe(true)
    expect(isReleaseNote('HISTORY.md')).toBe(true)
    expect(isReleaseNote('changelog.d/12.feature.md')).toBe(true)
    expect(isReleaseNote('.changeset/brave-cats.md')).toBe(true)
    expect(isReleaseNote('notes/fragments/2026-08-01-sync.md')).toBe(true)
    expect(isReleaseNote('docs/notes/auth-design.md')).toBe(false)
    expect(isReleaseNote('docs/history.md')).toBe(false)
    expect(isReleaseNote('src/fragments/query.md')).toBe(false)
  })
})

describe('reStructuredText, AsciiDoc and MDX', () => {
  const sections = (heading: (n: number) => string) =>
    [1, 2, 3]
      .map(n => `${heading(n)}\n\nThe service must keep it.\n`)
      .join('\n')

  it('reads the title, the field status and the headings of reStructuredText', () => {
    const text = [
      '=====================',
      'RFC 12: Storage',
      '=====================',
      '',
      ':Status: Accepted',
      '',
      sections(n => `${n}. Part\n-------`),
    ].join('\n')
    const traits = documentTraits('notes/storage.rst', text)
    expect(traits).toMatchObject({
      title: 'RFC 12: Storage',
      status: 'Accepted',
      shortNames: ['RFC 12'],
      numberedHeadings: 3,
    })
    expect(classifyDocument(traits).class).toBe('probable-decision')
  })

  it('reads the title, the attribute status and the headings of AsciiDoc', () => {
    const text = [
      '= RFC 14: Index',
      ':status: accepted',
      '',
      '*R2a — Index the names.* The index must hold the names.',
      '',
      '----',
      '= not a title',
      '----',
      '',
      sections(n => `== ${n}. Part`),
    ].join('\n')
    const traits = documentTraits('notes/index.adoc', text)
    expect(traits).toMatchObject({
      title: 'RFC 14: Index',
      status: 'accepted',
      rules: ['R2a'],
      numberedHeadings: 3,
    })
    expect(classifyDocument(traits).class).toBe('probable-decision')
  })

  it('reads MDX as Markdown', () => {
    const text = `# Appendix K: Search\n\nStatus: Approved\n\n${sections(n => `## ${n}. Part`)}`
    expect(classifyDocument(documentTraits('notes/search.mdx', text))).toEqual({
      class: 'probable-decision',
      marks: [],
    })
  })
})

describe('a status that is not decided', () => {
  const designed = (status: string) =>
    `# Design\n\nStatus: ${status}\n\n${numbered(4)}`

  it.each([
    'Final draft',
    'Not approved yet',
    'Work in progress',
    'Proposed, to be approved by the board',
    'Pas encore approuvé',
  ])('takes "%s" as a draft', status => {
    expect(
      classifyDocument(documentTraits('docs/design.md', designed(status))).class
    ).toBe('draft')
  })

  it('still takes "Accepted" and "in-progress" as decided', () => {
    for (const status of ['Accepted', 'in-progress']) {
      expect(
        classifyDocument(documentTraits('docs/design.md', designed(status)))
          .class
      ).toBe('probable-decision')
    }
  })
})

describe('the title', () => {
  it('skips the comments of a code block', () => {
    const text = [
      'Intro',
      '',
      '```sh',
      '# install deps',
      'yarn install',
      '```',
      '',
      '## 1. a',
      '',
    ].join('\n')
    expect(documentTraits('docs/intro.md', text)).toMatchObject({
      title: null,
      shortNames: [],
    })
  })
})

describe('measured cases', () => {
  it('reads the status past a parenthesis', () => {
    expect(
      headStatus(
        '# Appendix G\n\n*Status: the first parts (§1 to §3) are approved and shipped; the others wait.*\n'
      )
    ).toBe('the first parts are approved and shipped')
  })

  it('takes the template of a design folder as a guide', () => {
    for (const path of ['rfcs/_YYYY-MM-DD-title.md', 'rfcs/0000-template.md']) {
      expect(classifyDocument(documentTraits(path, APPENDIX_H)).class).toBe(
        'guide'
      )
    }
  })

  it('takes a French tutorial as a guide', () => {
    expect(
      classifyDocument(documentTraits('infra/tutoriel-site.md', APPENDIX_H))
        .class
    ).toBe('guide')
  })

  it('marks two versions of one appendix as copies', async () => {
    const versions = createFixtureRepo([
      {
        date: '2026-03-02T09:00:00Z',
        files: {
          'docs/appendix-a.md': LONG_UNDATED,
          'design/source/appendix-a.md': `${LONG_UNDATED}\nOne more line.\n`,
          'docs/rfc-a.md': LONG_UNDATED.replace('Appendix A', 'Appendix B'),
        },
      },
    ])
    try {
      const inventory = await createInventory(versions.path, {
        generatorVersion: '0.0.0',
      })
      expect(
        inventory.documents.map(d => [d.path, d.copyOf, d.marks.join(',')])
      ).toEqual([
        ['design/source/appendix-a.md', 'docs/appendix-a.md', 'copy,no-status'],
        ['docs/appendix-a.md', null, 'no-status'],
        ['docs/rfc-a.md', null, 'no-status'],
      ])
    } finally {
      versions.remove()
    }
  })
})

describe('reviewed cases', () => {
  const classify = (path: string, text: string) =>
    classifyDocument(documentTraits(path, text))

  it('reads no status in a code block', () => {
    const text = [
      '# Usage',
      '',
      '```yaml',
      'status: approved',
      '```',
      '',
      numbered(4),
    ].join('\n')
    expect(headStatus(text)).toBeNull()
    expect(documentTraits('docs/usage.md', text).status).toBeNull()
    expect(
      headStatus('= Usage\n\n----\nStatus: approved\n----\n', 'adoc')
    ).toBeNull()
  })

  it('keeps a design whose title names a template or a guide', () => {
    const decided = `# Design\n\nStatus: Accepted\n\n${numbered(4)}`
    for (const path of [
      'rfcs/0012-template-literals.md',
      'rfcs/0042-user-guide-redesign.md',
    ]) {
      expect(classify(path, decided).class).toBe('probable-decision')
    }
    expect(classify('rfcs/guides/setup.md', decided).class).toBe('guide')
    expect(classify('docs/user-guide.md', decided).class).toBe('guide')
  })

  it('takes "Accepted, pending implementation" as decided', () => {
    const designed = (status: string) =>
      `# Design\n\nStatus: ${status}\n\n${numbered(4)}`
    expect(
      classify('docs/design.md', designed('Accepted, pending implementation'))
        .class
    ).toBe('probable-decision')
    expect(classify('docs/design.md', designed('Pending approval')).class).toBe(
      'draft'
    )
    expect(classify('docs/design.md', designed('Pending')).class).toBe('draft')
  })

  it('keeps a # that belongs to the title', () => {
    expect(documentTraits('docs/c.md', '# Learning C#\n').title).toBe(
      'Learning C#'
    )
    expect(documentTraits('docs/c.md', '# Closed title ##\n').title).toBe(
      'Closed title'
    )
  })

  it('leaves the test inputs of a design folder out of the probable decisions', () => {
    expect(classify('spec/fixtures/a.md', '# hello\n')).toEqual({
      class: 'guide',
      marks: [],
    })
  })
})

describe('citations', () => {
  it('counts the citations of each document in the code, by section and zone', async () => {
    const inventory = await createInventory(repo.path, {
      generatorVersion: '0.0.0',
    })
    const citations = (path: string) =>
      inventory.documents.find(d => d.path === path)!.citations
    expect(citations('docs/appendix-h.md')).toEqual({
      count: 4,
      files: 2,
      sections: [
        { section: '2', count: 1 },
        { section: '3', count: 1 },
        { section: '9', count: 1 },
      ],
      zones: ['server/sync', 'src'],
    })
    expect(citations('design/appendix-h.md').count).toBe(0)
    expect(citations('rfcs/0012-storage.md')).toEqual({
      count: 1,
      files: 1,
      sections: [{ section: '2', count: 1 }],
      zones: ['server/storage'],
    })
    expect(citations('docs/appendix-a.md')).toMatchObject({
      count: 1,
      zones: ['web/app'],
    })
    expect(citations('rfcs/0013-index.md').count).toBe(0)
    // src/sync.ts, server/sync/queue.ts, server/storage/engine.go and
    // web/app/page.tsx.
    expect(inventory.citingFiles).toBe(4)
  })

  it('reports a missing document and a missing section', async () => {
    const inventory = await createInventory(repo.path, {
      generatorVersion: '0.0.0',
    })
    expect(inventory.brokenCitations).toEqual([
      {
        file: 'server/sync/queue.ts',
        line: 1,
        cited: 'Appendix H §9',
        document: 'docs/appendix-h.md',
        reason: 'missing-section',
      },
      {
        file: 'server/sync/queue.ts',
        line: 3,
        cited: 'docs/missing.md',
        document: null,
        reason: 'missing-document',
      },
    ])
  })
})

describe('cited subsections', () => {
  it('accepts a subsection of a section without numbered subheadings, and refuses one beside numbered subheadings', async () => {
    const lists = createFixtureRepo([
      {
        date: '2026-03-02T09:00:00Z',
        files: {
          'docs/appendix-k.md': [
            '# Appendix K: Search',
            '',
            'Status: Approved',
            '',
            '## 1. Scope',
            '',
            '1. The index must hold the names.',
            '2. The index must hold the dates.',
            '',
            '## 2. Ranking',
            '',
            '### 2.1 Order',
            '',
            '## 3. Limits',
            '',
          ].join('\n'),
          'src/search.ts':
            '// Appendix K §1.2, Appendix K §2.1 and Appendix K §2.4.\nexport {}\n',
        },
      },
    ])
    try {
      const inventory = await createInventory(lists.path, {
        generatorVersion: '0.0.0',
      })
      expect(inventory.brokenCitations.map(b => b.cited)).toEqual([
        'Appendix K §2.4',
      ])
    } finally {
      lists.remove()
    }
  })
})

describe('documents that look like decisions and are not', () => {
  const classify = (path: string, text: string) =>
    classifyDocument(documentTraits(path, text))

  /**
   * A document of one hundred lines, without a status, with the structure
   * and the words of a decision ("must" on ten lines), and as many lines
   * that weigh a choice as asked.
   */
  const imperative = (deliberation: number) => {
    const lines = ['# Review steps', '']
    for (let i = 1; i <= 4; i++) lines.push(`## ${i}. Step ${i}`)
    for (let i = 0; i < 10; i++) lines.push('The agent must run the tests.')
    for (let i = 0; i < deliberation; i++) {
      lines.push('The rationale stays short.')
    }
    while (lines.length < 100) lines.push('Read the diff.')
    return lines.join('\n')
  }

  it('needs three words that weigh a choice in a hundred lines, without a status', () => {
    expect(classify('docs/review.md', imperative(2)).class).toBe('guide')
    expect(classify('docs/review.md', imperative(3))).toEqual({
      class: 'probable-decision',
      marks: ['no-status'],
    })
  })

  it('does not take the word "context" as weighing a choice', () => {
    const text = imperative(0).replace(
      /(Read the diff\.\n){6}/,
      'Read the context of the store.\n'.repeat(6)
    )
    expect(text.match(/context/g)).toHaveLength(6)
    expect(classify('docs/ai/agents/audit.md', text).class).toBe('guide')
  })

  it('keeps a folder of instructions for coding agents out of the candidates', async () => {
    const agents = createFixtureRepo([
      {
        date: '2026-01-10T09:00:00Z',
        files: {
          'docs/ai/agents/review.md': imperative(1),
          'docs/ai/agents/release.md': imperative(0),
          'docs/storage.md': imperative(5),
          'src/store.ts': 'export {}\n',
        },
      },
    ])
    try {
      const inventory = await createInventory(agents.path, {
        generatorVersion: '0.0.0',
      })
      expect(inventory.documents.map(d => [d.path, d.class])).toEqual([
        ['docs/storage.md', 'probable-decision'],
        ['docs/ai/agents/release.md', 'guide'],
        ['docs/ai/agents/review.md', 'guide'],
      ])
    } finally {
      agents.remove()
    }
  })

  it('takes the inputs of a test next to a specification as guides', () => {
    const spec = `# Spec\n\n${numbered(4)}`
    for (const name of [
      'test.md',
      'test2.md',
      'test3-curie.md',
      'test1.expected.md',
    ]) {
      expect(classify(`docs/specs/links/${name}`, spec).class).toBe('guide')
    }
    expect(classify('docs/specs/test-plan.md', spec).class).toBe(
      'probable-decision'
    )
  })

  it('takes the index of a design folder as a list, and keeps the index of one design', () => {
    const spec = `# Specs\n\n${numbered(4)}`
    expect(classify('docs/specs/index.md', spec).class).toBe('guide')
    expect(classify('docs/specs/links/index.md', spec).class).toBe(
      'probable-decision'
    )
  })

  it.each(['Idea', 'Review', 'In review'])(
    'takes the status "%s" as a draft',
    status => {
      expect(
        classify('docs/specs/links/index.md', `# Links\n\nStatus: ${status}\n`)
          .class
      ).toBe('draft')
    }
  )
})
