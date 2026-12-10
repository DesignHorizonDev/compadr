import { useId, useMemo, useRef, useState } from 'react'
import { count, shortCommit } from '../format.ts'
import {
  discardDraftCommand,
  publishDraftCommand,
  type DraftCommitSummary,
  type DraftState,
  type DraftSummary,
} from '../drafts.ts'
import type { Me, PortalSource } from '../portal.ts'
import { useDraft } from './draft-context.tsx'
import { DraftReview } from './DraftReview.tsx'
import {
  ActionBanner,
  Button,
  Card,
  DataTable,
  EmptyState,
  LocalCommand,
  useLocalCommand,
  type DataColumn,
} from '../ui/index.ts'
import './drafts.css'

/** The local draft of the repository: its commits, and how to publish it. */
export function DraftView({
  reportId,
  portal,
  me,
  onOpenDrift,
}: {
  reportId: string | undefined
  /** The portal, which reviews and publishes the draft in the browser. */
  portal?: PortalSource
  me?: Me | null
  /** Opens the Drift view, where the corrections of a draft start. */
  onOpenDrift?: () => void
}) {
  const { draft } = useDraft()
  if (draft === undefined) {
    return <p className="content-note">Loading the draft…</p>
  }
  if (draft === null) {
    return (
      <Card>
        <EmptyState title="This console keeps no draft">
          <p>
            The console server started with <code>compadr console</code> gathers
            the corrections of the pages in a local draft. This server runs with{' '}
            <code>--no-draft</code>, so the pages give the commands of each
            correction instead.
          </p>
        </EmptyState>
      </Card>
    )
  }
  return (
    <div className="draft-page">
      <DraftContent
        draft={draft}
        reportId={reportId}
        review={portal && me ? { portal, me } : undefined}
        onOpenDrift={onOpenDrift}
      />
      <DraftList draft={draft} />
    </div>
  )
}

const COMMIT_COLUMNS: readonly DataColumn<DraftCommitSummary>[] = [
  {
    id: 'commit',
    header: 'Commit',
    value: commit => shortCommit(commit.commit),
    cell: commit => <code>{shortCommit(commit.commit)}</code>,
    sortable: false,
    hideable: false,
    width: 96,
  },
  {
    id: 'subject',
    header: 'Correction',
    value: commit => commit.subject,
    sortable: false,
    hideable: false,
  },
  {
    id: 'author',
    header: 'Author',
    value: commit => commit.author,
    sortable: false,
  },
]

