import { useMemo } from 'react'
import type { Decision, DriftReport, Feature } from '@compadr/format'
import { LevelBadge } from '../drift/DriftView.tsx'
import { decisionLabelIn, LEVELS, type DecisionName } from '../drift/signals.ts'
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
import { Card, LocalCommand } from '../ui/index.ts'
import { featurePlaceOf, openedFeature } from './feature-page.ts'
import { FeaturePage, type FeaturePageProps } from './FeaturePage.tsx'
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
      />
    </>
  )
}

function StateDots({ states }: { states: DecisionState[] }) {
  return (
    <p className="state-dots" aria-hidden="true">
      {states.map((state, index) => (
        <span key={index} className={`state-dot state-dot-${state}`} />
      ))}
    </p>
  )
}

function stateSummary(states: DecisionState[]): string {
  const counts = new Map<DecisionState, number>()
  for (const state of states) counts.set(state, (counts.get(state) ?? 0) + 1)
  return (['broken', 'review', 'order', 'in-sync'] as const)
    .filter(state => counts.has(state))
    .map(state => `${counts.get(state)} ${STATE_LABELS[state].toLowerCase()}`)
    .join(' · ')
}

function FeatureMapView({
  report,
  onOpen,
}: {
  report: DriftReport
  onOpen: (feature: Feature) => void
}) {
  const map = useMemo(() => featureMap(report), [report])
  const label = useMemo(() => decisionLabelIn(report.decisions), [report])
  return (
    <div className="features">
      <p className="content-note">
        {report.repository.ref} at commit{' '}
        {shortCommit(report.repository.commit)} ·{' '}
        {count(map.cards.length, 'feature')} ·{' '}
        {count(map.unassigned.length, 'decision')} in no feature
      </p>
      {map.proposed && (
        <div className="notice">
          <p>
            The repository declares no feature. Compadr proposes this grouping
            from the relations between the records and the code files they cite.
          </p>
          <LocalCommand
            kind="pull-request"
            command={`compadr features <path-to-${report.repository.name}> --ref ${report.repository.ref} --out features-plan.yml\ncompadr features <path-to-${report.repository.name}> --ref ${report.repository.ref} --plan features-plan.yml --open-pr`}
          >
            <p>Write it as a plan, edit it, then open a pull request:</p>
          </LocalCommand>
        </div>
      )}
      {map.cards.length === 0 ? (
        <p className="empty">
          No feature is declared, and no two decisions are linked by a relation
          or by the code files they cite.
        </p>
      ) : (
        <ul className="feature-cards">
          {map.cards.map(card => (
            <FeatureCardItem
              key={card.feature.id}
              card={card}
              label={label}
              onOpen={() => onOpen(card.feature)}
            />
          ))}
        </ul>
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

function FeatureCardItem({
  card,
  label,
  onOpen,
}: {
  card: FeatureCard
  label: (decision: number | DecisionName) => string
  onOpen: () => void
}) {
  return (
    <li className="feature-card">
      <button type="button" className="feature-card-title" onClick={onOpen}>
        {card.feature.label}
      </button>
      <p className="feature-card-meta">
        {card.main ? label(card.main) : 'No main decision'} ·{' '}
        {count(card.details.length, 'detail')}
      </p>
      <StateDots states={card.states} />
      <p className="hint">{stateSummary(card.states)}</p>
      {card.replaced > 0 && (
        <p className="hint">{count(card.replaced, 'replaced rule')}</p>
      )}
    </li>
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
