// Features group the decision records: each record declares its feature in
// `compadr.feature`, and a detail decision names the main decision of its
// feature in `compadr.parent`. The glossary of the repository, `features.yml`
// in the ADR folder, gives each feature its label and its main decision. An
// entry can also describe the feature, name the paths of its code, and list
// its decisions without a change to their records.
import { isMap, isNode, type Document } from 'yaml'
import { z } from 'zod'
import { parseYaml, parseYamlDocument } from './yaml.ts'
import {
  ConflictSchema,
  ConsolidatedRuleSchema,
  ReplacedPointSchema,
} from './assist.ts'
import { editFrontmatter, ensureMap } from './frontmatter-edit.ts'

/** Name of the glossary file, in the ADR folder. */
export const FEATURE_GLOSSARY = 'features.yml'

/** A feature identifier: lowercase ASCII words joined by hyphens. */
export const FEATURE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Fingerprint of the text of a record: `sha256:` and 16 hexadecimal digits. */
export const RECORD_HASH = /^sha256:[0-9a-f]{16}$/

const decisionNumber = z.int().min(0).max(9999)

/**
 * The rules in force of a feature, consolidated along the amendments of its
 * main decision by the assist service, then validated by a person. `chain`
 * gives the fingerprint of each record as it was read: a record that changes
 * since makes the rules stale.
 */
export const ValidatedRulesSchema = z.object({
  decision: decisionNumber.describe('Main decision whose chain was read'),
  validated: z.iso.date().describe('Day of the validation'),
  model: z.string(),
  promptVersion: z.string(),
  chain: z
    .array(
      z.object({
        decision: decisionNumber,
        hash: z.string().regex(RECORD_HASH),
      })
    )
    .min(1),
  rules: z.array(ConsolidatedRuleSchema).min(1),
  replaced: z.array(ReplacedPointSchema),
  conflicts: z.array(ConflictSchema),
})

export type ValidatedRules = z.infer<typeof ValidatedRulesSchema>

/**
 * A decision that a glossary entry lists: its number, or the name of its
 * record (the file name without `.md`), which a record named by its date
 * needs, since its number is only its rank in the folder.
 */
export type FeatureMember = { number: number } | { name: string }

export interface FeatureEntry {
  id: string
  label: string
  /** Main decision of the feature, when the entry gives its number. */
  main: number | null
  /**
   * Name of the record of the main decision, when the entry gives it by its
   * file name, as a record named by its date needs.
   */
  mainName?: string
  /** What the feature does, in the words of the team. */
  description?: string
  /** Paths of the code of the feature, files or folders, as written. */
  paths?: string[]
  /** Decisions of the feature, besides those whose record names it. */
  decisions?: FeatureMember[]
  /** Rules in force that a person validated, when the glossary holds them. */
  rules?: ValidatedRules
}

export interface FeatureGlossary {
  features: FeatureEntry[]
  /** Entries left out, with the reason. */
  problems: string[]
}

export class FeatureGlossaryError extends Error {}

/** A decision number, from 0 to 9999, or null. */
function readNumber(value: unknown): number | null {
  if (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 9999
  ) {
    return value
  }
  if (typeof value === 'string' && /^\d{1,4}$/.test(value.trim())) {
    return Number(value.trim())
  }
  return null
}

/** A decision of a glossary entry, or null. */
function readMember(value: unknown): FeatureMember | null {
  const number = readNumber(value)
  if (number !== null) return { number }
  if (typeof value !== 'string') return null
  // A name can come with its folder and its extension, as a link writes it.
  const name = value
    .trim()
    .slice(value.trim().lastIndexOf('/') + 1)
    .replace(/\.md$/i, '')
  return /^[^\s/]+$/.test(name) ? { name } : null
}

/** Whether the glossary reads a path: relative to the repository, without `..`. */
export function isCodePath(path: string): boolean {
  return readPath(path) !== null
}

/** A path of the code: relative to the repository, without `..`. */
function readPath(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const path = value.trim()
  if (path === '' || path.startsWith('/')) return null
  return path.split('/').some(part => part === '..') ? null : path
}

/**
 * A list of a glossary entry: each item that `read` accepts, and a problem
 * for each other item, or for a value that is not a list.
 */
