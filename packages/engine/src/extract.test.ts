import {
  ASSIST_SCHEMA_VERSION,
  AssistRequestSchema,
  AssistSuggestionSchema,
  EXTRACT_MAX_SECTIONS,
  type DriftReport,
  type ExtractedDecision,
  type ExtractRequest,
  type ExtractSuggestion,
} from '@compadr/format'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { assistInputHash, verifySuggestion } from './assist.ts'
import {
  buildExtractRequests,
  documentSections,
  filesCitingSection,
  ExtractRefusedError,
  readExtractSource,
  sectionCitations,
  withProposedFeatures,
  type ExtractSource,
} from './extract.ts'
import { createDriftReport } from './report.ts'
import { Repository } from './repository.ts'
import { createFixtureRepo, type FixtureRepo } from './testing/fixture-repo.ts'

// A fictitious repository without decision records. Its appendix B holds the
// decisions of the offline sync, in numbered sections that the code cites.
const part = (n: number) =>
  `## ${n}. Part ${n}\n\nThe client must keep rule ${n} of the sync, on every platform and in every release.\n`

const APPENDIX_B = `# Appendix B: Offline sync

**Status:** Approved on 2026-03-02.

## 1. Purpose

This appendix states how the client writes while the network is away.

## 2. Queue

### 2.1 Order of the writes

**R6a — Queue the writes.** The client must queue every write while it is
offline, and it sends them   in the order of their creation.

### 2.2 Retries

A failed write is sent again three times at most, then the client shows it
to the person.

## 3. Conflicts

The server keeps the newest write. This section amends appendix C.

### Notes

A heading without a number stays in its section.

\`\`\`md
## 9. A heading in a code block
\`\`\`

1. The client shows the conflict.

${Array.from({ length: 11 }, (_, i) => part(i + 4)).join('\n')}`

const APPENDIX_C = `# Appendix C: Cache

Status: approved

## Rules

The decision: the cache must expire after one hour. This rule is
authoritative, and the client must not read an expired entry.

## Rationale

The team decided on one hour as a trade-off between load and freshness.
`

const FILES = {
  'compadr.yml': 'assist:\n  exclude:\n    - src/private\n    - docs/private\n',
  'docs/appendix-b.md': APPENDIX_B,
  'docs/appendix-c.md': APPENDIX_C,
  'docs/guide.md': '# Guide\n\nHow to run the client.\n',
  // A probable decision that compadr.yml keeps from the service.
  'docs/private/appendix-d.md': APPENDIX_C.replace(
    'Appendix C: Cache',
    'Appendix D: Keys'
  ),
  'src/queue.ts':
    '// Appendix B §2.1: the order of the queue.\n// Appendix B §2\nexport {}\n',
  'src/retry.ts':
    '// Appendix B §2.2\n// See Appendix B §2.2 for the limit.\n// Appendix B §2\nexport {}\n',
  'src/sync.ts': '// Appendix B\n// Applies R6a.\nexport {}\n',
  'src/conflict.ts':
    '// docs/appendix-b.md §3\n// Appendix B §3.4\n// Appendix B §99\nexport {}\n',
  // An excluded file cites a section twice, a rule and the document.
  'src/private/keys.ts':
    '// Appendix B §3\n// Appendix B §3\n// R6a\n// Appendix B\nexport {}\n',
  'src/cache.ts': '// Appendix C\nexport {}\n',
}

