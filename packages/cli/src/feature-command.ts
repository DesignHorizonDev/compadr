// The correction of a feature in the glossary: a person declares a feature
// that Compadr proposes, or corrects the label, the description, the paths
// or the main decision of a declared one. Only the entry of the feature in
// features.yml changes; no record changes.
import {
  FEATURE_GLOSSARY,
  FeatureGlossaryError,
  writeFeatureGlossary,
  type DriftReport,
  type FeatureEntry,
} from '@compadr/format'
import type { Correction } from './publish.ts'

export class FeatureCommandError extends Error {}

/** What a person writes into the entry of a feature. */
export interface FeatureCorrection {
  feature: string
  label: string
  /** The description; an empty one removes it. */
  description: string
  /** The paths of the code, one per item; none removes them. */
  paths: string[]
  /** The main decision, one of the decisions of the feature, or null. */
  main: number | null
}

export async function buildFeatureCorrection(
  repository: string,
  report: DriftReport,
  request: FeatureCorrection,
  readFile: (path: string) => Promise<string | null>
): Promise<Correction> {
  const feature = report.features?.find(f => f.id === request.feature)
  if (feature === undefined) {
    throw new FeatureCommandError(
      `the report has no feature ${request.feature}`
    )
  }
  const label = request.label.trim()
  if (label === '') throw new FeatureCommandError('the label is empty')
  // The label goes into the subject of the commit: one line.
  if (/[\r\n]/.test(label)) {
    throw new FeatureCommandError('the label holds a line break')
  }
  if (request.main !== null && !feature.decisions.includes(request.main)) {
    throw new FeatureCommandError(
      `ADR ${request.main} is not a decision of the feature ${feature.id}`
    )
  }
  // A record named by its date is written by its name: its number is only
  // its rank in the folder.
  const main = report.decisions.find(d => d.number === request.main)
  const entry: FeatureEntry = {
    id: feature.id,
    label,
    main: main?.name === undefined ? request.main : null,
    ...(main?.name === undefined ? {} : { mainName: main.name }),
    description: request.description.trim(),
    // A path given twice is written once.
    paths: [...new Set(request.paths.map(path => path.trim()).filter(Boolean))],
  }
  const glossaryPath = `${report.repository.adrDir}/${FEATURE_GLOSSARY}`
  const glossary = await readFile(glossaryPath)
  let written: string
  try {
    written = writeFeatureGlossary(glossary, [entry])
  } catch (error) {
    if (!(error instanceof FeatureGlossaryError)) throw error
    throw new FeatureCommandError(error.message)
  }
  // A second identical request adds no commit.
  if (written === glossary) {
    throw new FeatureCommandError(
      `the entry ${feature.id} of ${glossaryPath} already reads so`
    )
  }
  const declares = feature.source === 'proposed'
  const commit = report.repository.commit
  return {
    repository,
    commit,
    branch: `compadr/feature-${feature.id}-${commit.slice(0, 8)}`,
    title: `docs(adr): ${declares ? 'declare' : 'correct'} the feature ${label}`,
    body: declares
      ? `Declares the feature ${label} in ${glossaryPath}, as Compadr proposed it. No record changes.`
      : `Corrects the entry ${feature.id} of ${glossaryPath}. No record changes.`,
    files: new Map([[glossaryPath, written]]),
  }
}
