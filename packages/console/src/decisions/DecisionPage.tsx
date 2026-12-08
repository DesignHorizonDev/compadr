// The page of one decision. The header gives its status and dates, the
// banner its next action, and four tabs its text, its code links, the files
// that cite it and its history.
import { useEffect, useMemo, useState } from 'react'
import type { Attribution, DriftReport, ReplacedRule } from '@compadr/format'
import type { PlainSource } from '../assist.ts'
import type { DraftState } from '../drafts.ts'
import { AddToDraftButton, useDraft } from '../drafts/draft-context.tsx'
import { LevelBadge } from '../drift/DriftView.tsx'
import {
  decisionLabel,
  DRIFT_LEVELS,
  formatDate,
  LEVELS,
  referenceTarget,
} from '../drift/signals.ts'
import { ruleWhereabouts } from '../features/features.ts'
import { StateBadge } from '../features/FeaturesView.tsx'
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
  LocalCommand,
  PageHeader,
  useLocalCommand,
  type DataColumn,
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

/** What a code link asks of the person, as the filter of the table names it. */
function linkNeed(link: CodeLink): string {
  if (link.level === 'broken') return 'To repair'
  if (link.level === 'review' || link.level === 'order') return 'To check'
  return 'Nothing'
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
    id: 'state',
    header: 'State',
    value: linkRank,
    cell: link =>
      link.level ? (
        <LevelBadge level={link.level} />
      ) : (
        <span className="badge badge-in-sync">
          <span aria-hidden="true">✓</span> In sync
        </span>
      ),
    hideable: false,
    width: 130,
  },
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
    width: 320,
  },
  {
    id: 'detail',
    header: 'Detail',
    value: link => link.title,
    width: 180,
  },
  {
    id: 'citedAt',
    header: 'Cited on',
    value: link => link.reference.citedAt ?? '',
    cell: link => (
      <span className="muted">
        {link.reference.citedAt ? formatDate(link.reference.citedAt) : '–'}
        {link.reference.checkedAt && (
          <span className="signal-target block">
            checked {formatDate(link.reference.checkedAt)}
            {link.reference.checkedBy && (
              <>
                {' by '}
                <AttributionText attribution={link.reference.checkedBy} />
              </>
            )}
          </span>
        )}
      </span>
    ),
    width: 150,
  },
  {
    id: 'need',
    header: 'Next',
    value: linkNeed,
    filter: true,
    width: 110,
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
    cell: file => (
      <span className="muted">
        {file.lines.length === 1 ? 'line' : 'lines'} {file.lines.join(', ')}
      </span>
    ),
  },
  {
    id: 'kind',
    header: 'Kind',
    value: file => (file.inCode ? 'Code' : 'Documentation'),
    filter: true,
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
          <span className="muted">
            <code>{shortCommit(entry.commit!)}</code>
            {entry.by && ` · ${entry.by.names.join(', ')}`}
          </span>
        </>
      ) : (
        <>
          <span className="badge badge-in-sync">
            <span aria-hidden="true">✓</span> Checked
          </span>{' '}
          <code>{entry.text}</code>
          {entry.by && (
            <span className="muted">
              {' '}
              by <AttributionText attribution={entry.by} />
            </span>
          )}
        </>
      ),
  },
]

const historyId = (entry: HistoryEntry) => entry.id

