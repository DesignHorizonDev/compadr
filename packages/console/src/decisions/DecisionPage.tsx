// The page of one decision. The header gives its status and dates, the
// banner its next action, and four tabs its text, its code links, the files
// that cite it and its history.
import { AssistMissingContext, PortalHint } from '../hints.tsx'
import { useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type {
  Attribution,
  Decision,
  DriftReport,
  ReplacedRule,
} from '@compadr/format'
import type { CreditsManager } from '../assist-confirm.tsx'
import type { PlainSource } from '../assist.ts'
import type { DraftState } from '../drafts.ts'
import { AddToDraftButton, useDraft } from '../drafts/draft-context.tsx'
import { LevelBadge } from '../drift/DriftView.tsx'
import { LevelLegend } from '../drift/LevelLegend.tsx'
import {
  decisionLabel,
  decisionLabelIn,
  DRIFT_LEVELS,
  formatDate,
  LEVELS,
  referenceTarget,
} from '../drift/signals.ts'
import { ruleWhereabouts } from '../features/features.ts'
import { Markdown } from '../features/markdown.tsx'
import { count, shortCommit } from '../format.ts'
import { safeHref } from '../links.ts'
import type { ReportSource } from '../reports.ts'
import {
  ActionBanner,
  Button,
  Card,
  DataTable,
  DecisionStatus,
  FilterChips,
  LocalCommand,
  PageHeader,
  StatusPill,
  useLocalCommand,
  type DataColumn,
  type Tone,
} from '../ui/index.ts'
import { PlainSection } from './PlainSection.tsx'
import { RecommendationSection } from './RecommendationSection.tsx'
import { RecordFile } from './RecordFile.tsx'
import {
  attributionLabel,
  dateLabel,
  decisionBanner,
  type DecisionBanner,
  decisionHistory,
  decisionPage,
  describeAttribution,
  linkCounts,
  type LinkCounts,
  markCheckedCommand,
  type CitingFile,
  type CodeLink,
  type HistoryEntry,
} from './decisions.ts'
import './decisions.css'

type Tab = 'decision' | 'links' | 'cited' | 'history'

const TABS: { id: Tab; label: string }[] = [
  { id: 'decision', label: 'Decision' },
  { id: 'links', label: 'Code links' },
  { id: 'cited', label: 'Cited by' },
  { id: 'history', label: 'History' },
]

/** The filters of the code links, as chips above their table. */
type LinkChip = 'repair' | 'check' | 'review' | 'order' | 'in-sync' | 'all'

const LINK_CHIPS: {
  id: LinkChip
  label: string
  test: (link: CodeLink) => boolean
}[] = [
  { id: 'repair', label: 'To repair', test: link => link.level === 'broken' },
  { id: 'check', label: 'To check', test: link => checkable(link) },
  { id: 'review', label: 'To review', test: link => link.level === 'review' },
  { id: 'order', label: 'Review order', test: link => link.level === 'order' },
  { id: 'in-sync', label: 'In sync', test: link => link.level === null },
  { id: 'all', label: 'All', test: () => true },
]

/** The filters of the files that cite a decision. */
type CitedChip = 'code' | 'documentation'

/** The kind of a banner of the next step, on its pill. */
const BANNER_KINDS: Record<
  NonNullable<DecisionBanner>['kind'],
  { tone: Tone; symbol: string; label: string }
> = {
  applies: { tone: 'order', symbol: '✓', label: 'Applied by the code' },
  broken: { tone: 'broken', symbol: '✗', label: 'Broken links' },
  review: { tone: 'review', symbol: '⚠', label: 'Links to review' },
  superseded: { tone: 'info', symbol: '↪', label: 'Replaced' },
}

/** The kicker of a banner of the next step: its role, then its kind. */
function NextStepKicker({
  kind,
}: {
  kind: NonNullable<DecisionBanner>['kind']
}) {
  const { tone, symbol, label } = BANNER_KINDS[kind]
  return (
    <>
      Next step{' '}
      <StatusPill tone={tone}>
        <span aria-hidden="true">{symbol}</span> {label}
      </StatusPill>
    </>
  )
}

/** The status of a decision, as its pill names it. */
function statusText(decision: Decision): string {
  if (decision.status === 'unknown') return decision.rawStatus || 'No status'
  return decision.status[0]!.toUpperCase() + decision.status.slice(1)
}

/** The state of the code links of a decision, with its count. */
function LinkStatePill({ counts }: { counts: LinkCounts }) {
  if (counts.broken > 0) {
    return (
      <StatusPill tone="broken">
        <span aria-hidden="true">✗</span> {count(counts.broken, 'broken link')}
      </StatusPill>
    )
  }
  if (counts.review > 0) {
    return (
      <StatusPill tone="review">
        <span aria-hidden="true">⚠</span> {count(counts.review, 'link')} to
        review
      </StatusPill>
    )
  }
  if (counts.order > 0) {
    return (
      <StatusPill tone="order">
        <span aria-hidden="true">↻</span> {count(counts.order, 'link')} in
        review order
      </StatusPill>
    )
  }
  if (counts['in-sync'] > 0) {
    return (
      <StatusPill tone="in-sync">
        <span aria-hidden="true">✓</span> In sync
      </StatusPill>
    )
  }
  return null
}

/** The count of a tab, on a pill. */
function TabPill({ tone, children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={`tab-pill${tone ? ` tab-pill-${tone}` : ''}`}>
      {children}
    </span>
  )
}

/**
 * The names of an attribution, with a link to its pull request. A label that
 * already says the role leaves it out.
 */
function AttributionText({
  attribution,
  labelled = false,
}: {
  attribution: Attribution
  labelled?: boolean
}) {
  const pull = attribution.pullRequest
  if (attribution.source !== 'pull-request' || pull === undefined) {
    return <>{describeAttribution(attribution)}</>
  }
  return (
    <>
      {attribution.names.join(', ')} ({labelled ? 'pull request' : pull.role}{' '}
      <a href={safeHref(pull.url)} rel="noreferrer" title={pull.title}>
        #{pull.number}
      </a>
      )
    </>
  )
}

function ReplacedRules({
  rules,
  report,
}: {
  rules: ReplacedRule[]
  report: DriftReport
}) {
  const decisions = new Map(report.decisions.map(d => [d.number, d]))
  return (
    <ul className="replaced-rules" aria-label="Replaced rules">
      {rules.map(rule => (
        <li key={`${rule.target}:${rule.quote}`}>
          <q>{rule.quote}</q>{' '}
          <span className="muted">{ruleWhereabouts(rule, decisions)}</span>
        </li>
      ))}
    </ul>
  )
}

/** Whether a person can record a link as checked. */
const checkable = (link: CodeLink) =>
  link.level === 'review' || link.level === 'order'

function linkRank(link: CodeLink): number {
  return link.level === null
    ? DRIFT_LEVELS.length
    : DRIFT_LEVELS.indexOf(link.level)
}

const LINK_COLUMNS: DataColumn<CodeLink>[] = [
  {
    id: 'cited',
    header: 'Cited',
    value: link => referenceTarget(link.reference),
    cell: link => (
      <>
        <code>{referenceTarget(link.reference)}</code>
        <p className="signal-target muted">
          line {link.reference.adrLine} of the record
        </p>
      </>
    ),
    hideable: false,
    width: 340,
  },
  {
    id: 'state',
    header: 'State',
    value: linkRank,
    cell: link => (
      <>
        {link.level ? (
          <LevelBadge level={link.level} />
        ) : (
          <span className="badge badge-in-sync">
            <span aria-hidden="true">✓</span> In sync
          </span>
        )}
        <p className="signal-target muted">{link.title}</p>
      </>
    ),
    hideable: false,
    width: 200,
  },
  {
    id: 'citedAt',
    header: 'Cited on',
    value: link => link.reference.citedAt ?? '',
    cell: link => (
      <span className="muted">
        {link.reference.citedAt ? formatDate(link.reference.citedAt) : '–'}
      </span>
    ),
    width: 120,
  },
  {
    id: 'checkedAt',
    header: 'Last check',
    value: link => link.reference.checkedAt ?? '',
    cell: link =>
      link.reference.checkedAt ? (
        <span className="muted">
          {formatDate(link.reference.checkedAt)}
          {link.reference.checkedBy && (
            <span className="signal-target block">
              by <AttributionText attribution={link.reference.checkedBy} />
            </span>
          )}
        </span>
      ) : (
        <span className="muted">Never</span>
      ),
    width: 150,
  },
]

const CITED_COLUMNS: DataColumn<CitingFile>[] = [
  {
    id: 'file',
    header: 'File',
    value: file => file.file,
    cell: file => <code>{file.file}</code>,
    hideable: false,
  },
  {
    id: 'lines',
    header: 'Lines',
    value: file => file.lines.length,
    cell: file => <span className="muted">{file.lines.join(', ')}</span>,
    width: 140,
  },
  {
    id: 'kind',
    header: 'Kind',
    value: file => (file.inCode ? 'Code' : 'Documentation'),
    cell: file => (
      <span className="ui-tag">{file.inCode ? 'Code' : 'Documentation'}</span>
    ),
    width: 130,
  },
]

const HISTORY_COLUMNS: DataColumn<HistoryEntry>[] = [
  {
    id: 'date',
    header: 'Date',
    value: entry => entry.date,
    cell: entry => <span className="muted">{formatDate(entry.date)}</span>,
    hideable: false,
    width: 130,
  },
  {
    id: 'event',
    header: 'Event',
    value: entry => entry.text,
    sortable: false,
    hideable: false,
    cell: entry =>
      entry.kind === 'commit' ? (
        <>
          {entry.text}{' '}
          <code className="muted">{shortCommit(entry.commit!)}</code>
        </>
      ) : (
        <>
          <span className="badge badge-in-sync">
            <span aria-hidden="true">✓</span> Checked
          </span>{' '}
          <code>{entry.text}</code>
        </>
      ),
  },
  {
    id: 'by',
    header: 'By',
    value: entry => entry.by?.names.join(', ') ?? '',
    cell: entry =>
      entry.by === null ? (
        <span className="muted">–</span>
      ) : entry.kind === 'commit' ? (
        entry.by.names.join(', ')
      ) : (
        <AttributionText attribution={entry.by} />
      ),
    width: 180,
  },
]

const historyId = (entry: HistoryEntry) => entry.id

export function DecisionPageView({
  report,
  number,
  onSelect,
  onOpenDraft,
  recommendationOf,
  plainOf,
  fileOf,
  draftReports,
}: {
  report: DriftReport
  number: number
  onSelect: (number: number) => void
  /** Shows the Draft view, once a person added to the draft. */
  onOpenDraft?: () => void
  recommendationOf?: { source: ReportSource; id: string }
  plainOf?: {
    source: PlainSource
    id: string
    /** Who manages the AI credits, for the dialog of a new version. */
    credits?: CreditsManager
    /** Whether the server says it is the console on a workstation. */
    local?: boolean
  }
  /** Where the whole file of the decision comes from, when the server serves it. */
  fileOf?: { source: ReportSource; id: string }
  /** Where the report of the tip of the draft comes from. */
  draftReports?: Pick<ReportSource, 'get'>
}) {
  const page = useMemo(() => decisionPage(report, number), [report, number])!
  const label = useMemo(() => decisionLabelIn(report.decisions), [report])
  const [tab, setTab] = useState<Tab>('decision')
  const counts = linkCounts(page)
  // The links open on those to check first, then on those to
  // repair.
  const firstChip: LinkChip =
    counts.review + counts.order > 0
      ? 'check'
      : counts.broken > 0
        ? 'repair'
        : 'all'
  const [linkChip, setLinkChip] = useState<LinkChip>(firstChip)
  const codeFiles = page.citedBy.filter(file => file.inCode).length
  const [citedChip, setCitedChip] = useState<CitedChip>(
    codeFiles > 0 ? 'code' : 'documentation'
  )
  const { draft, check, accept, actions } = useDraft()
  // The draft after the last addition from this page.
  const [added, setAdded] = useState<{
    state: DraftState
    action: 'accepted' | 'checked'
  }>()
  const markChecked = useLocalCommand('mark-checked')
  const { decision } = page
  const banner = decisionBanner(page)
  const assistMissing = useContext(AssistMissingContext)
  const stepInDraft = useStepInDraft(draftReports, draft, number, banner)
  const inDraft = stepInDraft === 'held'
  // The draft that already holds the next step: the one after the last
  // addition from this page, or the draft whose report no longer asks for it.
  const held =
    added ??
    (inDraft && draft
      ? {
          state: draft,
          action:
            banner?.kind === 'applies'
              ? ('accepted' as const)
              : ('checked' as const),
        }
      : undefined)
  // The next step stays once a person added to the draft, unless the
  // addition was that step: the report shows the draft only once published.
  // While the report of the draft loads, the page shows no step yet.
  const next =
    inDraft ||
    stepInDraft === 'loading' ||
    (added !== undefined &&
      ((added.action === 'accepted' && banner?.kind === 'applies') ||
        (added.action === 'checked' && banner?.kind === 'review')))
      ? null
      : banner
  const acceptedInDraft = held?.action === 'accepted' ? held.state : undefined
  const history = useMemo(
    () => decisionHistory(report, number),
    [report, number]
  )
  const chips = LINK_CHIPS.map(chip => ({
    ...chip,
    count: page.links.filter(chip.test).length,
  })).filter(chip => chip.id === 'all' || chip.count > 0)
  const shownChip = chips.some(chip => chip.id === linkChip) ? linkChip : 'all'
  const linkRows = useMemo(() => {
    const test = LINK_CHIPS.find(chip => chip.id === shownChip)!.test
    return page.links.filter(test)
  }, [page, shownChip])
  const citedRows = useMemo(
    () =>
      page.citedBy.filter(file =>
        citedChip === 'code' ? file.inCode : !file.inCode
      ),
    [page, citedChip]
  )
  const openLinks = (chip: LinkChip) => {
    setLinkChip(chip)
    setTab('links')
  }
  const goTo = (target: number) => (
    <button
      type="button"
      className="link-button"
      onClick={() => onSelect(target)}
    >
      {label(target)}
    </button>
  )
  const toCheck = counts.review + counts.order
  const tabPill: Record<Tab, ReactNode> = {
    decision: null,
    links:
      toCheck > 0 ? (
        <TabPill tone="review">{toCheck} to check</TabPill>
      ) : counts.broken > 0 ? (
        <TabPill tone="broken">{counts.broken} to repair</TabPill>
      ) : (
        <TabPill>{page.links.length}</TabPill>
      ),
    cited: <TabPill>{count(page.citedBy.length, 'file')}</TabPill>,
    history: <TabPill>{history.length}</TabPill>,
  }
  // While the report of the draft loads, the page cannot tell whether the
  // draft already accepts the decision: it offers no acceptance yet.
  const accepting =
    draft !== null &&
    draft !== undefined &&
    actions.has('accepts') &&
    stepInDraft !== 'loading'
  const draftName = (state: DraftState) => <code>{state.name}</code>

  return (
    <article className="decision-page" aria-label={label(number)}>
      <PageHeader
        title={
          <>
            {/* The title tells apart two records of the same day: the
                header keeps the date alone. */}
            <code>{decisionLabel(decision)}</code> {decision.title}
          </>
        }
        meta={
          <>
            <DecisionStatus status={statusText(decision)} />
            <LinkStatePill counts={counts} />
            {acceptedInDraft && (
              <span className="draft-note">
                Accepted in the draft {draftName(acceptedInDraft)}
              </span>
            )}
            {decision.date && (
              <span>
                {dateLabel(decision)} {formatDate(decision.date)}
              </span>
            )}
            {decision.revisedAt && (
              <span>Last edit {formatDate(decision.revisedAt)}</span>
            )}
          </>
        }
      />

      {held !== undefined && (
        <ActionBanner
          tone="in-sync"
          title={
            <>
              {held.action === 'accepted'
                ? 'Accepted in the draft '
                : 'Added to the draft '}
              {draftName(held.state)}
            </>
          }
          actions={
            onOpenDraft && (
              <Button variant="primary" onClick={onOpenDraft}>
                Open the draft
              </Button>
            )
          }
        >
          <p>
            The draft now holds {count(held.state.commits.length, 'commit')}. A
            person reviews it, then publishes it as one pull request.
          </p>
        </ActionBanner>
      )}
      {stepInDraft === 'loading' && held === undefined && (
        <p className="content-note" role="status">
          Loading the draft…
        </p>
      )}
      {next?.kind === 'applies' ? (
        <ActionBanner
          tone="order"
          kicker={<NextStepKicker kind="applies" />}
          title="The code already applies this decision"
          fine={
            accepting
              ? 'Accepting adds one commit to the draft. The repository changes only when someone publishes the draft.'
              : undefined
          }
          actions={
            accepting && (
              <AddToDraftButton
                primary
                label="Accept the decision"
                add={() => accept({ decision: number })}
                onAdded={state => setAdded({ state, action: 'accepted' })}
              />
            )
          }
        >
          <p>
            {count(next.files, 'code file')}{' '}
            {next.files === 1 ? 'cites' : 'cite'} {label(number)}, and its
            status is still proposed. Accept the decision, or write in its
            record why it waits.
          </p>
        </ActionBanner>
      ) : next?.kind === 'broken' ? (
        <ActionBanner
          tone="broken"
          kicker={<NextStepKicker kind="broken" />}
          title={`${count(next.links, 'link')} no longer ${next.links === 1 ? 'matches' : 'match'} the code`}
          actions={
            <Button variant="primary" onClick={() => openLinks('repair')}>
              Show the broken links
            </Button>
          }
        >
          <p>{LEVELS.broken.hint}</p>
        </ActionBanner>
      ) : next?.kind === 'review' ? (
        <ActionBanner
          tone="review"
          kicker={<NextStepKicker kind="review" />}
          title={`The cited lines of ${count(next.links, 'link')} changed`}
          actions={
            <Button variant="primary" onClick={() => openLinks('review')}>
              Review the links
            </Button>
          }
        >
          <p>{LEVELS.review.hint}</p>
        </ActionBanner>
      ) : next?.kind === 'superseded' ? (
        <ActionBanner
          tone="info"
          kicker={<NextStepKicker kind="superseded" />}
          title={`${label(next.by)} replaces this decision`}
          actions={
            <Button variant="primary" onClick={() => onSelect(next.by)}>
              Open {label(next.by)}
            </Button>
          }
        />
      ) : null}

      <div
        className="tabs decision-tabs"
        role="tablist"
        aria-label="Decision page"
      >
        {TABS.map(candidate => (
          <button
            key={candidate.id}
            type="button"
            role="tab"
            className="tab"
            aria-selected={candidate.id === tab}
            onClick={() => {
              if (candidate.id === 'links') setLinkChip(firstChip)
              setTab(candidate.id)
            }}
          >
            {candidate.label}
            {tabPill[candidate.id] !== null && <> {tabPill[candidate.id]}</>}
          </button>
        ))}
      </div>

      {tab === 'decision' && (
        <div className="decision-columns">
          <div className="decision-main">
            <Card title="Decision" description={<code>{decision.file}</code>}>
              {(decision.text?.relations ?? []).length > 0 && (
                <div className="reading-relations">
                  {decision.text!.relations.map(relation => (
                    <Markdown key={relation} source={relation} />
                  ))}
                </div>
              )}
              {page.replaces.length > 0 && (
                <ReplacedRules rules={page.replaces} report={report} />
              )}
              <div className="decision-text">
                {(decision.text?.sections ?? []).length === 0 ? (
                  <p className="hint">This record has no Decision section.</p>
                ) : (
                  decision.text!.sections.map((section, index) => (
                    <div key={section.line} className="reading-section">
                      {section.heading && (
                        <h4 className="reading-section-title">
                          {section.heading}
                        </h4>
                      )}
                      <Markdown
                        source={section.markdown}
                        marks={page.marks[index]}
                      />
                    </div>
                  ))
                )}
              </div>
            </Card>
            {fileOf !== undefined && (
              <RecordFile
                source={fileOf.source}
                id={fileOf.id}
                number={number}
              />
            )}
          </div>
          <aside className="decision-aside" aria-label="About the decision">
            <Card title="Facts">
              <dl className="facts decision-facts">
                <dt>Status</dt>
                <dd className="decision-fact-status">
                  <DecisionStatus status={statusText(decision)} />
                  {acceptedInDraft && (
                    <span className="draft-note">
                      Accepted in the draft {draftName(acceptedInDraft)}
                    </span>
                  )}
                </dd>
                {decision.date && (
                  <>
                    <dt>{dateLabel(decision)}</dt>
                    <dd>{formatDate(decision.date)}</dd>
                  </>
                )}
                {decision.attribution && (
                  <>
                    <dt>{attributionLabel(decision.attribution)}</dt>
                    <dd>
                      <AttributionText
                        attribution={decision.attribution}
                        labelled
                      />
                    </dd>
                  </>
                )}
                <dt>Feature</dt>
                <dd>{page.feature?.label ?? 'None'}</dd>
                {page.main !== null && (
                  <>
                    <dt>Main decision</dt>
                    <dd>{goTo(page.main)}</dd>
                  </>
                )}
                {(decision.amends.length > 0 ||
                  decision.amendedBy.length > 0 ||
                  decision.supersededBy.length > 0) && (
                  <>
                    <dt>Relations</dt>
                    <dd>
                      <Relations
                        label="Amends"
                        numbers={decision.amends}
                        goTo={goTo}
                      />
                      <Relations
                        label="Amended by"
                        numbers={decision.amendedBy}
                        goTo={goTo}
                      />
                      <Relations
                        label="Superseded by"
                        numbers={decision.supersededBy}
                        goTo={goTo}
                      />
                    </dd>
                  </>
                )}
              </dl>
            </Card>
            <Card
              title={
                <>
                  Code links <TabPill>{page.links.length}</TabPill>
                </>
              }
              actions={
                page.links.length > 0 && (
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => openLinks(firstChip)}
                  >
                    Open
                  </button>
                )
              }
            >
              {page.links.length === 0 ? (
                <p className="hint">The record cites no path and no symbol.</p>
              ) : (
                <>
                  <LinkSummary counts={counts} total={page.links.length} />
                  <LevelLegend />
                </>
              )}
            </Card>
            {(plainOf !== undefined ||
              (decision.status === 'proposed' &&
                recommendationOf !== undefined)) && (
              <Card title="Assistance">
                {plainOf !== undefined && (
                  <PlainSection
                    source={plainOf.source}
                    id={plainOf.id}
                    decision={number}
                    label={decisionLabel(decision)}
                    credits={plainOf.credits}
                    local={plainOf.local}
                  />
                )}
                {decision.status === 'proposed' &&
                  recommendationOf !== undefined && (
                    <RecommendationSection
                      source={recommendationOf.source}
                      id={recommendationOf.id}
                      decision={number}
                      revisedAt={decision.revisedAt ?? null}
                      command={`compadr assist accept . --decision ${number} --out <findings-dir>/${recommendationOf.id}.accept-${number}.json`}
                    />
                  )}
              </Card>
            )}
            {assistMissing && (
              <PortalHint>
                Reading a record in plain language needs an assist service: one
                that you name with COMPADR_ASSIST_URL, or the credits of a
                hosted portal.
              </PortalHint>
            )}
          </aside>
        </div>
      )}

      {tab === 'links' && (
        <Card flush>
          <DataTable
            label="Code links"
            rows={linkRows}
            columns={LINK_COLUMNS}
            rowId={link => link.reference.id}
            rowLabel={link => referenceTarget(link.reference)}
            initialSort={{ id: 'state' }}
            before={
              <FilterChips
                label="Show the code links"
                chips={chips}
                value={shownChip}
                onChange={setLinkChip}
              />
            }
            search="Search a path or a symbol"
            canSelect={checkable}
            selectionActions={(ids, clear) =>
              draft && actions.has('checks') ? (
                <AddToDraftButton
                  label="Mark as checked"
                  add={() => check({ references: ids })}
                  onAdded={state => {
                    clear()
                    setAdded({ state, action: 'checked' })
                  }}
                />
              ) : markChecked ? (
                <LocalCommand
                  kind="mark-checked"
                  command={markCheckedCommand(report.repository.ref, ids)}
                >
                  <p className="hint">
                    Once the code is checked, record it in the repository. The
                    command opens a pull request that dates the check.
                  </p>
                </LocalCommand>
              ) : null
            }
            empty={
              page.links.length === 0
                ? 'The record cites no path and no symbol.'
                : 'No link matches.'
            }
            foot="To review comes first: the cited lines changed. Review order follows: only the rest of the file changed."
          />
        </Card>
      )}

      {tab === 'cited' && (
        <Card flush>
          <DataTable
            label="Files that cite the decision"
            rows={citedRows}
            columns={CITED_COLUMNS}
            rowId={file => file.file}
            initialSort={{ id: 'file' }}
            before={
              <FilterChips
                label="Show the files"
                chips={[
                  { id: 'code' as const, label: 'Code', count: codeFiles },
                  {
                    id: 'documentation' as const,
                    label: 'Documentation',
                    count: page.citedBy.length - codeFiles,
                  },
                ]}
                value={citedChip}
                onChange={setCitedChip}
              />
            }
            search="Search a file"
            empty={
              page.citedBy.length === 0
                ? 'No file cites this decision.'
                : 'No file matches.'
            }
          />
        </Card>
      )}

      {tab === 'history' && (
        <Card flush>
          <DataTable
            label="History of the record"
            rows={history}
            columns={HISTORY_COLUMNS}
            rowId={historyId}
            initialSort={{ id: 'date', desc: true }}
            empty="The report gives no history for this record. A report of an older version of Compadr has none."
          />
        </Card>
      )}
    </article>
  )
}

