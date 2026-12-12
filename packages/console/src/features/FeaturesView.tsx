import { useMemo, useState } from 'react'
import type { Decision, DriftReport, Feature } from '@compadr/format'
import { FEATURE_GLOSSARY } from '@compadr/format'
import { AddToDraftButton, useDraft } from '../drafts/draft-context.tsx'
import type { DraftState } from '../drafts.ts'
import { LevelBadge } from '../drift/DriftView.tsx'
import { decisionLabelIn, LEVELS } from '../drift/signals.ts'
import { count, shortCommit } from '../format.ts'
import type { ReportSource } from '../reports.ts'
import { ConsolidatedRules } from './ConsolidatedRules.tsx'
import {
  featureMap,
  featureReading,
  ruleWhereabouts,
  type DecisionState,
  type FeatureCard,
} from './features.ts'
import { Markdown } from './markdown.tsx'
import type { FeaturePlace } from '../place.ts'
import {
  Button,
  Card,
  DataTable,
  FilterChips,
  LocalCommand,
  type DataColumn,
} from '../ui/index.ts'
import { featurePlaceOf, openedFeature } from './feature-page.ts'
import {
  FeaturePage,
  useDeclaredInDraft,
  type FeaturePageProps,
} from './FeaturePage.tsx'
import './features.css'

const STATE_LABELS: Record<DecisionState, string> = {
  'in-sync': 'In sync',
  broken: LEVELS.broken.label,
  review: LEVELS.review.label,
  order: LEVELS.order.label,
}

/**
 * The feature map, and the page of the feature that the address names: a
 * declared feature at /features/<id>, a proposal at /features/proposed/<id>.
 */
export function FeaturesView({
  report,
  open,
  onOpen,
  consolidationOf,
  onOpenDecision,
  onOpenDrift,
  onFirstRecord,
  draftReports,
  onOpenDraft,
  pullRequests,
  onOpenReviews,
}: {
  report: DriftReport
  open: FeaturePlace | undefined
  onOpen: (feature: FeaturePlace | undefined) => void
  /** Where a feature page reads the consolidation of its rules, when it can. */
  consolidationOf?: { source: ReportSource; id: string }
  onOpenDecision: (number: number) => void
  onOpenDrift: FeaturePageProps['onOpenDrift']
  onFirstRecord: () => void
  draftReports?: FeaturePageProps['draftReports']
  onOpenDraft?: () => void
  pullRequests?: FeaturePageProps['pullRequests']
  onOpenReviews?: () => void
}) {
  const feature = openedFeature(report, open)
  if (feature !== undefined) {
    return (
      <FeaturePage
        key={`${feature.source}:${feature.id}`}
        report={report}
        feature={feature}
        consolidationOf={consolidationOf}
        onOpenDecision={onOpenDecision}
        onOpenDrift={onOpenDrift}
        onFirstRecord={onFirstRecord}
        draftReports={draftReports}
        onOpenDraft={onOpenDraft}
        pullRequests={pullRequests}
        onOpenReviews={onOpenReviews}
      />
    )
  }
  return (
    <>
      {open !== undefined && (
        <p className="content-note" role="alert">
          This report has no {open.proposed ? 'proposed ' : ''}feature{' '}
          <code>{open.id}</code>.
        </p>
      )}
      <FeatureMapView
        report={report}
        onOpen={feature => onOpen(featurePlaceOf(feature))}
        draftReports={draftReports}
      />
    </>
  )
}

/** A row of the feature map. */
interface FeatureRow {
  card: FeatureCard
  proposed: boolean
  /** A proposal that the draft already declares. */
  inDraft: boolean
  /** A proposal from the code, which the draft can declare as it stands. */
  declarable: boolean
  worst: DecisionState | null
  paths: string
}

const STATE_ORDER = ['broken', 'review', 'order', 'in-sync'] as const

function stateSummary(states: DecisionState[]): string {
  const counts = new Map<DecisionState, number>()
  for (const state of states) counts.set(state, (counts.get(state) ?? 0) + 1)
  return STATE_ORDER.filter(state => counts.has(state))
    .map(state => `${counts.get(state)} ${STATE_LABELS[state].toLowerCase()}`)
    .join(' · ')
}

