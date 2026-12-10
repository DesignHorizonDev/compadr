import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  INVENTORY_SCHEMA_VERSION,
  type Inventory,
  type InventoryDocument,
} from '@compadr/format'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DraftState } from '../drafts.ts'
import { DraftContext } from '../drafts/draft-context.tsx'
import { makeDecision, makeReport } from '../testing/report.ts'
import {
  DocumentsView,
  documentName,
  sourceDocument,
} from './DocumentsView.tsx'

afterEach(cleanup)

function doc(
  path: string,
  fields: Partial<InventoryDocument> = {},
  cited: Partial<InventoryDocument['citations']> = {}
): InventoryDocument {
  return {
    path,
    title: null,
    class: 'guide',
    marks: [],
    status: null,
    shortNames: [],
    rules: [],
    copyOf: null,
    lines: 10,
    bytes: 200,
    excludedFromAssist: false,
    ...fields,
    citations: { count: 0, files: 0, sections: [], zones: [], ...cited },
  }
}

const inventory: Inventory = {
  schemaVersion: INVENTORY_SCHEMA_VERSION,
  generator: { name: 'compadr', version: '0.0.0' },
  repository: {
    name: 'shop',
    ref: 'main',
    commit: 'abc1234def',
    decisionsDir: 'docs/decisions',
  },
  generatedAt: '2026-12-09T10:00:00.000Z',
  documents: [
    doc(
      'docs/appendix-h.md',
      {
        title: 'Appendix H: storage',
        class: 'probable-decision',
        status: 'Accepted',
        shortNames: ['Appendix H'],
        rules: ['R6a'],
      },
      {
        count: 12,
        files: 4,
        sections: [{ section: '9', count: 3 }],
        zones: ['api'],
      }
    ),
    doc(
      'rfcs/0012-cache.md',
      {
        title: 'RFC 12: cache',
        class: 'probable-decision',
        marks: ['no-status'],
      },
      { count: 3, files: 2 }
    ),
    doc('docs/draft-search.md', {
      title: 'Search',
      class: 'draft',
      status: 'Draft',
    }),
    doc('docs/install.md', { title: 'Install' }),
    doc('CONTRIBUTING.md', { class: 'working-rules' }),
  ],
  releaseNotes: 4,
  citingFiles: 5,
  brokenCitations: [
    {
      file: 'src/store.ts',
      line: 8,
      cited: 'Appendix H §12',
      document: 'docs/appendix-h.md',
      reason: 'missing-section',
    },
  ],
}

const noDecisions = makeReport({ name: 'shop', adrDir: 'docs/decisions' })

function draftContext(init: (reportId: string) => Promise<DraftState>) {
  const reject = () => Promise.reject(new Error('not in this test'))
  return {
    draft: null,
    check: reject,
    anchor: reject,
    accept: reject,
    validateRules: reject,
    feature: reject,
    init,
    actions: new Set(['init'] as const),
    showReport: () => {},
    selectDraft: () => {},
  }
}

