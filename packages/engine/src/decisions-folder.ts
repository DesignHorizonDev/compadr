// Where the decision records of a repository are, and which settings file
// applies. The folder comes from the command or the server, then from
// `decisions.dir` of the `compadr.yml` at the root, then from the first usual
// folder that holds a record, and last from `docs/adr`.
import {
  COMPADR_CONFIG,
  FEATURE_GLOSSARY,
  IGNORED_FILES_LISTED,
  normalizeRepositoryPath,
  isRecordFileName,
  parseAdrFileName,
  parseCompadrConfig,
  parseDatedFileName,
  type CompadrConfig,
  type DecisionsFolder,
  type DecisionsDirSource,
} from '@compadr/format'
import { INDEX_FILE, MAP_FILE } from './generated.ts'

export const DEFAULT_DECISIONS_DIR = 'docs/adr'

/** The folders where teams usually keep their records, in the order tried. */
export const USUAL_DECISIONS_DIRS = [
  'docs/adr',
  'docs/adrs',
  'docs/decisions',
  'docs/architecture/decisions',
  'doc/adr',
  'doc/decisions',
  'architecture/decisions',
  'adr',
  'adrs',
  'decisions',
] as const

/** The files of the folder that Compadr reads or writes besides the records. */
const KNOWN_FILES = [
  'README.md',
  COMPADR_CONFIG,
  FEATURE_GLOSSARY,
  INDEX_FILE,
  MAP_FILE,
]

/** The files that the folder resolution reads. */
interface FolderSource {
  readonly files: ReadonlySet<string>
  read(path: string): Promise<string>
}

export interface ResolvedDecisionsFolder {
  dir: string
  source: DecisionsDirSource
  /** Path of the `compadr.yml` that applies, or null without one. */
  configFile: string | null
  /** The settings of that file, or their defaults. */
  config: CompadrConfig
  /** What a person may want to know about the folder and the settings. */
  notes: string[]
}

/**
 * Whether a path names a record: numbered (`NNNN-title.md`) or named by its
 * date (`YYYYMMDD-title.md`).
 */
export function isRecordPath(path: string): boolean {
  return isRecordFileName(path.slice(path.lastIndexOf('/') + 1))
}

/** The numbers that the records named by their date receive. */
export interface DatedRecordNumbers {
  /** The number of each dated record, by path. */
  byFile: Map<string, number>
  /** The number of each dated record, by name (the file name without `.md`). */
  byName: Map<string, number>
}

const MAX_DECISION_NUMBER = 9999

/**
 * Numbers the records named by their date: each one receives its rank in the
 * order of the dates, then of the names, after the highest number of the
 * numbered records. A record added later with an older date moves the ranks
 * of the records after it. When two files carry the same name, the first one
 * in path order is numbered.
 */
export function numberDatedRecords(
  files: readonly string[]
): DatedRecordNumbers {
  const byFile = new Map<string, number>()
  const byName = new Map<string, number>()
  let highest = 0
  const dated: { file: string; date: string; slug: string; name: string }[] = []
  for (const file of files) {
    const fileName = file.slice(file.lastIndexOf('/') + 1)
    const numbered = parseAdrFileName(fileName)
    if (numbered !== null) {
      highest = Math.max(highest, numbered.number)
      continue
    }
    const name = parseDatedFileName(fileName)
    if (name !== null) dated.push({ file, ...name })
  }
  dated.sort(
    (a, b) =>
      compare(a.date, b.date) ||
      compare(a.slug, b.slug) ||
      compare(a.file, b.file)
  )
  let next = highest + 1
  for (const record of dated) {
    if (byName.has(record.name) || next > MAX_DECISION_NUMBER) continue
    byFile.set(record.file, next)
    byName.set(record.name, next)
    next++
  }
  return { byFile, byName }
}

/**
 * The label of each decision of a report, by its number. A record named by
 * its date is labelled by that date (`2020-09-24`), since its number is a
 * rank that nobody writes. When two records share their date, the label adds
 * the rest of the name (`2020-10-16 use-log4brains`). A numbered record
 * takes the label of `numbered`, such as `ADR 0012`, and so does a number
 * that no decision carries.
 */
