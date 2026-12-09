// The Documents page: the documents of the repository outside its decision
// records, each one in a class, with their citations in the code. Its main
// action writes a first decision, or opens the decisions of a repository
// that has some.
import { useEffect, useMemo, useState } from 'react'
import type {
  BrokenCitation,
  DocumentClass,
  DriftReport,
  Inventory,
  InventoryDocument,
} from '@compadr/format'
import { useDraft } from '../drafts/draft-context.tsx'
import { count, shortCommit } from '../format.ts'
import {
  ActionBanner,
  Button,
  Card,
  DataTable,
  Tallies,
  EmptyState,
  LocalCommand,
  type DataColumn,
} from '../ui/index.ts'
import { fetchInventory } from './inventory.ts'
import './documents.css'

type Loaded =
  | { state: 'loading' }
  | { state: 'ready'; inventory: Inventory | null }
  | { state: 'error'; message: string }

/** The groups that the cards of the page show, one at a time. */
export type DocumentTally = 'candidates' | 'guide' | 'working-rules' | 'broken'

const TALLIES: readonly DocumentTally[] = [
  'candidates',
  'guide',
  'working-rules',
  'broken',
]

const TALLY_LABELS: Record<DocumentTally, string> = {
  candidates: 'Look like decisions',
  guide: 'Guides',
  'working-rules': 'Working rules',
  broken: 'Broken citations',
}

export const CLASS_LABELS: Record<DocumentClass, string> = {
  'probable-decision': 'Probable decision',
  draft: 'Draft',
  guide: 'Guide',
  'working-rules': 'Working rules',
}

const MARK_LABELS: Record<InventoryDocument['marks'][number], string> = {
  copy: 'Copy',
  superseded: 'Superseded',
  'no-status': 'No status',
}

const CLASS_ORDER: Record<DocumentClass, number> = {
  'probable-decision': 0,
  draft: 1,
  guide: 2,
  'working-rules': 3,
}

const isCandidate = (document: InventoryDocument) =>
  document.class === 'probable-decision' || document.class === 'draft'

function inTally(document: InventoryDocument, tally: DocumentTally): boolean {
  if (tally === 'candidates') return isCandidate(document)
  return document.class === tally
}

/**
 * The document that a first decision starts from: the probable decision
 * that the code cites most, else the draft that the code cites most.
 */
export function sourceDocument(
  inventory: Inventory
): InventoryDocument | undefined {
  const byCitations = (a: InventoryDocument, b: InventoryDocument) =>
    b.citations.count - a.citations.count || a.path.localeCompare(b.path)
  const originals = inventory.documents.filter(d => !d.marks.includes('copy'))
  return (
    originals
      .filter(d => d.class === 'probable-decision')
      .sort(byCitations)[0] ??
    originals.filter(d => d.class === 'draft').sort(byCitations)[0]
  )
}

// A first heading that names a common section, such as "Summary", tells
// one document from another no better than nothing: the page names the file
// instead.
const GENERIC_TITLE = /^(?:summary|overview|introduction|abstract|résumé)$/i

/** The name of a document on the page: its title, or else its file name. */
export function documentName(document: InventoryDocument): string {
  const title = document.title?.trim()
  if (title && !GENERIC_TITLE.test(title)) return title
  return title
    ? document.path.slice(document.path.lastIndexOf('/') + 1)
    : document.path
}

