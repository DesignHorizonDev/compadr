// What the page of a feature shows, read from the report. These functions
// hold no state.
import type { ReviewLists } from '../reviews.ts'
import type { AuditPulls } from './AuditCard.tsx'
import type { DriftReport, Feature, SignalType } from '@compadr/format'
import { FEATURE_GLOSSARY } from '@compadr/format'
import {
  decisionRows,
  referenceSignals,
  type DecisionRow,
} from '../decisions/decisions.ts'
import { decisionLabelIn, referenceTarget } from '../drift/signals.ts'
import { count } from '../format.ts'
import type { FeaturePlace } from '../place.ts'

/** The place of a feature: a proposal has an address of its own. */
export function featurePlaceOf(feature: Feature): FeaturePlace {
  return { id: feature.id, proposed: feature.source === 'proposed' }
}

/** The feature that an address names, if the report has it. */
export function openedFeature(
  report: DriftReport,
  place: FeaturePlace | undefined
): Feature | undefined {
  if (place === undefined) return undefined
  return report.features?.find(
    feature =>
      feature.id === place.id &&
      (feature.source === 'proposed') === place.proposed
  )
}

export interface FeatureDecisionRow extends DecisionRow {
  role: 'Main' | 'Detail'
}

/** The decisions of a feature: the main one first, then the details. */
export function featureDecisionRows(
  report: DriftReport,
  feature: Feature
): FeatureDecisionRow[] {
  const members = new Set(feature.decisions)
  const rows = decisionRows(report)
    .filter(row => members.has(row.decision.number))
    .map(row => ({
      ...row,
      role:
        row.decision.number === feature.main
          ? ('Main' as const)
          : ('Detail' as const),
    }))
  return [
    ...rows.filter(row => row.role === 'Main'),
    ...rows.filter(row => row.role === 'Detail'),
  ]
}

export interface FeatureLinks {
  total: number
  broken: number
  review: number
}

/** The code links of the decisions of a feature, by their worst signal. */
export function featureLinks(
  report: DriftReport,
  feature: Feature
): FeatureLinks {
  const members = new Set(feature.decisions)
  const worst = referenceSignals(report)
  const links: FeatureLinks = { total: 0, broken: 0, review: 0 }
  for (const reference of report.references) {
    if (!members.has(reference.decision)) continue
    links.total++
    const level = worst.get(reference.id)?.level
    if (level === 'broken') links.broken++
    if (level === 'review') links.review++
  }
  return links
}

/** What a link of each kind of signal has become, after its target. */
const BECAME: Partial<Record<SignalType, string>> = {
  'path-missing': 'which no longer exists',
  'cited-line-out-of-range': 'whose cited lines are beyond the end of the file',
  'cited-line-changed': 'whose cited lines changed since the citation',
  'cited-file-changed': 'which changed since the citation',
  'anchor-symbol-missing': 'whose anchored symbol no longer exists',
  'anchor-symbol-ambiguous': 'where several symbols bear the anchored name',
  'anchor-content-changed': 'whose anchored symbol changed',
  'anchor-lines-changed': 'whose tracked lines are no longer in the symbol',
}

/**
 * The detail of the banner of a feature: its first link at that level, in
 * decision order, then how many others there are. Null without such a link.
 */
export function featureLinkDetail(
  report: DriftReport,
  feature: Feature,
  level: 'broken' | 'review'
): string | null {
  const members = new Set(feature.decisions)
  const worst = referenceSignals(report)
  const found = report.references
    .filter(r => members.has(r.decision) && worst.get(r.id)?.level === level)
    .sort((a, b) => a.decision - b.decision)
  const first = found[0]
  if (first === undefined) return null
  const label = decisionLabelIn(report.decisions)
  const became = BECAME[worst.get(first.id)!.type]
  const sentence = `${label(first.decision)} cites ${referenceTarget(first)}${became === undefined ? '' : `, ${became}`}.`
  const others = found.length - 1
  if (others === 0) return sentence
  return `${sentence} ${count(others, 'other link')} of the feature ${level === 'broken' ? (others === 1 ? 'is broken' : 'are broken') : others === 1 ? 'is to review' : 'are to review'}.`
}

/** Where the feature comes from, as the header of its page says it. */
export function featureOrigin(
  report: DriftReport,
  feature: Feature
): { kind: string; where: string } {
  const basis = feature.basis
  if (basis !== undefined) {
    return {
      kind: basis.kind === 'package' ? 'Package' : 'Zone',
      // The package of the root has no folder of its own to name.
      where: basis.path === '.' ? (basis.name ?? 'root') : basis.path,
    }
  }
  if (feature.source === 'proposed') {
    return { kind: 'Relations', where: 'the relations between the records' }
  }
  return {
    kind: 'Glossary',
    where: `${report.repository.adrDir}/${FEATURE_GLOSSARY}`,
  }
}

/**
 * The open pull requests that change the code of a feature, from the list
 * of reviews: the branches of the report whose pull request is open and
 * that change a file under the paths of the feature. Undefined when the
 * server does not say which features a branch changes (an older server),
 * and "unread" when it could not read the pull requests.
 */
export function featurePulls(
  list: Pick<ReviewLists, 'reviews' | 'changes'>,
  baseReportId: string,
  feature: string
): AuditPulls | undefined {
  const branches = [...list.reviews, ...list.changes].filter(
    branch => branch.baseReportId === baseReportId
  )
  if (branches.some(branch => branch.pullRequestUnreadable === true)) {
    return { state: 'unread' }
  }
  const open = branches.filter(branch => branch.pullRequest !== null)
  if (open.some(branch => branch.features === undefined)) return undefined
  return {
    state: 'ready',
    pulls: open
      .filter(branch => branch.features!.includes(feature))
      .map(branch => ({
        ...branch.pullRequest!,
        branch: branch.branch,
        lastCommitAt: branch.lastCommitAt,
      }))
      .sort((a, b) => b.number - a.number),
  }
}
