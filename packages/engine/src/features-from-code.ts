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
  // Tooling, which a team rarely calls a feature.
  'testutil',
  'testutils',
  'testdata',
  'bench',
  'benchmarks',
  'tools',
  'devtools',
  'scripts',
])

/** Folders that name no feature: `packages/billing` is the feature `billing`. */
const GENERIC_FOLDERS = new Set(['src', 'lib', 'app', 'packages'])

/** The folder of the root of the repository. */
export const ROOT = '.'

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

/** The manifests of a package, in the order that gives its name. */
export const MANIFESTS = [
  'package.json',
  'go.mod',
  'pyproject.toml',
  'Cargo.toml',
]

/**
 * The folders of the repository that hold a package manifest, outside the
 * skipped folders. The root is `.`.
 */
export function packageFolders(files: Iterable<string>): string[] {
  const dirs = new Set<string>()
  for (const file of files) {
    const slash = file.lastIndexOf('/')
    if (!MANIFESTS.includes(file.slice(slash + 1))) continue
    const dir = slash === -1 ? ROOT : file.slice(0, slash)
    if (dir.split('/').some(part => SKIPPED_FOLDERS.has(part))) continue
    dirs.add(dir)
  }
  return [...dirs].sort()
}

/**
 * The name of a package in its manifest: `name` of a `package.json`, or the
 * module of a `go.mod`. Other manifests give no name.
 */
export function packageName(
  manifest: string,
  file = 'package.json'
): string | null {
  if (file.endsWith('go.mod')) {
    return /^module\s+(\S+)/m.exec(manifest)?.[1] ?? null
  }
  try {
    const name = (JSON.parse(manifest) as { name?: unknown }).name
    return typeof name === 'string' && name.trim() !== '' ? name.trim() : null
  } catch {
    return null
  }
}

function lastPart(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

function inside(dir: string, file: string): boolean {
  return dir === ROOT ? !file.includes('/') : file.startsWith(`${dir}/`)
}

/**
 * The identifier of a folder: its path without the generic folders
 * (`packages/billing` → `billing`, `sstable/block` → `sstable-block`). Two
 * folders never share a path, so the identifiers rarely repeat.
 */
function folderId(path: string): string {
  const named = path.split('/').filter(part => !GENERIC_FOLDERS.has(part))
  return featureId((named.length > 0 ? named : [path]).join('-'))
}

interface Group {
  basis: NonNullable<Feature['basis']>
  /** The paths of the code of the feature. */
  paths: string[]
  id: string
  label: string
}

/**
 * Features proposed from the code: one per package of the repository that
 * holds source files, then one per zone of the other source files that
 * holds at least MIN_ZONE_FILES of them. A package inside another one owns
 * its files. The package of the root owns the files at the root only, and
 * needs MIN_ZONE_FILES of them, as a zone does.
 * The features come by number of files, the largest first. Each one names
 * its basis, so that a person can judge the grouping without reading the
 * code, and lists no decision.
 */
export function proposeFeaturesFromCode(
  files: Iterable<string>,
  packages: readonly CodePackage[]
): Feature[] {
  const sources = [...files].filter(isSourceFile)
  // The deepest package first, so that a nested package owns its files.
  const byDepth = [...packages].sort((a, b) => depth(b.dir) - depth(a.dir))
  const owned = new Map<string, number>()
  const outside: string[] = []
  for (const file of sources) {
    const owner = byDepth.find(p => inside(p.dir, file))
    if (owner === undefined) outside.push(file)
    else owned.set(owner.dir, (owned.get(owner.dir) ?? 0) + 1)
  }
  const groups: Group[] = []
  for (const pkg of packages) {
    const count = owned.get(pkg.dir) ?? 0
    const root = pkg.dir === ROOT
    // The root of a workspace often holds a few configuration files only.
    if (count === 0 || (root && count < MIN_ZONE_FILES)) continue
    groups.push({
      basis: {
        kind: 'package',
        path: pkg.dir,
        ...(pkg.name === null ? {} : { name: pkg.name }),
        files: count,
      },
      // The package of the root holds the files at the root only.
      paths: [root ? '*' : `${pkg.dir}/**`],
      id: root ? featureId(lastPart(pkg.name ?? 'root')) : folderId(pkg.dir),
      label: pkg.name ?? (root ? 'Root of the repository' : pkg.dir),
    })
  }
  const zones = new Map<string, number>()
  for (const file of outside) {
    const root = zoneRoot(file)
    if (root === ROOT) continue
    zones.set(root, (zones.get(root) ?? 0) + 1)
  }
  const zonePaths = [...zones.keys()]
  for (const [path, count] of zones) {
    if (count < MIN_ZONE_FILES) continue
    // A zone with zones below it holds the files of its own folder only.
    const parent = zonePaths.some(other => other.startsWith(`${path}/`))
    groups.push({
      basis: { kind: 'zone', path, files: count },
      paths: [parent ? `${path}/*` : `${path}/**`],
      id: folderId(path),
      label: path,
    })
  }
  groups.sort(
    (a, b) =>
      b.basis.files - a.basis.files || a.basis.path.localeCompare(b.basis.path)
  )

  const used = new Set<string>()
  return groups.map(({ basis, paths, id: wanted, label }) => {
    let id = wanted
    for (let n = 2; used.has(id); n++) id = `${wanted}-${n}`
    used.add(id)
    return {
      id,
      label,
      main: null,
      paths,
      source: 'proposed' as const,
      decisions: [],
      basis,
    }
  })
}

function depth(dir: string): number {
  return dir === ROOT ? 0 : dir.split('/').length
}