describe('DocumentsView', () => {
  it('lists the documents that look like decisions first, and names the source of a first decision', async () => {
    render(
      <DocumentsView
        report={noDecisions}
        reportId="shop"
        load={() => Promise.resolve(inventory)}
        onOpenDecisions={() => {}}
        onOpenDraft={() => {}}
      />
    )
    const table = within(
      await screen.findByRole('table', { name: 'Documents' })
    )
    expect(table.getByText('Appendix H: storage')).toBeTruthy()
    expect(table.getByText('Search')).toBeTruthy()
    expect(table.queryByText('Install')).toBeNull()
    const banner = within(
      screen.getByRole('region', { name: 'Write a first decision' })
    )
    expect(banner.getByText('Appendix H: storage')).toBeTruthy()
    expect(banner.getByText(/cites it 12 times in 4 files/)).toBeTruthy()
    expect(screen.getByText('4 release notes counted, not listed')).toBeTruthy()
  })

  it('filters by the cards, and lists the broken citations', async () => {
    const user = userEvent.setup()
    render(
      <DocumentsView
        report={noDecisions}
        reportId="shop"
        load={() => Promise.resolve(inventory)}
        onOpenDecisions={() => {}}
        onOpenDraft={() => {}}
      />
    )
    await screen.findByRole('table', { name: 'Documents' })
    await user.click(screen.getByRole('button', { name: /^Guides/ }))
    const guides = within(screen.getByRole('table', { name: 'Documents' }))
    expect(guides.getByText('Install')).toBeTruthy()
    expect(guides.queryByText('Appendix H: storage')).toBeNull()
    await user.click(screen.getByRole('button', { name: /^Broken citations/ }))
    const broken = within(
      screen.getByRole('table', { name: 'Broken citations' })
    )
    expect(broken.getByText('src/store.ts:8')).toBeTruthy()
    expect(broken.getByText('Appendix H §12')).toBeTruthy()
  })

  it('lists twice a line that cites the same missing document twice', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const twice = {
        file: 'src/a.ts',
        line: 3,
        cited: 'docs/x.md',
        document: 'docs/x.md',
        reason: 'missing-document' as const,
      }
      const user = userEvent.setup()
      render(
        <DocumentsView
          report={noDecisions}
          reportId="shop"
          load={() =>
            Promise.resolve({ ...inventory, brokenCitations: [twice, twice] })
          }
          onOpenDecisions={() => {}}
          onOpenDraft={() => {}}
        />
      )
      await screen.findByRole('table', { name: 'Documents' })
      await user.click(
        screen.getByRole('button', { name: /^Broken citations/ })
      )
      const broken = within(
        screen.getByRole('table', { name: 'Broken citations' })
      )
      expect(broken.getAllByText('src/a.ts:3')).toHaveLength(2)
      expect(
        error.mock.calls.some(call => String(call[0]).includes('same key'))
      ).toBe(false)
    } finally {
      error.mockRestore()
    }
  })

  it('opens the detail of a document', async () => {
    const user = userEvent.setup()
    render(
      <DocumentsView
        report={noDecisions}
        reportId="shop"
        load={() => Promise.resolve(inventory)}
        onOpenDecisions={() => {}}
        onOpenDraft={() => {}}
      />
    )
    const table = within(
      await screen.findByRole('table', { name: 'Documents' })
    )
    await user.click(table.getByRole('button', { name: /RFC 12: cache/ }))
    const detail = within(screen.getByRole('region', { name: 'RFC 12: cache' }))
    expect(detail.getByText('No status')).toBeTruthy()
    expect(detail.getByText('3 citations in 2 code files.')).toBeTruthy()
    await user.click(detail.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('region', { name: 'RFC 12: cache' })).toBeNull()
  })

  it('writes a first decision in the draft, then opens it', async () => {
    const user = userEvent.setup()
    const asked: string[] = []
    let opened = false
    render(
      <DraftContext.Provider
        value={draftContext(id => {
          asked.push(id)
          return Promise.resolve({} as DraftState)
        })}
      >
        <DocumentsView
          report={noDecisions}
          reportId="shop"
          load={() => Promise.resolve(inventory)}
          onOpenDecisions={() => {}}
          onOpenDraft={() => {
            opened = true
          }}
        />
      </DraftContext.Provider>
    )
    await user.click(
      screen.getByRole('button', { name: 'Write a first decision' })
    )
    expect(asked).toEqual(['shop'])
    expect(opened).toBe(true)
  })

  it('opens Decisions when the repository has decisions', async () => {
    const user = userEvent.setup()
    let opened = false
    render(
      <DocumentsView
        report={makeReport(
          { adrDir: 'docs/decisions' },
          { decisions: [makeDecision(1)] }
        )}
        reportId="shop"
        load={() => Promise.resolve(inventory)}
        onOpenDecisions={() => {
          opened = true
        }}
        onOpenDraft={() => {}}
      />
    )
    expect(
      screen.queryByRole('button', { name: 'Write a first decision' })
    ).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Open Decisions' }))
    expect(opened).toBe(true)
  })

  it('names the command when the server has no inventory', async () => {
    render(
      <DocumentsView
        report={noDecisions}
        reportId="shop"
        load={() => Promise.resolve(null)}
        onOpenDecisions={() => {}}
        onOpenDraft={() => {}}
      />
    )
    expect(
      await screen.findByText('This console lists no documents for this report')
    ).toBeTruthy()
    expect(screen.getByText('compadr inventory shop')).toBeTruthy()
  })
})

describe('sourceDocument', () => {
  it('takes the most cited probable decision that is not a copy, else a draft', () => {
    expect(sourceDocument(inventory)?.path).toBe('docs/appendix-h.md')
    const drafts = {
      ...inventory,
      documents: inventory.documents.filter(
        d => d.class !== 'probable-decision'
      ),
    }
    expect(sourceDocument(drafts)?.path).toBe('docs/draft-search.md')
    expect(
      sourceDocument({ ...inventory, documents: [doc('README.md')] })
    ).toBeUndefined()
  })
})

describe('documentName', () => {
  it('names a document by its title', () => {
    expect(
      documentName(doc('docs/rfcs/12.md', { title: 'RFC 12: cache' }))
    ).toBe('RFC 12: cache')
  })

  it('names the file when the title names a common section', () => {
    for (const title of [
      'Summary',
      'overview',
      'Introduction',
      'Abstract',
      'Résumé',
    ]) {
      expect(
        documentName(doc('docs/RFCS/20221122_virtual_sstable.md', { title }))
      ).toBe('20221122_virtual_sstable.md')
    }
    expect(
      documentName(doc('docs/rfcs/12.md', { title: 'Summary of the cache' }))
    ).toBe('Summary of the cache')
  })

  it('names the path when the document has no title', () => {
    expect(documentName(doc('docs/notes.md'))).toBe('docs/notes.md')
  })
})
