// The files of code that the paths of a feature cover, and those of them that
// a decision of the feature cites. The paths only count files: they give no
// drift signal.
import type { DriftReport, Feature } from '@compadr/format'
import { isSourceFile } from './features-from-code.ts'

/** The most uncited files that the report lists for one feature. */
export const MAX_UNCITED_FILES = 20

export type FeaturePathFiles = NonNullable<Feature['pathFiles']>

/**
 * Whether a file matches a path of the glossary. `*` matches inside a folder
 * name, `**` matches any number of folders, and a path without a wildcard
 * matches the file itself or the files of the folder.
 */
export function pathMatcher(pattern: string): (file: string) => boolean {
  const path = pattern.trim().replace(/^\.\//, '').replace(/\/+$/, '')
  if (!/[*?]/.test(path)) {
    return file => file === path || file.startsWith(`${path}/`)
  }
  let source = ''
  for (let i = 0; i < path.length; i++) {
    const char = path[i]!
    if (char === '*' && path[i + 1] === '*') {
      const slashAfter = path[i + 2] === '/'
      // `**/` matches no folder or several; a final `**` matches the rest.
      source += slashAfter ? '(?:[^/]+/)*' : '.*'
      i += slashAfter ? 2 : 1
    } else if (char === '*') {
      source += '[^/]*'
    } else if (char === '?') {
      source += '[^/]'
    } else {
      source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    }
  }
  const regex = new RegExp(`^${source}$`)
  return file => regex.test(file)
}

/**
 * The files of code under the paths of each feature that has paths, and
 * how many of them are linked to a decision of the feature: its record
 * cites the file or a folder that holds it, or the file cites the decision
 * in its code. A declared feature also lists its first uncited files. A
 * feature without paths stays as it is.
 */
export function withPathFiles(
  features: readonly Feature[],
  report: Pick<DriftReport, 'references' | 'citations'>,
  trackedFiles: Iterable<string>
): Feature[] {
  if (!features.some(feature => (feature.paths ?? []).length > 0)) {
    return [...features]
  }
  const sources = [...trackedFiles].filter(isSourceFile).sort()
  const cited = new Map<number, string[]>()
  for (const reference of report.references) {
    if (reference.kind !== 'path') continue
    const paths = cited.get(reference.decision) ?? []
    paths.push(...reference.resolvedPaths)
    cited.set(reference.decision, paths)
  }
  // A file of code that cites a decision links it too, as in citedFiles.
  for (const citation of report.citations) {
    if (!citation.inCode) continue
    const paths = cited.get(citation.decision) ?? []
    paths.push(citation.file)
    cited.set(citation.decision, paths)
  }
  return features.map(feature =>
    (feature.paths ?? []).length === 0
      ? feature
      : { ...feature, pathFiles: pathFiles(feature, sources, cited) }
  )
}

function pathFiles(
  feature: Feature,
  sources: readonly string[],
  cited: ReadonlyMap<number, string[]>
): FeaturePathFiles {
  const covered = new Set<string>()
  const paths = feature.paths!.map(path => {
    const matches = pathMatcher(path)
    let files = 0
    for (const file of sources) {
      if (!matches(file)) continue
      files++
      covered.add(file)
    }
    return { path, files }
  })
  const citedPaths = feature.decisions.flatMap(n => cited.get(n) ?? [])
  const isCited = (file: string) =>
    citedPaths.some(path => file === path || file.startsWith(`${path}/`))
  const uncited = [...covered].filter(file => !isCited(file))
  return {
    paths,
    cited: covered.size - uncited.length,
    uncited: uncited.length,
    // A proposal has no decision yet: its uncited files are all its files,
    // which the paths already name.
    ...(feature.source === 'proposed'
      ? {}
      : { uncitedFiles: uncited.sort().slice(0, MAX_UNCITED_FILES) }),
  }
}