function DraftContent({
  draft,
  reportId,
  review,
  onOpenDrift,
}: {
  draft: DraftState
  reportId: string | undefined
  review?: { portal: PortalSource; me: Me }
  onOpenDrift?: () => void
}) {
  const { showReport } = useDraft()
  const publish = useRef<HTMLDivElement>(null)
  const commands = useLocalCommand('draft')
  if (draft.commits.length === 0) {
    return (
      <Card title="Corrections">
        <EmptyState
          title="No correction yet"
          action={
            onOpenDrift && (
              <Button variant="primary" onClick={onOpenDrift}>
                Open Drift
              </Button>
            )
          }
        >
          <p>
            Each correction made in a page adds a commit to the draft{' '}
            <strong>{draft.name}</strong>, for example a link marked as checked,
            a link anchored on its symbol, or a proposed decision accepted.
            Drift lists the links that need a correction.
          </p>
        </EmptyState>
      </Card>
    )
  }
  const onDraftReport = reportId === draft.reportId
  // The publication happens in the card below: on the portal through the
  // review, otherwise through the command line when the console gives it.
  const canPublish = review !== undefined || commands
  return (
    <>
      <ActionBanner
        tone="info"
        kicker="Next step"
        title={`Publish ${count(draft.commits.length, 'correction')} as one pull request`}
        fine="The repository changes only when someone publishes the draft."
        actions={
          <>
            {canPublish && (
              <Button
                variant="primary"
                onClick={() =>
                  publish.current?.scrollIntoView?.({ block: 'start' })
                }
              >
                {review ? 'Review and publish' : 'Publish the draft'}
              </Button>
            )}
            {draft.reportId !== null && (
              <Button
                disabled={onDraftReport}
                onClick={() => showReport(draft.reportId!)}
              >
                {onDraftReport
                  ? 'The report of the draft is on screen'
                  : 'Show the report of the draft'}
              </Button>
            )}
          </>
        }
      >
        <p>
          The draft <strong>{draft.name}</strong> starts from commit{' '}
          <code>{shortCommit(draft.base ?? '')}</code>
          {draft.baseBranch !== null && (
            <>
              {' '}
              of <code>{draft.baseBranch}</code>
            </>
          )}
          .
        </p>
      </ActionBanner>
      <Card
        title="Corrections"
        flush
        actions={
          draft.reportId !== null && (
            <Button
              size="small"
              disabled={reportId === draft.baseReportId}
              onClick={() => showReport(draft.baseReportId)}
            >
              Show the report of the repository
            </Button>
          )
        }
      >
        <DataTable
          label="Commits of the draft"
          rows={draft.commits}
          columns={COMMIT_COLUMNS}
          rowId={commit => commit.commit}
          foot={shown => count(shown, 'commit')}
          stack
        />
      </Card>
      {canPublish && (
        <div ref={publish} className="draft-publish">
          <Card title="Publish">
            {review ? (
              <DraftReview
                key={`${draft.baseReportId}:${draft.name}`}
                portal={review.portal}
                me={review.me}
                repository={draft.baseReportId}
                draft={draft.name}
              />
            ) : (
              <>
                <LocalCommand kind="draft" command={publishDraftCommand(draft)}>
                  <p className="proposal-label">
                    Publish the draft as one pull request with the command line
                  </p>
                </LocalCommand>
                <LocalCommand kind="draft" command={discardDraftCommand(draft)}>
                  <p className="proposal-label">Or delete it</p>
                </LocalCommand>
              </>
            )}
          </Card>
        </div>
      )}
    </>
  )
}

/** The columns of the other drafts, with the button that chooses one. */
function draftColumns(
  select: (name: string) => void
): DataColumn<DraftSummary>[] {
  return [
    {
      id: 'name',
      header: 'Draft',
      value: d => d.name,
      cell: d => <strong>{d.name}</strong>,
      hideable: false,
    },
    {
      id: 'commits',
      header: 'Commits',
      value: d => d.commits,
      align: 'end',
      width: 96,
    },
    {
      id: 'authors',
      header: 'Authors',
      value: d => d.authors.join(', '),
      sortable: false,
    },
    {
      id: 'use',
      header: 'Action',
      value: () => null,
      cell: d => (
        <Button
          size="small"
          aria-label={`Use the draft ${d.name}`}
          onClick={() => select(d.name)}
        >
          Use
        </Button>
      ),
      sortable: false,
      hideable: false,
      width: 88,
    },
  ]
}

/**
 * The drafts of the repository, which the whole team sees, and the choice of
 * the draft that the actions of the pages fill.
 */
function DraftList({ draft }: { draft: DraftState }) {
  const { selectDraft } = useDraft()
  const [name, setName] = useState('')
  const nameId = useId()
  const others = useMemo(
    () => draft.drafts.filter(d => d.name !== draft.name),
    [draft]
  )
  const columns = useMemo(() => draftColumns(selectDraft), [selectDraft])
  return (
    <Card title="Drafts of the repository">
      <p>
        The corrections of the pages go to the draft{' '}
        <strong>{draft.name}</strong>.
      </p>
      {others.length > 0 && (
        <DataTable
          label="Other drafts of the repository"
          rows={others}
          columns={columns}
          rowId={d => d.name}
          stack
        />
      )}
      <form
        className="draft-form"
        onSubmit={event => {
          event.preventDefault()
          if (name.trim() !== '') selectDraft(name.trim())
          setName('')
        }}
      >
        <label htmlFor={nameId}>Fill another draft</label>
        <input
          id={nameId}
          className="select"
          value={name}
          placeholder="name"
          pattern="[A-Za-z0-9][A-Za-z0-9._\-]*"
          onChange={event => setName(event.target.value)}
        />
        <Button type="submit">Use this draft</Button>
      </form>
    </Card>
  )
}