function documentColumns(
  onSelect: (path: string) => void
): DataColumn<InventoryDocument>[] {
  return [
    {
      id: 'document',
      header: 'Document',
      value: documentName,
      cell: row => (
        <button
          type="button"
          className="signal-title documents-name"
          onClick={() => onSelect(row.path)}
        >
          <span>{documentName(row)}</span>
          {row.title !== null && (
            <code className="documents-path">{row.path}</code>
          )}
        </button>
      ),
      hideable: false,
      width: 360,
    },
    {
      id: 'class',
      header: 'Class',
      value: row => CLASS_LABELS[row.class],
      filter: true,
      width: 150,
    },
    {
      id: 'status',
      header: 'Status',
      value: row => row.status ?? '',
      cell: row => <span className="muted">{row.status ?? '–'}</span>,
      width: 160,
    },
    {
      id: 'citations',
      header: 'Citations',
      value: row => row.citations.count,
      cell: row => <span className="muted">{row.citations.count}</span>,
      align: 'end',
      width: 100,
    },
    {
      id: 'files',
      header: 'Code files',
      value: row => row.citations.files,
      cell: row => <span className="muted">{row.citations.files}</span>,
      align: 'end',
      width: 110,
    },
    {
      id: 'zones',
      header: 'Zones',
      value: row => row.citations.zones.join(', '),
      cell: row => (
        <span className="muted">
          {row.citations.zones.length === 0
            ? '–'
            : row.citations.zones.join(', ')}
        </span>
      ),
      hidden: true,
    },
    {
      id: 'marks',
      header: 'Marks',
      value: row => row.marks.map(mark => MARK_LABELS[mark]).join(', '),
      cell: row => (
        <span className="documents-marks">
          {row.marks.map(mark => (
            <span key={mark} className="ui-pill ui-pill-info">
              {MARK_LABELS[mark]}
            </span>
          ))}
        </span>
      ),
      width: 160,
    },
  ]
}

const BROKEN_REASONS: Record<BrokenCitation['reason'], string> = {
  'missing-document': 'The cited document is not in the repository',
  'missing-section': 'The document has no heading with this number',
}

const brokenColumns: DataColumn<BrokenCitation & { id: string }>[] = [
  {
    id: 'file',
    header: 'Code file',
    value: row => `${row.file}:${row.line}`,
    cell: row => (
      <code>
        {row.file}:{row.line}
      </code>
    ),
    hideable: false,
    width: 300,
  },
  {
    id: 'cited',
    header: 'Citation',
    value: row => row.cited,
    cell: row => <code>{row.cited}</code>,
    width: 220,
  },
  {
    id: 'reason',
    header: 'Reason',
    value: row => BROKEN_REASONS[row.reason],
    filter: true,
  },
]

function DocumentDetail({
  document,
  byPath,
  onSelect,
  onClose,
}: {
  document: InventoryDocument
  byPath: ReadonlyMap<string, InventoryDocument>
  onSelect: (path: string) => void
  onClose: () => void
}) {
  const original =
    document.copyOf === null ? undefined : byPath.get(document.copyOf)
  return (
    <Card
      title={documentName(document)}
      description={<code>{document.path}</code>}
      actions={
        <Button size="small" onClick={onClose}>
          Close
        </Button>
      }
    >
      <dl className="documents-detail">
        <dt>Class</dt>
        <dd>{CLASS_LABELS[document.class]}</dd>
        <dt>Status</dt>
        <dd>
          {document.status ?? 'The head of the document gives no status.'}
        </dd>
        {document.marks.length > 0 && (
          <>
            <dt>Marks</dt>
            <dd>{document.marks.map(mark => MARK_LABELS[mark]).join(', ')}</dd>
          </>
        )}
        {original !== undefined && (
          <>
            <dt>Copy of</dt>
            <dd>
              <button
                type="button"
                className="signal-title"
                onClick={() => onSelect(original.path)}
              >
                <code>{original.path}</code>
              </button>
            </dd>
          </>
        )}
        {document.shortNames.length > 0 && (
          <>
            <dt>Cited as</dt>
            <dd>{document.shortNames.join(', ')}</dd>
          </>
        )}
        {document.rules.length > 0 && (
          <>
            <dt>Named rules</dt>
            <dd>{document.rules.join(', ')}</dd>
          </>
        )}
        <dt>Citations</dt>
        <dd>
          {document.citations.count === 0
            ? 'No code file cites this document.'
            : `${count(document.citations.count, 'citation')} in ${count(document.citations.files, 'code file')}.`}
        </dd>
        {document.citations.sections.length > 0 && (
          <>
            <dt>Sections cited</dt>
            <dd>
              {document.citations.sections
                .map(s => `§${s.section} (${s.count})`)
                .join(', ')}
            </dd>
          </>
        )}
        {document.citations.zones.length > 0 && (
          <>
            <dt>Zones</dt>
            <dd>{document.citations.zones.join(', ')}</dd>
          </>
        )}
        <dt>Length</dt>
        <dd>{count(document.lines, 'line')}</dd>
      </dl>
    </Card>
  )
}

