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
  // Helpers of the tests and benchmarks. A folder of tools or scripts can
  // be the product, and stays.
  'testutil',
  'testutils',
  'testdata',
  'bench',
  'benchmarks',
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

/** Folders whose files of code are tests. */
const TEST_FOLDERS = new Set(['test', 'tests', '__tests__', 'e2e'])

/**
 * Names that mark a file of code as a test: `.test.` or `.spec.` before the
 * extension (`invoice.test.ts`), `_test` before the extension in any
 * language (`invoice_test.go`, `parser_test.ts`), `_spec.rb`, and
 * `test_*.py` (`test_invoice.py`, and a helper such as `test_utils.py`).
 */
const TEST_NAME =
  /\.(?:test|spec)\.[a-z]+$|_test\.[a-z]+$|_spec\.rb$|^test_[^/]*\.py$/i

/** Whether the name of a file has the extension of a file of code. */
function hasSourceExtension(name: string): boolean {
  const dot = name.lastIndexOf('.')
  return dot > 0 && SOURCE_EXTENSIONS.has(name.slice(dot + 1).toLowerCase())
}

/**
 * Whether a tracked file is a test: a file of code that its name or one of
 * its folders marks as a test. A file of code in a folder of tests is a
 * test, even a helper such as `tests/conftest.py`. The data and the
 * fixtures of the tests are not tests.
 */
export function isTestFile(file: string): boolean {
  const parts = file.split('/')
  const name = parts[parts.length - 1]!
  if (!hasSourceExtension(name)) return false
  if (TEST_NAME.test(name)) return true
  const folders = parts.slice(0, -1)
  return (
    folders.some(part => TEST_FOLDERS.has(part)) &&
    !folders.some(part => SKIPPED_FOLDERS.has(part) && !TEST_FOLDERS.has(part))
  )
}

/** Whether a tracked file is source code that a feature can hold. */
export function isSourceFile(file: string): boolean {
  const parts = file.split('/')
  if (parts.slice(0, -1).some(part => SKIPPED_FOLDERS.has(part))) return false
  const name = parts[parts.length - 1]!
  if (TEST_NAME.test(name) || /\.stories\.[a-z]+$/i.test(name)) return false
  return hasSourceExtension(name)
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
  const owners = new Map<string, Set<string>>()
  const outside: string[] = []
  for (const file of sources) {
    const owner = byDepth.find(p => inside(p.dir, file))
    if (owner === undefined) outside.push(file)
    else owners.set(owner.dir, (owners.get(owner.dir) ?? new Set()).add(file))
  }
  const ownedBy = (dir: string) => owners.get(dir) ?? new Set<string>()
  const groups: Group[] = []
  for (const pkg of packages) {
    const count = ownedBy(pkg.dir).size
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
      paths: coverOf(pkg.dir, ownedBy(pkg.dir), sources),
      id: root
        ? featureId(
            pkg.name === null ? 'root' : lastPart(displayName(pkg.name))
          )
        : folderId(pkg.dir),
      label:
        pkg.name === null
          ? root
            ? 'Root of the repository'
            : pkg.dir
          : displayName(pkg.name),
    })
  }
  const zoneFiles = new Map<string, Set<string>>()
  for (const file of outside) {
    const root = zoneRoot(file)
    if (root === ROOT) continue
    zoneFiles.set(root, (zoneFiles.get(root) ?? new Set()).add(file))
  }
  // A zone too small to be proposed joins the nearest zone above it, so
  // that its files keep a proposal when its parent folder has one.
  const deepestFirst = [...zoneFiles.keys()].sort((a, b) => depth(b) - depth(a))
  for (const path of deepestFirst) {
    const members = zoneFiles.get(path)!
    if (members.size >= MIN_ZONE_FILES) continue
    const parent = ancestorIn(path, zoneFiles)
    if (parent === null) continue
    for (const file of members) zoneFiles.get(parent)!.add(file)
    zoneFiles.delete(path)
  }
  for (const [path, members] of zoneFiles) {
    const count = members.size
    if (count < MIN_ZONE_FILES) continue
    groups.push({
      basis: { kind: 'zone', path, files: count },
      paths: coverOf(path, zoneFiles.get(path)!, sources),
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

/**
 * The paths that cover the files of a feature and no other source file, so
 * that a file belongs to one proposal only: `<dir>/**` when the feature owns
 * every source file of its folder, else `<dir>/*` for the files of the
 * folder itself, and the same for each subfolder that holds some of its
 * files.
 */
function coverOf(
  dir: string,
  owned: ReadonlySet<string>,
  sources: readonly string[]
): string[] {
  const under = sources.filter(file => dir === ROOT || inFolder(dir, file))
  if (dir !== ROOT && under.every(file => owned.has(file))) return [`${dir}/**`]
  const prefix = dir === ROOT ? '' : `${dir}/`
  const paths: string[] = []
  const children = new Set<string>()
  let direct = false
  for (const file of under) {
    if (!owned.has(file)) continue
    const rest = file.slice(prefix.length)
    const slash = rest.indexOf('/')
    if (slash === -1) direct = true
    else children.add(`${prefix}${rest.slice(0, slash)}`)
  }
  if (direct) paths.push(`${prefix}*`)
  for (const child of [...children].sort()) {
    paths.push(...coverOf(child, owned, under))
  }
  return paths
}

function inFolder(dir: string, file: string): boolean {
  return file.startsWith(`${dir}/`)
}

/** The nearest folder above `path` that is a key of `zones`, if any. */
function ancestorIn(
  path: string,
  zones: ReadonlyMap<string, unknown>
): string | null {
  for (let i = path.lastIndexOf('/'); i > 0; i = path.lastIndexOf('/', i - 1)) {
    if (zones.has(path.slice(0, i))) return path.slice(0, i)
  }
  return null
}

/**
 * The label of a named package: the name of a `package.json`, or the last
 * part of a Go module (`github.com/acme/pebble` → `pebble`), without its
 * major version (`github.com/acme/pebble/v2` → `pebble`).
 */
function displayName(name: string): string {
  if (name.startsWith('@') || !name.includes('/')) return name
  const parts = name.split('/')
  const last = parts[parts.length - 1]!
  return /^v\d+$/.test(last) && parts.length > 1
    ? parts[parts.length - 2]!
    : last
}

function depth(dir: string): number {
  return dir === ROOT ? 0 : dir.split('/').length
}