/** The decisions of one relation, as links to their pages. */
function Relations({
  label,
  numbers,
  goTo,
}: {
  label: string
  numbers: number[]
  goTo: (number: number) => ReactNode
}) {
  if (numbers.length === 0) return null
  return (
    <span className="decision-relation">
      {label}{' '}
      {numbers.map((n, i) => (
        <span key={n}>
          {i > 0 && ', '}
          {goTo(n)}
        </span>
      ))}
    </span>
  )
}

/** What each state of a code link means, in the legend of the links. */
const LEGEND: Record<keyof LinkCounts, string> = {
  broken: 'Broken: the cited path or line no longer exists',
  review: 'To review: the cited lines changed',
  order: 'Review order: the file changed elsewhere',
  'in-sync': 'In sync',
}

/** The code links of a decision by state, with what each state means. */
function LinkSummary({
  counts,
  total,
}: {
  counts: ReturnType<typeof linkCounts>
  total: number
}) {
  const parts = [...DRIFT_LEVELS, 'in-sync' as const].filter(
    part => counts[part] > 0
  )
  return (
    <>
      <div className="link-bar" aria-hidden="true">
        {parts.map(part => (
          <span
            key={part}
            className={`link-bar-${part}`}
            style={{ flexGrow: counts[part] }}
          />
        ))}
      </div>
      <ul className="link-legend" aria-label={`${count(total, 'code link')}`}>
        {parts.map(part => (
          <li key={part}>
            <span>
              <span
                className={`link-dot link-bar-${part}`}
                aria-hidden="true"
              />
              {LEGEND[part]}
            </span>
            <strong>{counts[part]}</strong>
          </li>
        ))}
      </ul>
    </>
  )
}