function pathsText(feature: Feature): string {
  const files = feature.pathFiles
  if ((feature.paths ?? []).length === 0 || files === undefined) {
    return 'No paths'
  }
  const total = files.cited + files.uncited
  return feature.source === 'proposed'
    ? count(total, 'file')
    : `${files.cited} of ${count(total, 'file')} cited`
}

function featureRows(
  cards: FeatureCard[],
  inDraft: (id: string) => boolean
): FeatureRow[] {
  const rows = cards.map(card => {
    const proposed = card.feature.source === 'proposed'
    const drafted = proposed && inDraft(card.feature.id)
    return {
      card,
      proposed,
      inDraft: drafted,
      declarable: proposed && !drafted && card.feature.basis !== undefined,
      worst: STATE_ORDER.find(state => card.states.includes(state)) ?? null,
      paths: pathsText(card.feature),
    }
  })
  // The declared features come first; the proposals keep their order.
  return [...rows.filter(r => !r.proposed), ...rows.filter(r => r.proposed)]
}

const rowKey = (feature: Feature) => `${feature.source}:${feature.id}`

/** The proposals that the map shows before "N more proposals". */
const SHOWN_PROPOSALS = 10

type MapChip = 'all' | 'declared' | 'proposed'

function FeatureMapView({
  report,
  onOpen,
  draftReports,
}: {
  report: DriftReport
  onOpen: (feature: Feature) => void
  draftReports?: FeaturePageProps['draftReports']
}) {
  const map = useMemo(() => featureMap(report), [report])
  const label = useMemo(() => decisionLabelIn(report.decisions), [report])
  // The proposals that the draft declares, as its report says, and those
  // that this page declared since.
  const inDraft = useDeclaredInDraft(draftReports)
  const [declaredHere, setDeclaredHere] = useState<ReadonlySet<string>>(
    new Set()
  )
  const rows = useMemo(
    () =>
      featureRows(
        map.cards,
        id => inDraft?.has(id) === true || declaredHere.has(id)
      ),
    [map, inDraft, declaredHere]
  )
  const { actions, feature: declare } = useDraft()
  const canDeclare = actions.has('features')
  const [chip, setChip] = useState<MapChip>('all')
  const [query, setQuery] = useState('')
  const [more, setMore] = useState(false)
  const [declared, setDeclared] = useState<{ n: number; state: DraftState }>()
  const proposals = rows.filter(row => row.proposed)
  const declaredCount = rows.length - proposals.length
  const fromCode = proposals.some(row => row.card.feature.basis !== undefined)
  // A search reads every proposal; otherwise the first ones only show.
  const folded = query === '' && !more
  const shown = useMemo(() => {
    let left = folded ? SHOWN_PROPOSALS : Infinity
    return rows.filter(row =>
      chip === 'all' || row.proposed === (chip === 'proposed')
        ? !row.proposed || left-- > 0
        : false
    )
  }, [rows, chip, folded])
  const hidden =
    chip === 'declared' || !folded
      ? 0
      : Math.max(0, proposals.length - SHOWN_PROPOSALS)
  const columns = useMemo(
    (): DataColumn<FeatureRow>[] => [
      {
        id: 'feature',
        header: 'Feature',
        value: row => row.card.feature.label,
        cell: row => (
          <>
            <button
              type="button"
              className="feature-map-title"
              onClick={() => onOpen(row.card.feature)}
            >
              {row.card.feature.label}
            </button>
            <div className="hint">
              {row.proposed && row.card.feature.basis === undefined ? (
                row.card.feature.decisions.map(n => label(n)).join(', ')
              ) : (
                <code>{row.card.feature.id}</code>
              )}
            </div>
          </>
        ),
      },
      {
        id: 'source',
        header: 'Source',
        value: row => (row.proposed ? 'Proposed' : 'Declared'),
        cell: row =>
          row.inDraft ? (
            <span className="ui-tag">In the draft</span>
          ) : row.proposed ? (
            <span className="ui-tag">Proposed</span>
          ) : (
            <span className="badge badge-in-sync">Declared</span>
          ),
      },
      {
        id: 'decisions',
        header: 'Decisions',
        align: 'end',
        value: row => row.card.feature.decisions.length,
      },
      {
        id: 'drift',
        header: 'Drift',
        value: row => stateSummary(row.card.states),
        cell: row =>
          row.worst === null ? (
            <span className="hint">–</span>
          ) : (
            <>
              <StateBadge state={row.worst} />
              <div className="hint">{stateSummary(row.card.states)}</div>
            </>
          ),
      },
      { id: 'paths', header: 'Paths', value: row => row.paths },
    ],
    [label, onOpen]
  )

  /**
   * One commit per feature, in the order of the map. After a refusal, the
   * features already declared leave the selection, and the error says how
   * many were declared and which one the draft refused.
   */
  async function declareAll(ids: string[]): Promise<DraftState> {
    const chosen = new Set(ids)
    const features = proposals
      .map(row => row.card.feature)
      .filter(feature => chosen.has(rowKey(feature)))
    let state: DraftState | undefined
    let done = 0
    for (const feature of features) {
      try {
        state = await declare({
          feature: feature.id,
          label: feature.label,
          description: feature.description ?? '',
          paths: feature.paths ?? [],
          main: null,
        })
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        throw new Error(
          `${done} of ${count(features.length, 'feature')} declared; ${feature.label}: ${reason}`
        )
      }
      done++
      setDeclaredHere(previous => new Set([...previous, feature.id]))
    }
    return state!
  }

  return (
    <div className="features">
      <p className="content-note">
        {report.repository.ref} at commit{' '}
        {shortCommit(report.repository.commit)} · {declaredCount} declared ·{' '}
        {proposals.length} proposed · {count(map.unassigned.length, 'decision')}{' '}
        in no feature
      </p>
      {proposals.length > 0 &&
        (fromCode ? (
          <div className="notice">
            <p>
              The repository declares no feature. Compadr proposes these
              features from the packages and the zones of the code.{' '}
              {canDeclare ? (
                'Select the ones that fit and declare them in the draft, one commit per feature. Nothing changes in the repository before a person publishes the draft.'
              ) : (
                <>
                  A person declares a feature in{' '}
                  <code>
                    {report.repository.adrDir}/{FEATURE_GLOSSARY}
                  </code>
                  .
                </>
              )}
            </p>
          </div>
        ) : (
          <div className="notice">
            <p>
              The repository declares no feature. Compadr proposes this grouping
              from the relations between the records and the code files they
              cite.
            </p>
            <LocalCommand
              kind="pull-request"
              command={`compadr features <path-to-${report.repository.name}> --ref ${report.repository.ref} --out features-plan.yml\ncompadr features <path-to-${report.repository.name}> --ref ${report.repository.ref} --plan features-plan.yml --open-pr`}
            >
              <p>Write it as a plan, edit it, then open a pull request:</p>
            </LocalCommand>
          </div>
        ))}
      {rows.length === 0 ? (
        <p className="empty">
          No feature is declared, and no two decisions are linked by a relation
          or by the code files they cite.
        </p>
      ) : (
        <Card flush>
          <DataTable
            label="Features"
            rows={shown}
            columns={columns}
            rowId={row => rowKey(row.card.feature)}
            rowLabel={row => row.card.feature.label}
            stack
            search="Search a feature"
            query={query}
            onQuery={setQuery}
            before={
              <>
                {proposals.length > 0 && declaredCount > 0 && (
                  <FilterChips
                    label="Source"
                    value={chip}
                    onChange={setChip}
                    chips={[
                      { id: 'all', label: 'All', count: rows.length },
                      {
                        id: 'declared',
                        label: 'Declared',
                        count: declaredCount,
                      },
                      {
                        id: 'proposed',
                        label: 'Proposed',
                        count: proposals.length,
                      },
                    ]}
                  />
                )}
                {declared !== undefined && (
                  <p className="hint" role="status">
                    Declared {count(declared.n, 'feature')} in the draft{' '}
                    {declared.state.name}, which now holds{' '}
                    {count(declared.state.commits.length, 'commit')}.
                  </p>
                )}
              </>
            }
            canSelect={row => canDeclare && row.declarable}
            selectionActions={
              canDeclare && proposals.some(row => row.declarable)
                ? (ids, clear) => (
                    <AddToDraftButton
                      primary
                      label={`Declare ${ids.length} in the draft`}
                      add={() => declareAll(ids)}
                      onAdded={state => {
                        setDeclared({ n: ids.length, state })
                        clear()
                      }}
                    />
                  )
                : undefined
            }
            empty="No feature matches."
            foot={
              hidden > 0 ? (
                <Button onClick={() => setMore(true)}>
                  {hidden === 1
                    ? '1 more proposal'
                    : `${hidden} more proposals`}
                </Button>
              ) : undefined
            }
          />
        </Card>
      )}
      {map.unassigned.length > 0 && (
        <p className="content-note unassigned">
          In no feature: {map.unassigned.map(d => label(d)).join(', ')}
        </p>
      )}
      {(report.featureProblems ?? []).length > 0 && (
        <div className="notice" role="note">
          <p>These declarations are left out:</p>
          <ul>
            {report.featureProblems!.map(problem => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

export function StateBadge({ state }: { state: DecisionState }) {
  return state === 'in-sync' ? (
    <span className="badge badge-in-sync">
      <span aria-hidden="true">✓</span> In sync
    </span>
  ) : (
    <LevelBadge level={state} />
  )
}

/** The rules in force of a feature: its decisions, read in order. */
export function RulesInForce({
  report,
  feature,
  consolidationOf,
}: {
  report: DriftReport
  feature: Feature
  consolidationOf?: { source: ReportSource; id: string }
}) {
  const entries = useMemo(
    () => featureReading(report, feature),
    [report, feature]
  )
  const decisions = useMemo(
    () => new Map<number, Decision>(report.decisions.map(d => [d.number, d])),
    [report]
  )
  const label = useMemo(() => decisionLabelIn(report.decisions), [report])
  return (
    <Card
      title="Rules in force"
      description="The main decision comes first, then its details in number order. Struck-through text is a rule that a later decision replaces."
    >
      {entries.length === 0 ? (
        <p className="hint">No decision belongs to this feature yet.</p>
      ) : (
        <>
          <ConsolidatedRules
            feature={feature}
            consolidationOf={consolidationOf}
            label={label}
          />
          <div className="rules">
            {entries.map(entry => (
              <section
                key={entry.decision.number}
                className="reading-entry"
                aria-label={label(entry.decision)}
              >
                <header className="reading-head">
                  <p className="detail-kicker">
                    {entry.role === 'main' ? 'Main decision' : 'Detail'}
                  </p>
                  <h4 className="reading-title">
                    <code>{label(entry.decision)}</code> {entry.decision.title}
                  </h4>
                  <p className="reading-meta">
                    <StateBadge state={entry.state} />{' '}
                    {entry.decision.rawStatus}
                    {entry.decision.date && ` · ${entry.decision.date}`}
                  </p>
                </header>
                {(entry.decision.text?.relations ?? []).length > 0 && (
                  <div className="reading-relations">
                    {entry.decision.text!.relations.map(relation => (
                      <Markdown key={relation} source={relation} />
                    ))}
                  </div>
                )}
                {entry.changedElsewhere.length > 0 && (
                  <p className="hint">
                    Also changed by decisions of other features:{' '}
                    {entry.changedElsewhere.map(n => label(n)).join(', ')}.
                  </p>
                )}
                {entry.replaces.length > 0 && (
                  <ul className="replaced-rules" aria-label="Replaced rules">
                    {entry.replaces.map(rule => (
                      <li key={`${rule.target}:${rule.quote}`}>
                        <q>{rule.quote}</q>{' '}
                        <span className="muted">
                          {ruleWhereabouts(rule, decisions)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {entry.sections.length === 0 ? (
                  <p className="hint">This record has no Decision section.</p>
                ) : (
                  entry.sections.map(section => (
                    <div key={section.line} className="reading-section">
                      {section.heading && (
                        <h5 className="reading-section-title">
                          {section.heading}
                        </h5>
                      )}
                      <Markdown
                        source={section.markdown}
                        marks={section.marks}
                      />
                    </div>
                  ))
                )}
              </section>
            ))}
          </div>
        </>
      )}
    </Card>
  )
}