function readList<T>(
  id: string,
  key: string,
  value: unknown,
  read: (item: unknown) => T | null,
  problems: string[]
): T[] | undefined {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value)) {
    problems.push(`${id}: ${key} is not a list`)
    return undefined
  }
  const items: T[] = []
  for (const item of value) {
    const found = read(item)
    if (found === null) {
      problems.push(
        `${id}: ${key} holds ${JSON.stringify(item)}, which is left out`
      )
    } else items.push(found)
  }
  return items
}

/**
 * Reads a glossary. An entry with an invalid identifier or shape is left out
 * and named in `problems`; a file that is not a YAML map has no feature.
 */
export function parseFeatureGlossary(text: string): FeatureGlossary {
  let data: unknown
  try {
    data = parseYaml(text)
  } catch (error) {
    return {
      features: [],
      problems: [`${FEATURE_GLOSSARY} is not valid YAML: ${String(error)}`],
    }
  }
  if (data === null || data === undefined) return { features: [], problems: [] }
  if (typeof data !== 'object' || Array.isArray(data)) {
    return { features: [], problems: [`${FEATURE_GLOSSARY} is not a map`] }
  }
  const features: FeatureEntry[] = []
  const problems: string[] = []
  for (const [id, value] of Object.entries(data as Record<string, unknown>)) {
    if (!FEATURE_ID.test(id)) {
      problems.push(`${id}: not a feature identifier (lowercase-words)`)
      continue
    }
    // `billing:` alone names a feature without label nor main decision.
    if (value !== null && (typeof value !== 'object' || Array.isArray(value))) {
      problems.push(`${id}: not a map of label and main`)
      continue
    }
    const entry = (value ?? {}) as Record<string, unknown>
    const label =
      typeof entry.label === 'string' && entry.label.trim() !== ''
        ? entry.label.trim()
        : id
    const mainMember =
      entry.main === undefined || entry.main === null
        ? null
        : readMember(entry.main)
    if (
      mainMember === null &&
      entry.main !== undefined &&
      entry.main !== null
    ) {
      problems.push(`${id}: main is not a decision number or a record name`)
    }
    const main =
      mainMember !== null && 'number' in mainMember ? mainMember.number : null
    const mainName =
      mainMember !== null && 'name' in mainMember ? mainMember.name : undefined
    let rules: ValidatedRules | null = null
    if (entry.rules !== undefined && entry.rules !== null) {
      const parsed = ValidatedRulesSchema.safeParse(entry.rules)
      if (parsed.success) rules = parsed.data
      else {
        const issue = parsed.error.issues[0]
        problems.push(
          `${id}: rules are left out (${[...(issue?.path ?? [])].join('.') || 'rules'}: ${issue?.message ?? 'invalid'})`
        )
      }
    }
    const description =
      typeof entry.description === 'string' && entry.description.trim() !== ''
        ? entry.description.trim()
        : undefined
    if (
      entry.description !== undefined &&
      entry.description !== null &&
      typeof entry.description !== 'string'
    ) {
      problems.push(`${id}: description is not a text`)
    }
    const paths = readList(id, 'paths', entry.paths, readPath, problems)
    const decisions = readList(
      id,
      'decisions',
      entry.decisions,
      readMember,
      problems
    )
    features.push({
      id,
      label,
      main,
      ...(mainName === undefined ? {} : { mainName }),
      ...(description === undefined ? {} : { description }),
      ...(paths === undefined ? {} : { paths }),
      ...(decisions === undefined ? {} : { decisions }),
      ...(rules === null ? {} : { rules }),
    })
  }
  return { features, problems }
}

const GLOSSARY_HEADER = [
  '# Features of the decision records. Each entry gives the label of a',
  '# feature, its main decision, and can describe it, name the paths of its',
  '# code and list its decisions. A record can also name its feature in',
  '# compadr.feature.',
].join('\n')

/** The main decision that the glossary writes: its number or its name. */
function mainOf(feature: FeatureEntry): number | string | null {
  return feature.mainName ?? feature.main
}

/**
 * Sets a key of the glossary, or removes it for null, only when its value
 * differs: a key that keeps its value keeps its node, and so its form, such
 * as a list written on one line.
 */
function put(document: Document, path: string[], value: unknown): boolean {
  const current: unknown = document.getIn(path, true)
  const read: unknown = isNode(current) ? current.toJSON() : current
  if (JSON.stringify(read ?? null) === JSON.stringify(value)) return false
  if (value === null) document.deleteIn(path)
  else {
    document.setIn(
      path,
      Array.isArray(value) ? document.createNode(value) : value
    )
  }
  return true
}

