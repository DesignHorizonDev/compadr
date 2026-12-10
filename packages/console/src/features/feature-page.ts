// What the page of a feature shows, read from the report. These functions
// hold no state.
import type { DriftReport, Feature } from '@compadr/format'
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