describe('documentSections', () => {
  it('makes one section of a document without a numbered heading', () => {
    const sections = documentSections('docs/appendix-c.md', APPENDIX_C)
    expect(sections).toEqual([
      {
        anchor: '_document',
        title: 'Appendix C: Cache',
        text: APPENDIX_C,
        hasText: true,
      },
    ])
    expect(documentSections('notes.md', 'Plain notes.\n')[0]!.title).toBeNull()
  })

  it('opens a section at each numbered heading, after the head', () => {
    const sections = documentSections('docs/appendix-b.md', APPENDIX_B)
    expect(sections.map(section => section.anchor)).toEqual([
      '_head',
      '1',
      '2',
      '2.1',
      '2.2',
      '3',
      ...Array.from({ length: 11 }, (_, i) => String(i + 4)),
    ])
    const [head, purpose] = sections
    expect(head).toMatchObject({ title: null, hasText: false })
    expect(head!.text).toContain('**Status:** Approved on 2026-03-02.')
    expect(purpose).toMatchObject({ title: '1. Purpose', hasText: true })
    expect(purpose!.text.startsWith('## 1. Purpose\n')).toBe(true)
    // The sections hold the whole document, in its order.
    expect(sections.map(section => section.text).join('\n')).toBe(APPENDIX_B)
  })

  it('tells a parent section that only holds a heading', () => {
    const sections = documentSections('docs/appendix-b.md', APPENDIX_B)
    const queue = sections.find(section => section.anchor === '2')!
    expect(queue.text.trim()).toBe('## 2. Queue')
    expect(queue.hasText).toBe(false)
  })

  it('keeps a heading without a number, and one of a code block, in the section', () => {
    const sections = documentSections('docs/appendix-b.md', APPENDIX_B)
    const conflicts = sections.find(section => section.anchor === '3')!
    expect(conflicts.text).toContain('### Notes')
    expect(conflicts.text).toContain('## 9. A heading in a code block')
    expect(conflicts.text).toContain('1. The client shows the conflict.')
  })

  it('qualifies a subheading numbered from 1 again by its parent section', () => {
    const anchors = (text: string) =>
      documentSections('rfc.md', text).map(section => section.anchor)
    // Two sections never share an anchor, and "§3.1" names option A.
    expect(
      anchors(
        '# RFC\n\n## 1. Context\n\n## 3. Decision\n\n### 1. Option A\n\n#### 2. Detail\n\n### 2. Option B\n\n## 4. Cost\n\n### 4.1 Hosting\n\n### 1. Staff\n'
      )
    ).toEqual(['_head', '1', '3', '3.1', '3.1.2', '3.2', '4', '4.1', '4.1-1'])
    // A heading without a number between the two, and the numbered title
    // of the document, qualify nothing.
    expect(
      anchors(
        '# 12. Storage\n\n## 1. Context\n\n## 2. Decision\n\n### Options\n\n#### 1. Files\n'
      )
    ).toEqual(['12', '1', '2', '1-1'])
  })

  it('reads no heading in a front matter, and numbers a repeated heading', () => {
    const sections = documentSections(
      'rfc.md',
      '---\n# 1. A comment\nstatus: final\n---\n\n## 1. First\n\nText.\n\n## 1. Again\n\nText.\n\n## §2 Last\n'
    )
    expect(sections.map(section => section.anchor)).toEqual([
      '_head',
      '1',
      '1-1',
      '2',
    ])
    expect(sections[0]!.text).toContain('# 1. A comment')
  })

  it('makes one section of a document in another syntax', () => {
    const sections = documentSections('design.adoc', '== 1. First\n\nText.\n')
    expect(sections.map(section => section.anchor)).toEqual(['_document'])
  })
})

describe('sectionCitations', () => {
  it('shares the citations out among the sections and the document', () => {
    const sections = documentSections('docs/appendix-b.md', APPENDIX_B)
    const citations = sectionCitations('docs/appendix-b.md', sections, [
      { file: 'src/a.ts', term: 'Appendix B', section: '2.1' },
      { file: 'src/a.ts', term: 'Appendix B', section: '2.1' },
      { file: 'src/b.ts', term: 'Appendix B', section: '2.1' },
      { file: 'src/b.ts', term: 'R6a', section: null },
      { file: 'src/c.ts', term: 'Appendix B', section: null },
      { file: 'src/c.ts', term: 'Appendix B', section: '3.4' },
      { file: 'src/c.ts', term: 'Appendix B', section: '99' },
    ])
    expect(citations).toEqual([
      {
        section: '2.1',
        files: [
          { file: 'src/a.ts', count: 2 },
          { file: 'src/b.ts', count: 2 },
        ],
      },
      { section: '3', files: [{ file: 'src/c.ts', count: 1 }] },
      { section: null, files: [{ file: 'src/c.ts', count: 2 }] },
    ])
  })
})

