// Features proposed from the code of a repository that holds no record yet.
// Without decisions, the relations and the cited files say nothing: the
// packages of a workspace and the zones of the code give a first grouping
// instead. The proposal asks no service and changes nothing.
import type { Feature } from '@compadr/format'
import { featureId } from './features.ts'
import { zoneRoot } from './zones.ts'

/** The extensions of the files that a proposed feature counts. */
const SOURCE_EXTENSIONS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte', 'py', 'go', 'rs',
  'java', 'kt', 'swift', 'rb', 'php', 'cs', 'scala', 'ex', 'exs', 'dart',
]) // prettier-ignore

/** Folders whose files are never the code of a feature. */
const SKIPPED_FOLDERS = new Set([
  'node_modules',
  'vendor',
  'dist',
  'build',
  'coverage',
  'test',
  'tests',
  '__tests__',
  'e2e',
  'fixtures',
  'examples',
  'docs',
])

/** A zone of fewer source files than this is not proposed. */
export const MIN_ZONE_FILES = 5

/** A package of the repository: its folder and the name of its manifest. */
export interface CodePackage {
  dir: string
  name: string | null
}

/** Whether a tracked file is source code that a feature can hold. */
export function isSourceFile(file: string): boolean {
  const parts = file.split('/')
  if (parts.slice(0, -1).some(part => SKIPPED_FOLDERS.has(part))) return false
  const name = parts[parts.length - 1]!
  if (/\.(test|spec|stories)\.[a-z]+$/i.test(name)) return false
  const dot = name.lastIndexOf('.')
  return dot > 0 && SOURCE_EXTENSIONS.has(name.slice(dot + 1).toLowerCase())
}

/**
 * The folders of the repository that hold a package manifest
 * (`package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`), outside the
 * root and the skipped folders.
 */
export function packageFolders(files: Iterable<string>): string[] {
  const manifests =
    /(?:^|\/)(package\.json|pyproject\.toml|Cargo\.toml|go\.mod)$/
  const dirs = new Set<string>()
  for (const file of files) {
    if (!manifests.test(file)) continue
    const slash = file.lastIndexOf('/')
    if (slash === -1) continue
    const dir = file.slice(0, slash)
    if (dir.split('/').some(part => SKIPPED_FOLDERS.has(part))) continue
    dirs.add(dir)
  }
  return [...dirs].sort()
}

/** The name of a package in its `package.json`, if any. */
export function packageName(manifest: string): string | null {
  try {
    const name = (JSON.parse(manifest) as { name?: unknown }).name
    return typeof name === 'string' && name.trim() !== '' ? name.trim() : null
  } catch {
    return null
  }
}

/** `billing-api` → `Billing api`. */
function labelOf(id: string): string {
  const text = id.split('-').join(' ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function lastPart(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

function inside(dir: string, file: string): boolean {
  return file.startsWith(`${dir}/`)
}

interface Group {
  basis: NonNullable<Feature['basis']>
  /** Word the identifier comes from. */
  word: string
}

/**
 * Features proposed from the code: one per package of the repository that
 * holds source files, then one per zone of the other source files that
 * holds at least MIN_ZONE_FILES of them. A package inside another one owns
 * its files. Each feature names its basis, so that a person can judge the
 * grouping without reading the code, and lists no decision.
 */
export function proposeFeaturesFromCode(
  files: Iterable<string>,
  packages: readonly CodePackage[]
): Feature[] {
  const sources = [...files].filter(isSourceFile)
  // The deepest package first, so that a nested package owns its files.
  const byDepth = [...packages].sort(
    (a, b) => b.dir.split('/').length - a.dir.split('/').length
  )
  const owned = new Map<string, number>()
  const outside: string[] = []
  for (const file of sources) {
    const owner = byDepth.find(p => inside(p.dir, file))
    if (owner === undefined) outside.push(file)
    else owned.set(owner.dir, (owned.get(owner.dir) ?? 0) + 1)
  }
  const groups: Group[] = []
  for (const pkg of [...packages].sort((a, b) => a.dir.localeCompare(b.dir))) {
    const count = owned.get(pkg.dir) ?? 0
    if (count === 0) continue
    groups.push({
      basis: {
        kind: 'package',
        path: pkg.dir,
        ...(pkg.name === null ? {} : { name: pkg.name }),
        files: count,
      },
      word: lastPart(pkg.name ?? pkg.dir),
    })
  }
  const zones = new Map<string, number>()
  for (const file of outside) {
    const root = zoneRoot(file)
    if (root === '.') continue
    zones.set(root, (zones.get(root) ?? 0) + 1)
  }
  for (const [path, count] of [...zones].sort(([a], [b]) =>
    a.localeCompare(b)
  )) {
    if (count < MIN_ZONE_FILES) continue
    groups.push({
      basis: { kind: 'zone', path, files: count },
      word: lastPart(path),
    })
  }

  const used = new Set<string>()
  return groups.map(({ basis, word }) => {
    let id = featureId(word)
    for (let n = 2; used.has(id); n++) id = `${featureId(word)}-${n}`
    used.add(id)
    return {
      id,
      label: labelOf(featureId(word)),
      main: null,
      paths: [`${basis.path}/**`],
      source: 'proposed' as const,
      decisions: [],
      basis,
    }
  })
}