/** The button that writes a first decision from a template in the draft. */
function WriteFirstDecision({
  reportId,
  onWritten,
  onHowTo,
}: {
  reportId: string | undefined
  /** Opens the draft that holds the record. */
  onWritten: () => void
  /** Opens the page that tells how to write a record by hand. */
  onHowTo: () => void
}) {
  const drafts = useDraft()
  const [state, setState] = useState<
    | { state: 'idle' }
    | { state: 'writing' }
    | { state: 'failed'; message: string }
  >({ state: 'idle' })
  if (reportId === undefined || !drafts.actions.has('init')) {
    return (
      <Button variant="primary" onClick={onHowTo}>
        Write a first decision
      </Button>
    )
  }
  return (
    <>
      <Button
        variant="primary"
        disabled={state.state === 'writing'}
        onClick={() => {
          setState({ state: 'writing' })
          drafts.init(reportId, { kind: 'template' }).then(
            () => {
              setState({ state: 'idle' })
              onWritten()
            },
            (error: unknown) =>
              setState({
                state: 'failed',
                message: error instanceof Error ? error.message : String(error),
              })
          )
        }}
      >
        {state.state === 'writing'
          ? 'Writing the record…'
          : 'Write a first decision'}
      </Button>
      {state.state === 'failed' && (
        <p role="alert">The record cannot be written: {state.message}</p>
      )}
    </>
  )
}

function NextAction({
  report,
  reportId,
  inventory,
  onOpenDecisions,
  onOpenDraft,
}: {
  report: DriftReport
  reportId: string | undefined
  inventory: Inventory | null
  onOpenDecisions: () => void
  onOpenDraft: () => void
}) {
  const dir = report.repository.adrDir
  if (report.decisions.length > 0) {
    return (
      <ActionBanner
        tone="info"
        title={`This repository records ${count(report.decisions.length, 'decision')} in ${dir}`}
        actions={
          <Button variant="primary" onClick={onOpenDecisions}>
            Open Decisions
          </Button>
        }
      >
        <p>
          This page lists the other documents of the repository. A document that
          looks like a decision can become a record of {dir}.
        </p>
      </ActionBanner>
    )
  }
  const source = inventory === null ? undefined : sourceDocument(inventory)
  return (
    <ActionBanner
      kicker="Next step"
      title="Write a first decision"
      actions={
        <WriteFirstDecision
          reportId={reportId}
          onWritten={onOpenDraft}
          onHowTo={onOpenDecisions}
        />
      }
    >
      <p>
        This repository has no decision record in {dir}. A first record writes
        down one decision that the team already follows.
      </p>
      {source !== undefined && (
        <p className="documents-source">
          Start by reading <b>{documentName(source)}</b> (
          <code>{source.path}</code>).{' '}
          {source.citations.count === 0
            ? 'No code file cites it yet.'
            : `The code cites it ${count(source.citations.count, 'time')} in ${count(source.citations.files, 'file')}.`}
        </p>
      )}
    </ActionBanner>
  )
}