/**
 * Writes `features` into the glossary `existing` (or a new one). Other
 * features and the comments of the file are kept. A description or paths
 * given replace those of the entry, and an empty one removes them; the
 * other keys of the entry stay. An entry that already reads so gives
 * back `existing` as it was written.
 */
export function writeFeatureGlossary(
  existing: string | null,
  features: readonly FeatureEntry[]
): string {
  const document = parseYamlDocument(existing ?? '')
  if (document.errors.length > 0) {
    throw new FeatureGlossaryError(
      `${FEATURE_GLOSSARY} is not valid YAML: ${document.errors[0]!.message}`
    )
  }
  if (document.contents !== null && !isMap(document.contents)) {
    throw new FeatureGlossaryError(`${FEATURE_GLOSSARY} is not a map`)
  }
  let changed = false
  for (const feature of features) {
    if (!FEATURE_ID.test(feature.id)) {
      throw new FeatureGlossaryError(
        `${feature.id}: not a feature identifier (lowercase-words)`
      )
    }
    if (!isMap(document.get(feature.id, true))) {
      // An entry without a body, or with a value that is not a map, is
      // replaced: the glossary reads no feature data in it.
      changed = true
      document.set(
        feature.id,
        document.createNode(
          mainOf(feature) === null
            ? { label: feature.label }
            : { label: feature.label, main: mainOf(feature) }
        )
      )
    } else {
      changed = put(document, [feature.id, 'label'], feature.label) || changed
      changed = put(document, [feature.id, 'main'], mainOf(feature)) || changed
    }
    const { description, paths } = feature
    // The glossary reads no other path: writing one would lose it silently.
    const outside = paths?.find(path => !isCodePath(path))
    if (outside !== undefined) {
      throw new FeatureGlossaryError(
        `${outside}: not a path of the repository (absolute, or with ..)`
      )
    }
    if (description !== undefined) {
      changed =
        put(document, [feature.id, 'description'], description || null) ||
        changed
    }
    if (paths !== undefined) {
      changed =
        put(
          document,
          [feature.id, 'paths'],
          paths.length === 0 ? null : paths
        ) || changed
    }
  }
  // An entry that already reads so keeps the text as it was written.
  if (existing !== null && !changed) return existing
  const yaml = document.toString({
    lineWidth: 0,
    flowCollectionPadding: false,
  })
  return existing === null || existing.trim() === ''
    ? `${GLOSSARY_HEADER}\n${yaml}`
    : yaml
}

export interface FeatureEdit {
  feature: string
  /** Main decision of the feature, or null for the main decision itself. */
  parent: number | null
}

/**
 * Sets `compadr.feature` and `compadr.parent` in the frontmatter of a record.
 * A null parent removes `compadr.parent`.
 */
export function applyFeatureEdit(markdown: string, edit: FeatureEdit): string {
  if (!FEATURE_ID.test(edit.feature)) {
    throw new FeatureGlossaryError(
      `${edit.feature}: not a feature identifier (lowercase-words)`
    )
  }
  return editFrontmatter(markdown, document => {
    ensureMap(document, ['compadr'])
    document.setIn(['compadr', 'feature'], edit.feature)
    if (edit.parent === null) document.deleteIn(['compadr', 'parent'])
    else document.setIn(['compadr', 'parent'], edit.parent)
  })
}

/**
 * Writes the validated rules of one feature into the glossary. The feature
 * must already have an entry; the other entries and the comments are kept.
 */
export function writeValidatedRules(
  existing: string,
  feature: string,
  rules: ValidatedRules
): string {
  const document = parseYamlDocument(existing)
  if (document.errors.length > 0) {
    throw new FeatureGlossaryError(
      `${FEATURE_GLOSSARY} is not valid YAML: ${document.errors[0]!.message}`
    )
  }
  if (!isMap(document.contents) || !isMap(document.get(feature, true))) {
    throw new FeatureGlossaryError(
      `${FEATURE_GLOSSARY} has no entry for the feature ${feature}`
    )
  }
  document.setIn(
    [feature, 'rules'],
    document.createNode(ValidatedRulesSchema.parse(rules))
  )
  return document.toString({ lineWidth: 0, flowCollectionPadding: false })
}