describe('extract requests', () => {
  let fixture: FixtureRepo
  let source: ExtractSource
  let cache: ExtractSource
  let report: DriftReport

  beforeAll(async () => {
    fixture = createFixtureRepo([
      { date: '2026-03-02T09:00:00Z', files: FILES },
    ])
    const repo = await Repository.open(fixture.path, 'HEAD')
    source = await readExtractSource(repo, 'docs/appendix-b.md', {
      name: 'shop',
    })
    cache = await readExtractSource(repo, 'docs/appendix-c.md', {
      name: 'shop',
    })
    report = await createDriftReport(fixture.path, {
      generatorVersion: '0.0.0',
    })
  })

  afterAll(() => fixture.remove())

  it('reads the document and the files that cite each section', () => {
    expect(source.repository).toEqual({
      name: 'shop',
      commit: fixture.git('rev-parse', 'HEAD').trim(),
      adrDir: 'docs/adr',
    })
    expect(source.document).toEqual({
      path: 'docs/appendix-b.md',
      title: 'Appendix B: Offline sync',
      class: 'probable-decision',
      status: 'Approved on 2026-03-02',
    })
    expect(source.inventory).toEqual([
      {
        path: 'docs/appendix-c.md',
        shortName: 'Appendix C',
        status: 'approved',
      },
    ])
    expect(source.citations).toEqual([
      {
        section: '2',
        files: [
          { file: 'src/queue.ts', count: 1 },
          { file: 'src/retry.ts', count: 1 },
        ],
      },
      // The named rule R6a goes to the section that defines it.
      {
        section: '2.1',
        files: [
          { file: 'src/queue.ts', count: 1 },
          { file: 'src/sync.ts', count: 1 },
        ],
      },
      { section: '2.2', files: [{ file: 'src/retry.ts', count: 2 }] },
      // "§3.4" names an item of a list of section 3.
      { section: '3', files: [{ file: 'src/conflict.ts', count: 2 }] },
      // A citation without a section, and one of a section that does not exist.
      {
        section: null,
        files: [
          { file: 'src/conflict.ts', count: 1 },
          { file: 'src/sync.ts', count: 1 },
        ],
      },
    ])
  })

  it('masks a secret in a heading, in the title and in the status, as in the text', async () => {
    const token = 'ghp_' + 'A1b2C3d4'.repeat(5)
    const leaking = createFixtureRepo([
      {
        date: '2026-03-02T09:00:00Z',
        files: {
          'docs/appendix-e.md': [
            `# Appendix E: Tokens ${token}`,
            '',
            `Status: approved with ${token}`,
            '',
            `## 1. Rotate ${token}`,
            '',
            `The service must rotate ${token} every month, and it must log each rotation.`,
            '',
            `## 2. Store ${token}`,
            '',
            'The service must store the token in the vault, and nowhere else at all.',
            '',
          ].join('\n'),
          'docs/appendix-f.md': `# Appendix F: Vault\n\nStatus: approved with ${token}\n\n${part(1)}\n${part(2)}\n${part(3)}`,
        },
      },
    ])
    try {
      const leaked = await readExtractSource(
        await Repository.open(leaking.path, 'HEAD'),
        'docs/appendix-e.md',
        { name: 'shop' }
      )
      const { requests } = buildExtractRequests(leaked, {
        nextNumber: 1,
        maxSections: 1,
      })
      expect(requests).toHaveLength(2)
      expect(requests[0]!.document.title).toBe(
        'Appendix E: Tokens [masked:github-token]'
      )
      expect(requests[0]!.document.status).toBe(
        'approved with [masked:github-token]'
      )
      expect(requests[0]!.sections.map(section => section.title)).toEqual([
        null,
        '1. Rotate [masked:github-token]',
      ])
      expect(requests[0]!.otherSections).toEqual([
        { anchor: '2', title: '2. Store [masked:github-token]' },
      ])
      expect(requests[0]!.inventory).toEqual([
        {
          path: 'docs/appendix-f.md',
          shortName: 'Appendix F',
          status: 'approved with [masked:github-token]',
        },
      ])
      expect(JSON.stringify(leaked)).not.toContain(token)
      expect(JSON.stringify(requests)).not.toContain(token)
    } finally {
      leaking.remove()
    }
  })

  it('refuses a document outside the inventory, and one kept from the service', async () => {
    const repo = await Repository.open(fixture.path, 'HEAD')
    await expect(
      readExtractSource(repo, 'docs/missing.md', { name: 'shop' })
    ).rejects.toMatchObject({
      name: 'ExtractRefusedError',
      reason: 'not-in-inventory',
      path: 'docs/missing.md',
      message: 'docs/missing.md is not a document of the inventory.',
    })
    // A document that assist.exclude names, in the repository of the tests.
    const refused = await readExtractSource(
      repo,
      'docs/private/appendix-d.md',
      {
        name: 'shop',
      }
    ).catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(ExtractRefusedError)
    expect(refused).toMatchObject({
      reason: 'excluded-from-assist',
      message:
        'docs/private/appendix-d.md is excluded from the assist service by assist.exclude in compadr.yml.',
    })
    const closed = createFixtureRepo([
      {
        date: '2026-03-02T09:00:00Z',
        files: { ...FILES, 'compadr.yml': 'assist:\n  exclude:\n    - docs\n' },
      },
    ])
    try {
      await expect(
        readExtractSource(
          await Repository.open(closed.path, 'HEAD'),
          'docs/appendix-b.md',
          { name: 'shop' }
        )
      ).rejects.toMatchObject({ reason: 'excluded-from-assist' })
    } finally {
      closed.remove()
    }
  })

  it('leaves a document kept from the service out of the inventory of a request', async () => {
    const { requests } = buildExtractRequests(source, { nextNumber: 1 })
    for (const request of requests) {
      expect(request.inventory.map(d => d.path)).toEqual(['docs/appendix-c.md'])
    }
    expect(JSON.stringify(requests)).not.toContain('docs/private')
    // The same repository without assist.exclude lists the document.
    const open = createFixtureRepo([
      { date: '2026-03-02T09:00:00Z', files: { ...FILES, 'compadr.yml': '' } },
    ])
    try {
      const all = await readExtractSource(
        await Repository.open(open.path, 'HEAD'),
        'docs/appendix-b.md',
        { name: 'shop' }
      )
      expect(all.inventory.map(d => d.path)).toEqual([
        'docs/appendix-c.md',
        'docs/private/appendix-d.md',
      ])
      // The file that was excluded counts again, for each of its citations.
      expect(filesCitingSection(all, '3')).toEqual([
        { file: 'src/conflict.ts', count: 2 },
        { file: 'src/private/keys.ts', count: 2 },
      ])
      expect(filesCitingSection(all, '2.1')).toContainEqual({
        file: 'src/private/keys.ts',
        count: 1,
      })
    } finally {
      open.remove()
    }
  })

  it('sends a document of more than 12 sections in requests of equal size', () => {
    const { requests, oversizedSections } = buildExtractRequests(source, {
      nextNumber: 1,
      knownFeatures: ['sync', 'sync', 'cache'],
    })
    expect(oversizedSections).toEqual([])
    // 15 sections with a text of their own: two requests, of 8 and 7.
    expect(requests.map(r => r.sections.map(s => s.anchor))).toEqual([
      ['_head', '1', '2', '2.1', '2.2', '3', '4', '5', '6', '7'],
      ['8', '9', '10', '11', '12', '13', '14'],
    ])
    expect(requests.map(r => r.part)).toEqual([
      { index: 1, of: 2 },
      { index: 2, of: 2 },
    ])
    for (const request of requests) {
      expect(AssistRequestSchema.parse(request)).toEqual(request)
      expect(request.nextNumber).toBe(1)
      expect(request.knownFeatures).toEqual(['sync', 'cache'])
      expect(request.inventory).toEqual(source.inventory)
      // Every section is sent or named, never both.
      expect(
        [...request.sections, ...request.otherSections]
          .map(s => s.anchor)
          .sort()
      ).toEqual(source.sections.map(s => s.anchor).sort())
    }
    expect(requests[1]!.otherSections[2]).toEqual({
      anchor: '2',
      title: '2. Queue',
    })
  })

  it('lists the citing files of the sections it sends, without the excluded files', () => {
    const { requests } = buildExtractRequests(source, { nextNumber: 1 })
    expect(requests[0]!.citations.map(entry => entry.section)).toEqual([
      '2',
      '2.1',
      '2.2',
      '3',
      null,
    ])
    // src/private/keys.ts cites section 3 twice: neither its path nor its
    // citations are sent.
    expect(requests[0]!.citations[3]!.files).toEqual([
      { file: 'src/conflict.ts', count: 2 },
    ])
    // The second request sends no cited section: the entry of the document stays.
    expect(requests[1]!.citations).toEqual([source.citations.at(-1)])
    expect(JSON.stringify(requests)).not.toContain('src/private')
  })

  it('keeps a section that only holds a heading with its first subsection', () => {
    const { requests } = buildExtractRequests(source, {
      nextNumber: 1,
      maxSections: 1,
    })
    expect(requests).toHaveLength(15)
    expect(
      requests.map(r => r.sections.map(s => s.anchor)).slice(0, 3)
    ).toEqual([['_head', '1'], ['2', '2.1'], ['2.2']])
    expect(requests.every(r => r.sections.length <= 2)).toBe(true)
  })

  it('keeps the sections of a request within the budget, by whole sections', () => {
    const sizes = source.sections.map(section => section.text.length)
    const maxChars = 400
    expect(Math.max(...sizes)).toBeLessThan(maxChars)
    const { requests, oversizedSections } = buildExtractRequests(source, {
      nextNumber: 1,
      maxChars,
    })
    expect(oversizedSections).toEqual([])
    expect(requests.length).toBeGreaterThan(2)
    for (const request of requests) {
      const sent = request.sections.reduce((sum, s) => sum + s.text.length, 0)
      expect(sent).toBeLessThanOrEqual(maxChars)
      expect(request.part.of).toBe(requests.length)
    }
    expect(requests.flatMap(r => r.sections.map(s => s.anchor))).toEqual(
      source.sections.map(s => s.anchor)
    )
    expect(
      requests.every(r =>
        r.sections.every(s =>
          source.sections.some(whole => whole.text === s.text)
        )
      )
    ).toBe(true)
  })

  it('leaves out a section longer than the budget, and names it', () => {
    const longest = source.sections.find(section => section.anchor === '3')!
    const { requests, oversizedSections } = buildExtractRequests(source, {
      nextNumber: 1,
      maxChars: longest.text.length - 1,
    })
    expect(oversizedSections).toEqual(['3'])
    expect(requests.flatMap(r => r.sections.map(s => s.anchor))).not.toContain(
      '3'
    )
    expect(
      requests.every(r => r.otherSections.some(s => s.anchor === '3'))
    ).toBe(true)
  })

  it('sends a document without a numbered heading in one request', () => {
    const { requests } = buildExtractRequests(cache, { nextNumber: 4 })
    expect(requests).toHaveLength(1)
    expect(requests[0]!.part).toEqual({ index: 1, of: 1 })
    expect(requests[0]!.sections).toEqual([
      { anchor: '_document', title: 'Appendix C: Cache', text: APPENDIX_C },
    ])
    expect(requests[0]!.otherSections).toEqual([])
    expect(requests[0]!.citations).toEqual([
      { section: null, files: [{ file: 'src/cache.ts', count: 1 }] },
    ])
    expect(EXTRACT_MAX_SECTIONS).toBe(12)
    // Its single section is never cut: beyond the budget, nothing is sent.
    expect(
      buildExtractRequests(cache, { nextNumber: 4, maxChars: 100 })
    ).toEqual({ requests: [], oversizedSections: ['_document'] })
  })

  describe('the citing files of an extracted decision', () => {
    it('adds the files of a parent section that only holds a heading', () => {
      expect(filesCitingSection(source, '2.1')).toEqual([
        { file: 'src/queue.ts', count: 2 },
        { file: 'src/retry.ts', count: 1 },
        { file: 'src/sync.ts', count: 1 },
      ])
      expect(filesCitingSection(source, '2.2')).toEqual([
        { file: 'src/retry.ts', count: 3 },
        { file: 'src/queue.ts', count: 1 },
      ])
    })

    it('gives the files of the section alone otherwise', () => {
      // A file that compadr.yml keeps from the service is not attached to
      // a decision either, whatever it cites: a section, a rule or the
      // document.
      expect(filesCitingSection(source, '3')).toEqual([
        { file: 'src/conflict.ts', count: 2 },
      ])
      expect(JSON.stringify(source)).not.toContain('src/private')
      expect(filesCitingSection(source, '1')).toEqual([])
      expect(filesCitingSection(source, '99')).toEqual([])
      // A parent with a text of its own keeps its files.
      const nested = {
        sections: documentSections(
          'a.md',
          `## 1. Parent\n\n${'The parent states a rule of its own. '.repeat(3)}\n\n### 1.1 Child\n\n${'The child states another rule. '.repeat(3)}\n`
        ),
        citations: [
          { section: '1', files: [{ file: 'src/a.ts', count: 1 }] },
          { section: '1.1', files: [{ file: 'src/b.ts', count: 1 }] },
        ],
      }
      expect(filesCitingSection(nested, '1.1')).toEqual([
        { file: 'src/b.ts', count: 1 },
      ])
    })

    it('gives the files that cite the document to its single section', () => {
      expect(filesCitingSection(cache, '_document')).toEqual([
        { file: 'src/cache.ts', count: 1 },
      ])
    })
  })

  describe('verifySuggestion', () => {
    let request: ExtractRequest
    const decision = (
      changes: Partial<ExtractedDecision> = {}
    ): ExtractedDecision => ({
      title: 'Queue the writes while offline',
      rule: 'The client queues every write while it is offline.',
      section: '2.1',
      quote: 'The client must queue every write while it is offline',
      sourceStatus: 'Approved on 2026-03-02',
      feature: 'offline-sync',
      relations: [],
      decision: 'The client queues the writes and sends them in order.',
      ...changes,
    })
    const suggestion = (decisions: ExtractedDecision[]): ExtractSuggestion => ({
      kind: 'extract',
      schemaVersion: ASSIST_SCHEMA_VERSION,
      status: 'suggested',
      provenance: {
        model: 'test-model',
        promptVersion: 'extract-1',
        inputHash: assistInputHash(request),
        createdAt: '2026-11-11T10:00:00Z',
      },
      documentKind: 'probable-decision',
      decisions,
      skipped: [{ section: '1', reason: 'The section states the purpose.' }],
      leftOut: [],
    })
    const codes = (decisions: ExtractedDecision[]) =>
      verifySuggestion(request, suggestion(decisions), report).problems.map(
        problem => [problem.level, problem.code, problem.item]
      )

    beforeAll(() => {
      request = buildExtractRequests(source, { nextNumber: 1 }).requests[0]!
    })

    it('accepts a quote whose white space differs from the section', () => {
      const answer = suggestion([
        decision(),
        decision({
          // The section breaks the line after "while it is" and writes
          // three spaces after "them".
          quote:
            'The client must queue every write while it is\n   offline, and it sends them in the order of their creation.',
        }),
      ])
      expect(AssistSuggestionSchema.parse(answer)).toEqual(answer)
      expect(verifySuggestion(request, answer, report)).toEqual({
        ok: true,
        problems: [],
      })
    })

    it('refuses a decision of a section that was not sent', () => {
      // Section 9 is in the second request, and section 42 nowhere.
      expect(
        codes([decision({ section: '9' }), decision({ section: '42' })])
      ).toEqual([
        ['error', 'section-not-sent', 'decisions[0]'],
        ['error', 'section-not-sent', 'decisions[1]'],
      ])
    })

    it('refuses a quote that is not word for word in its section', () => {
      expect(
        codes([
          decision({ quote: 'The client must queue each write while offline' }),
          // A passage of another section that was sent.
          decision({ quote: 'A failed write is sent again three times' }),
        ])
      ).toEqual([
        ['error', 'quote-not-found', 'decisions[0]'],
        ['error', 'quote-not-found', 'decisions[1]'],
      ])
    })

    it('accepts a relation with one known target', () => {
      const none = { section: null, document: null, other: null }
      expect(
        codes([
          decision({
            relations: [
              { type: 'amends', ...none, section: '3' },
              // A section of the second request.
              { type: 'amends', ...none, section: '9' },
              { type: 'supersedes', ...none, document: 'docs/appendix-c.md' },
              { type: 'amends', ...none, other: 'Design document, part 4' },
              { type: 'amends', section: '', document: null, other: 'Notes' },
            ],
          }),
        ])
      ).toEqual([])
    })

    it('refuses a relation without a target, with two, or with an unknown one', () => {
      const none = { section: null, document: null, other: null }
      const problems = verifySuggestion(
        request,
        suggestion([
          decision({ relations: [{ type: 'amends', ...none }] }),
          decision({
            relations: [
              {
                type: 'amends',
                section: '3',
                document: 'docs/appendix-c.md',
                other: null,
              },
            ],
          }),
          decision({ relations: [{ type: 'amends', ...none, section: '42' }] }),
          decision({
            relations: [
              { type: 'supersedes', ...none, document: 'docs/guide.md' },
            ],
          }),
          decision(),
        ]),
        report
      ).problems
      expect(problems.map(p => [p.level, p.code, p.item])).toEqual([
        ['error', 'relation-target', 'decisions[0]'],
        ['error', 'relation-target', 'decisions[1]'],
        ['error', 'relation-target', 'decisions[2]'],
        ['error', 'relation-target', 'decisions[3]'],
      ])
      expect(problems[0]!.message).toBe(
        'relations[0] names 0 targets: a relation names exactly one.'
      )
    })

    it('refuses a suggestion that answers another request of the document', () => {
      const other = buildExtractRequests(source, { nextNumber: 1 }).requests[1]!
      expect(
        verifySuggestion(other, suggestion([decision()]), report)
      ).toMatchObject({
        ok: false,
        problems: [{ code: 'input-hash-mismatch' }],
      })
    })

    it('adds the features that earlier answers proposed to the next request', () => {
      const [first, second] = buildExtractRequests(source, {
        nextNumber: 1,
        knownFeatures: ['cache'],
      }).requests
      const next = withProposedFeatures(second!, [
        suggestion([
          decision(),
          decision({ feature: 'cache' }),
          decision({ feature: ' conflicts ' }),
          decision({ feature: '' }),
        ]),
      ])
      expect(next.knownFeatures).toEqual(['cache', 'offline-sync', 'conflicts'])
      expect(next.sections).toBe(second!.sections)
      expect(first!.knownFeatures).toEqual(['cache'])
      expect(assistInputHash(next)).not.toBe(assistInputHash(second!))
    })
  })
})