export function DocumentsView({
  report,
  reportId,
  load = fetchInventory,
  onOpenDecisions,
  onOpenDraft,
}: {
  report: DriftReport
  reportId: string | undefined
  /** Reads the inventory of a report; the route of the server by default. */
  load?: (reportId: string) => Promise<Inventory | null>
  onOpenDecisions: () => void
  onOpenDraft: () => void
}) {
  // The page is keyed by its report: a new report mounts a new page.
  const [loaded, setLoaded] = useState<Loaded>(() =>
    reportId === undefined
      ? { state: 'ready', inventory: null }
      : { state: 'loading' }
  )
  const [tally, setTally] = useState<DocumentTally>('candidates')
  const [selected, setSelected] = useState<string | undefined>()

  useEffect(() => {
    if (reportId === undefined) return
    let active = true
    load(reportId).then(
      inventory => active && setLoaded({ state: 'ready', inventory }),
      (error: unknown) =>
        active &&
        setLoaded({
          state: 'error',
          message: error instanceof Error ? error.message : String(error),
        })
    )
    return () => {
      active = false
    }
  }, [reportId, load])

  const inventory = loaded.state === 'ready' ? loaded.inventory : null
  const documents = useMemo(
    () =>
      [...(inventory?.documents ?? [])].sort(
        (a, b) =>
          CLASS_ORDER[a.class] - CLASS_ORDER[b.class] ||
          b.citations.count - a.citations.count ||
          a.path.localeCompare(b.path)
      ),
    [inventory]
  )
  const byPath = useMemo(
    () => new Map(documents.map(d => [d.path, d])),
    [documents]
  )
  const broken = useMemo(
    () =>
      // One line may cite the same missing document twice: the index of the
      // citation keeps the identifier of each row unique.
      (inventory?.brokenCitations ?? []).map((b, index) => ({
        ...b,
        id: `${index}:${b.file}:${b.line}:${b.cited}`,
      })),
    [inventory]
  )
  const columns = useMemo(() => documentColumns(setSelected), [])
  const shown = useMemo(
    () => (tally === 'broken' ? [] : documents.filter(d => inTally(d, tally))),
    [documents, tally]
  )
  const open = selected === undefined ? undefined : byPath.get(selected)
  const ofClass = (c: DocumentClass) =>
    documents.filter(d => d.class === c).length
  const candidates = documents.filter(isCandidate)
  const tallyValue: Record<DocumentTally, number> = {
    candidates: candidates.length,
    guide: ofClass('guide'),
    'working-rules': ofClass('working-rules'),
    broken: broken.length,
  }
  const detail: Record<DocumentTally, string> = {
    candidates: `${count(ofClass('probable-decision'), 'probable decision')}\u00a0· ${count(ofClass('draft'), 'draft')}`,
    guide: 'How to use or run the project',
    'working-rules': 'How people work on the repository',
    broken: 'Citations of a missing document or section',
  }
  const command = `compadr inventory ${report.repository.name}`

  return (
    <div className="documents">
      <p className="content-note documents-meta">
        <span>
          <code>{report.repository.ref}</code> at commit{' '}
          <code>{shortCommit(report.repository.commit)}</code>
        </span>
        {inventory !== null && inventory.releaseNotes > 0 && (
          <span>
            {count(inventory.releaseNotes, 'release note')} counted, not listed
          </span>
        )}
      </p>
      <NextAction
        report={report}
        reportId={reportId}
        inventory={inventory}
        onOpenDecisions={onOpenDecisions}
        onOpenDraft={onOpenDraft}
      />
      {loaded.state === 'loading' && (
        <p className="muted">Reading the documents of the repository…</p>
      )}
      {loaded.state === 'error' && (
        <Card>
          <EmptyState title="The documents cannot be read">
            <p>{loaded.message}</p>
          </EmptyState>
        </Card>
      )}
      {loaded.state === 'ready' && inventory === null && (
        <Card>
          <EmptyState title="This console lists no documents for this report">
            <p>
              The server of the console does not read the repository of this
              report.
            </p>
            <LocalCommand kind="drift" command={command}>
              <p>
                To list the documents on your computer, run this command in a
                clone of the repository:
              </p>
            </LocalCommand>
          </EmptyState>
        </Card>
      )}
      {inventory !== null && (
        <>
          <Tallies
            label="Show"
            tallies={TALLIES.map(candidate => ({
              id: candidate,
              label: TALLY_LABELS[candidate],
              value: tallyValue[candidate],
              detail: detail[candidate],
            }))}
            value={tally}
            onChange={setTally}
          />
          {open !== undefined && (
            <DocumentDetail
              document={open}
              byPath={byPath}
              onSelect={setSelected}
              onClose={() => setSelected(undefined)}
            />
          )}
          <Card flush>
            {tally === 'broken' ? (
              <DataTable
                label="Broken citations"
                stack
                rows={broken}
                columns={brokenColumns}
                rowId={row => row.id}
                search="Search in files and citations"
                initialSort={{ id: 'file' }}
                empty="No citation of the code names a missing document or section."
                foot={visible =>
                  `${visible} of ${count(broken.length, 'broken citation')}`
                }
              />
            ) : (
              <DataTable
                label="Documents"
                stack
                rows={shown}
                columns={columns}
                rowId={row => row.path}
                search="Search in titles, paths and statuses"
                pageSize={50}
                empty={
                  documents.length === 0
                    ? 'The repository holds no document outside its decision records.'
                    : tally === 'candidates'
                      ? 'No document of the repository looks like it holds decisions.'
                      : 'No document of the repository is in this group.'
                }
                foot={visible =>
                  `${visible} of ${count(documents.length, 'document')}`
                }
              />
            )}
          </Card>
        </>
      )}
    </div>
  )
}
