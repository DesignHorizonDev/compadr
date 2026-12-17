import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  ASSIST_KINDS,
  ASSIST_SCHEMA_VERSION,
  AssistRequestSchema,
  AssistSuggestionSchema,
  EXTRACT_MAX_DECISIONS,
  assistRequestJsonSchema,
  assistSuggestionJsonSchema,
  normalizeQuote,
  quoteAppearsIn,
} from './assist.ts'

describe('quoteAppearsIn', () => {
  const text = [
    '1. **The pool keeps at most ten connections.** A request waits for a',
    '   free one; it never opens an eleventh.',
    '',
    "> L'auteur décide, et l’agent propose.",
  ].join('\n')

  it('finds a quote across emphasis, line breaks and typographic apostrophes', () => {
    expect(
      quoteAppearsIn('The pool keeps at most ten connections.', text)
    ).toBe(true)
    expect(quoteAppearsIn('A request waits for a free one', text)).toBe(true)
    expect(quoteAppearsIn("L'auteur décide, et l'agent propose.", text)).toBe(
      true
    )
    expect(
      quoteAppearsIn('« The pool keeps at most ten connections. »', text)
    ).toBe(true)
  })

  it('finds the parts of a quote cut by an ellipsis, in their order', () => {
    expect(quoteAppearsIn('The pool keeps … an eleventh.', text)).toBe(true)
    expect(quoteAppearsIn('an eleventh. [...] The pool keeps', text)).toBe(
      false
    )
  })

  it('rejects a changed letter, a changed sign and an empty quote', () => {
    expect(
      quoteAppearsIn('The pool keeps at most tan connections.', text)
    ).toBe(false)
    expect(
      quoteAppearsIn('The pool keeps at most ten connections!', text)
    ).toBe(false)
    expect(quoteAppearsIn('', text)).toBe(false)
    expect(quoteAppearsIn(' … ', text)).toBe(false)
  })

  it('rejects a quote made of short fragments, or cut too many times', () => {
    expect(quoteAppearsIn('The pool … ten', text)).toBe(false)
    expect(quoteAppearsIn('The … at … ten … free … never', text)).toBe(false)
    expect(quoteAppearsIn('ten', text)).toBe(false)
  })

  it('normalizes white space and code marks only', () => {
    expect(normalizeQuote('  `a`\u00a0 *b*\n c. ')).toBe('a b c.')
  })
})

describe('AssistRequestSchema', () => {
  const extract = {
    kind: 'extract',
    schemaVersion: ASSIST_SCHEMA_VERSION,
    repository: { name: 'shop', commit: 'a'.repeat(40), adrDir: 'docs/adr' },
    document: {
      path: 'docs/appendix-b.md',
      title: 'Appendix B: Offline sync',
      class: 'probable-decision',
      status: 'Approved on 2026-03-02',
    },
    part: { index: 1, of: 2 },
    sections: [
      { anchor: '_head', title: null, text: '# Appendix B: Offline sync\n' },
      { anchor: '2.1', title: '2.1 Order', text: '### 2.1 Order\n\nText.\n' },
    ],
    otherSections: [{ anchor: '9', title: '9. Logs' }],
    citations: [
      { section: '2.1', files: [{ file: 'src/queue.ts', count: 2 }] },
      { section: null, files: [{ file: 'src/sync.ts', count: 1 }] },
    ],
    inventory: [
      { path: 'docs/appendix-c.md', shortName: 'Appendix C', status: null },
    ],
    nextNumber: 1,
    knownFeatures: ['offline-sync'],
  }

  it('reads an extract request, the sixth kind of the same version', () => {
    expect(ASSIST_KINDS).toEqual([
      'check',
      'consolidate',
      'plain',
      'draft',
      'accept',
      'extract',
    ])
    expect(ASSIST_SCHEMA_VERSION).toBe(1)
    expect(AssistRequestSchema.parse(extract)).toEqual(extract)
  })

  it('refuses an extract request without a section, a part or its known features', () => {
    for (const changed of [
      { sections: [] },
      { part: { index: 0, of: 2 } },
      { part: undefined },
      { knownFeatures: undefined },
      { document: { ...extract.document, class: 'record' } },
    ]) {
      expect(() =>
        AssistRequestSchema.parse({ ...extract, ...changed })
      ).toThrow()
    }
  })
})

describe('AssistSuggestionSchema', () => {
  const plain = {
    kind: 'plain',
    schemaVersion: ASSIST_SCHEMA_VERSION,
    status: 'suggested',
    provenance: {
      model: 'model',
      promptVersion: 'plain-1',
      inputHash: 'a'.repeat(64),
      createdAt: '2026-11-11T10:00:00Z',
    },
    summary: 'The team decided.',
  }

  it('reads a suggestion, whose status is always suggested', () => {
    expect(AssistSuggestionSchema.parse(plain)).toEqual(plain)
    expect(() =>
      AssistSuggestionSchema.parse({ ...plain, status: 'accepted' })
    ).toThrow()
    expect(() =>
      AssistSuggestionSchema.parse({
        ...plain,
        kind: 'check',
        findings: [
          {
            decision: 1,
            verdict: 'violated',
            quote: '',
            evidence: { path: 'a', text: '' },
            explanation: '',
          },
        ],
      })
    ).toThrow()
  })

  it('reads an extract suggestion of 30 decisions at most', () => {
    const decision = {
      title: 'Queue the writes',
      rule: 'The client queues every write while it is offline.',
      section: '2.1',
      quote: 'The client must queue every write.',
      sourceStatus: null,
      feature: 'offline-sync',
      relations: [
        { type: 'amends', section: '3', document: null, other: null },
      ],
      decision: 'The client queues the writes.',
    }
    const extract = {
      ...plain,
      summary: undefined,
      kind: 'extract',
      documentKind: 'probable-decision',
      decisions: Array.from({ length: EXTRACT_MAX_DECISIONS }, () => decision),
      skipped: [{ section: '1', reason: 'The section states the purpose.' }],
      leftOut: [{ section: '4', title: 'Keep the log' }],
    }
    expect(AssistSuggestionSchema.parse(extract).kind).toBe('extract')
    expect(() =>
      AssistSuggestionSchema.parse({
        ...extract,
        decisions: [...extract.decisions, decision],
      })
    ).toThrow()
    // A relation is an amendment or a replacement, and a quote is never empty.
    for (const changed of [
      { relations: [{ ...decision.relations[0], type: 'relates-to' }] },
      { quote: '' },
    ]) {
      expect(() =>
        AssistSuggestionSchema.parse({
          ...extract,
          decisions: [{ ...decision, ...changed }],
        })
      ).toThrow()
    }
  })

  it('matches the JSON Schemas published in schema/', () => {
    const committed = (name: string): unknown =>
      JSON.parse(
        readFileSync(new URL(`../schema/${name}`, import.meta.url), 'utf8')
      )
    expect(assistRequestJsonSchema()).toEqual(
      committed('assist-request.schema.json')
    )
    expect(assistSuggestionJsonSchema()).toEqual(
      committed('assist-suggestion.schema.json')
    )
  })
})