export function decisionLabels(
  decisions: readonly { number: number; name?: string }[],
  numbered: (number: number) => string
): (number: number) => string {
  const dated = new Map<number, { date: string; slug: string }>()
  const days = new Map<string, number>()
  for (const decision of decisions) {
    if (decision.name === undefined) continue
    const name = parseDatedFileName(`${decision.name}.md`)
    if (name === null) continue
    dated.set(decision.number, name)
    days.set(name.date, (days.get(name.date) ?? 0) + 1)
  }
  return number => {
    const name = dated.get(number)
    if (name === undefined) return numbered(number)
    return days.get(name.date)! > 1 ? `${name.date} ${name.slug}` : name.date
  }
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function holdsRecord(files: ReadonlySet<string>, dir: string): boolean {
  for (const file of files) {
    if (file.startsWith(`${dir}/`) && isRecordPath(file)) return true
  }
  return false
}

/**
 * Finds the folder of the records and its settings. `option` is the folder
 * that the command or the server names; it wins over the settings file.
 */
export async function resolveDecisionsFolder(
  repo: FolderSource,
  option?: string
): Promise<ResolvedDecisionsFolder> {
  const atRoot = repo.files.has(COMPADR_CONFIG)
  const rootConfig = atRoot
    ? parseCompadrConfig(await repo.read(COMPADR_CONFIG))
    : null

  let dir: string
  let source: DecisionsDirSource
  const named = option === undefined ? '' : normalizeRepositoryPath(option)
  if (named !== '') {
    dir = named
    source = 'option'
  } else if (rootConfig?.decisionsDir) {
    dir = rootConfig.decisionsDir
    source = 'config'
  } else {
    const found = USUAL_DECISIONS_DIRS.find(d => holdsRecord(repo.files, d))
    dir = found ?? DEFAULT_DECISIONS_DIR
    source = found === undefined ? 'default' : 'detected'
  }

  const inFolder = `${dir}/${COMPADR_CONFIG}`
  const notes: string[] = []
  if (rootConfig !== null) {
    if (repo.files.has(inFolder)) {
      notes.push(
        `${COMPADR_CONFIG} exists at the root and in ${dir}: the file at the root applies, and ${inFolder} is not read`
      )
    }
    if (
      source === 'option' &&
      rootConfig.decisionsDir !== null &&
      rootConfig.decisionsDir !== dir
    ) {
      notes.push(
        `${COMPADR_CONFIG}: decisions.dir names ${rootConfig.decisionsDir}, but the records are read in ${dir}, as the command asks`
      )
    }
    return {
      dir,
      source,
      configFile: COMPADR_CONFIG,
      config: rootConfig,
      notes,
    }
  }
  if (repo.files.has(inFolder)) {
    const config = parseCompadrConfig(await repo.read(inFolder))
    if (config.decisionsDir !== null) {
      notes.push(
        `${inFolder}: decisions.dir is read only in the ${COMPADR_CONFIG} at the root of the repository`
      )
      config.decisionsDir = null
    }
    return { dir, source, configFile: inFolder, config, notes }
  }
  return {
    dir,
    source,
    configFile: null,
    config: parseCompadrConfig(''),
    notes,
  }
}

/**
 * The files of the folder that are neither records nor files that Compadr
 * reads or writes there. The engine does not read them.
 */
export function ignoredFiles(
  files: ReadonlySet<string>,
  dir: string
): DecisionsFolder['ignored'] {
  const known = new Set(KNOWN_FILES.map(name => `${dir}/${name}`))
  const ignored = [...files]
    .filter(
      file =>
        file.startsWith(`${dir}/`) && !isRecordPath(file) && !known.has(file)
    )
    .sort()
  return {
    count: ignored.length,
    files: ignored.slice(0, IGNORED_FILES_LISTED),
  }
}