export function DecisionPageView({
  report,
  number,
  onBack,
  onSelect,
  onOpenDraft,
  recommendationOf,
  plainOf,
  fileOf,
  draftReports,
}: {
  report: DriftReport
  number: number
  onBack: () => void
  onSelect: (number: number) => void
  /** Shows the Draft view, once a person added to the draft. */
  onOpenDraft?: () => void
  recommendationOf?: { source: ReportSource; id: string }
  plainOf?: { source: PlainSource; id: string }
  /** Where the whole file of the decision comes from, when the server serves it. */
  fileOf?: { source: ReportSource; id: string }
  /** Where the report of the tip of the draft comes from. */
  draftReports?: Pick<ReportSource, 'get'>
}) {
  const page = useMemo(() => decisionPage(report, number), [report, number])!
  const [tab, setTab] = useState<Tab>('decision')
  // The filter that the Code links tab opens on. A new value builds a new
  // table, so that a button of the banner can open the tab on its links.
  const [linkFilter, setLinkFilter] = useState<string | null>()
  // Each opening from the banner builds the table again, even on the same
  // filter, so that the filter shows again after a person changed it.
  const [linkOpenings, setLinkOpenings] = useState(0)
  const { draft, check, accept, actions } = useDraft()
  // The draft after the last addition from this page.
  const [added, setAdded] = useState<{
    state: DraftState
    action: 'accepted' | 'checked'
  }>()
  const markChecked = useLocalCommand('mark-checked')
  const { decision } = page
  const banner = decisionBanner(page)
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
  const next =
    inDraft ||
    (added !== undefined &&
      ((added.action === 'accepted' && banner?.kind === 'applies') ||
        (added.action === 'checked' && banner?.kind === 'review')))
      ? null
      : banner
  const counts = linkCounts(page)
  const history = useMemo(
    () => decisionHistory(report, number),
    [report, number]
  )
  const openLinks = (filter: string | null) => {
    setLinkFilter(filter)
    setLinkOpenings(openings => openings + 1)
    setTab('links')
  }
  const goTo = (target: number) => (
    <button
      type="button"
      className="link-button"
      onClick={() => onSelect(target)}
    >
      {decisionLabel(target)}
    </button>
  )
  const opensOn =
    linkFilter !== undefined
      ? linkFilter
      : page.links.some(checkable)
        ? 'To check'
        : null
  const cited = page.citedBy.reduce((sum, file) => sum + file.lines.length, 0)
  const tabCount: Record<Tab, number | undefined> = {
    decision: undefined,
    links: page.links.length,
    cited,
    history: history.length,
  }
  // While the report of the draft loads, the page cannot tell whether the
  // draft already accepts the decision: it offers no acceptance yet.
  const accepting =
    draft !== null &&
    draft !== undefined &&
    actions.has('accepts') &&
    stepInDraft !== 'loading'

  return (
    <article className="decision-page" aria-label={decisionLabel(number)}>
      <PageHeader
        title={
          <>
            <code>{decisionLabel(number)}</code> {decision.title}
          </>
        }
        meta={
          <>
            <DecisionStatus status={decision.rawStatus || 'No status'} />{' '}
            <StateBadge state={page.state} />
            {decision.date && ` · ${dateLabel(decision)} ${decision.date}`}
            {decision.revisedAt &&
              ` · last edit ${formatDate(decision.revisedAt)}`}
          </>
        }
        actions={
          <Button size="small" onClick={onBack}>
            ← Decisions
          </Button>
        }
      />

      {held !== undefined && (
        <ActionBanner
          tone="in-sync"
          title={
            held.action === 'accepted'
              ? `Accepted in the draft ${held.state.name}`
              : `Added to the draft ${held.state.name}`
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
      {next?.kind === 'applies' ? (
        <ActionBanner
          tone="order"
          title="The code already applies this decision"
          actions={
            accepting && (
              <AddToDraftButton
                label="Accept the decision"
                add={() => accept({ decision: number })}
                onAdded={state => setAdded({ state, action: 'accepted' })}
              />
            )
          }
        >
          <p>
            This decision is proposed, and {count(next.files, 'file')} of the
            code {next.files === 1 ? 'cites' : 'cite'} it.{' '}
            {accepting
              ? 'If the code applies the decision, accept it: its status becomes accepted, with the date of the day.'
              : 'If the code applies the decision, accept it in its record, or say there why it waits.'}
          </p>
        </ActionBanner>
      ) : next?.kind === 'broken' ? (
        <ActionBanner
          tone="broken"
          title={`${count(next.links, 'link')} no longer ${next.links === 1 ? 'matches' : 'match'} the code`}
          actions={
            <Button variant="primary" onClick={() => openLinks('To repair')}>
              Show the broken links
            </Button>
          }
        >
          <p>{LEVELS.broken.hint}</p>
        </ActionBanner>
      ) : next?.kind === 'review' ? (
        <ActionBanner
          tone="review"
          title={`The cited lines of ${count(next.links, 'link')} changed`}
          actions={
            <Button variant="primary" onClick={() => openLinks('To check')}>
              Review the links
            </Button>
          }
        >
          <p>{LEVELS.review.hint}</p>
        </ActionBanner>
      ) : next?.kind === 'superseded' ? (
        <ActionBanner
          tone="info"
          title={`${decisionLabel(next.by)} replaces this decision`}
          actions={
            <Button variant="primary" onClick={() => onSelect(next.by)}>
              Open {decisionLabel(next.by)}
            </Button>
          }
        />
      ) : null}

      <div className="tabs" role="tablist" aria-label="Decision page">
        {TABS.map(candidate => (
          <button
            key={candidate.id}
            type="button"
            role="tab"
            className="tab"
            aria-selected={candidate.id === tab}
            onClick={() => {
              if (candidate.id === 'links') setLinkFilter(undefined)
              setTab(candidate.id)
            }}
          >
            {candidate.label}
            {tabCount[candidate.id] !== undefined && (
              <>
                {' '}
                <span className="tab-count">{tabCount[candidate.id]}</span>
              </>
            )}
          </button>
        ))}
      </div>

      {tab === 'decision' && (
        <div className="decision-columns">
          <div className="decision-main">
            <Card title="Decision">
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
                <dd>{decision.rawStatus || 'No status'}</dd>
                {decision.date && (
                  <>
                    <dt>{dateLabel(decision)}</dt>
                    <dd>{decision.date}</dd>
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
                {decision.supersededBy.length > 0 && (
                  <>
                    <dt>Superseded by</dt>
                    <dd>
                      {decision.supersededBy.map((n, i) => (
                        <span key={n}>
                          {i > 0 && ', '}
                          {goTo(n)}
                        </span>
                      ))}
                    </dd>
                  </>
                )}
                <dt>Record</dt>
                <dd>
                  <code>{decision.file}</code>
                </dd>
              </dl>
            </Card>
            <Card title="Code links">
              {page.links.length === 0 ? (
                <p className="hint">The record cites no path and no symbol.</p>
              ) : (
                <LinkSummary counts={counts} total={page.links.length} />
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
          </aside>
        </div>
      )}

      {tab === 'links' && (
        <Card title="Code links" flush>
          <DataTable
            key={`${String(opensOn)}:${linkOpenings}`}
            label="Code links"
            rows={page.links}
            columns={LINK_COLUMNS}
            rowId={link => link.reference.id}
            rowLabel={link => referenceTarget(link.reference)}
            initialSort={{ id: 'state' }}
            {...(opensOn === null ? {} : { initialFilters: { need: opensOn } })}
            search="Search the links"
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
          />
        </Card>
      )}

      {tab === 'cited' && (
        <Card title="Cited by" flush>
          <DataTable
            label="Files that cite the decision"
            rows={page.citedBy}
            columns={CITED_COLUMNS}
            rowId={file => file.file}
            initialSort={{ id: 'kind' }}
            empty="No file cites this decision."
          />
        </Card>
      )}

      {tab === 'history' && (
        <Card title="History" flush>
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
            <strong>{counts[part]}</strong>{' '}
            {part === 'in-sync' ? 'in sync' : LEVELS[part].label.toLowerCase()}
            <span className="muted">
              {' '}
              ·{' '}
              {part === 'in-sync'
                ? 'The cited code matches the decision.'
                : LEVELS[part].hint}
            </span>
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
