// What the page of a feature shows, read from the report. These functions
// hold no state.
import type { DriftReport, Feature } from '@compadr/format'
import { FEATURE_GLOSSARY } from '@compadr/format'
import {
  decisionRows,
  referenceSignals,
  type DecisionRow,
} from '../decisions/decisions.ts'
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