/**
 * Whether the draft already holds the next step of the decision: the report
 * of the tip of the draft no longer asks to accept it or to check its links.
 * The report of the repository shows the draft only once it is published,
 * so a page loaded again reads the report of the draft. Each commit of the
 * draft gives it a new report, which is `loading` until the server answers.
 */
function useStepInDraft(
  reports: Pick<ReportSource, 'get'> | undefined,
  draft: DraftState | null | undefined,
  number: number,
  banner: DecisionBanner
): 'held' | 'open' | 'loading' {
  const id = draft?.reportId ?? null
  // The report of the draft, or null when it cannot be read.
  const [read, setRead] = useState<{ id: string; report: DriftReport | null }>()
  useEffect(() => {
    if (reports === undefined || id === null) return
    let active = true
    reports.get(id).then(
      report => {
        if (active) setRead({ id, report })
      },
      // Without the report of the draft, the page offers the step as before.
      () => {
        if (active) setRead({ id, report: null })
      }
    )
    return () => {
      active = false
    }
  }, [reports, id])
  if (banner?.kind !== 'applies' && banner?.kind !== 'review') return 'open'
  if (reports === undefined || id === null) return 'open'
  if (read?.id !== id) return 'loading'
  if (read.report === null) return 'open'
  const page = decisionPage(read.report, number)
  return page !== undefined && decisionBanner(page)?.kind !== banner.kind
    ? 'held'
    : 'open'
}
