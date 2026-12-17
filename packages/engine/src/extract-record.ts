// The records that the decisions of an extract suggestion become, once the
// guard has accepted them. Each record has the status `proposed`, whatever
// the status of its source, and is written like the latest record of the
// repository. It gives the rule, the decision, where the decision comes
// from, and the code files that cite its section. The context and the
// consequences stay to be written by the person who reviews the record:
// the service does not draft them. Deterministic: no model.
import { posix } from 'node:path'
import {
  EXTRACT_DOCUMENT_ANCHOR,
  EXTRACT_HEAD_ANCHOR,
  type DriftReport,
  type ExtractedDecision,
  type ExtractRelation,
} from '@compadr/format'
import { filesCitingSection, type ExtractSource } from './extract.ts'
import { readsAsFrench } from './generated.ts'
import {
  draftDecision,
  recordSlug,
  writtenInFrench,
  type ProposedRecord,
} from './propose.ts'

/** The record of an extracted decision. */
export interface ExtractedRecord extends ProposedRecord {
  /** Title of the decision, on one line. */
  title: string
  /** Anchor of the section that holds the decision. */
  section: string
  /** The code files that the record lists. */
  files: string[]
}

type Decision = DriftReport['decisions'][number]

const WORDS = {
  en: {
    source: 'Source:',
    status: 'Source status:',
    noStatus: 'not stated',
    head: 'introduction',
    relations: 'Relations that the source states:',
    amends: 'Amends',
    supersedes: 'Supersedes',
    section: (anchor: string, title: string | null) =>
      `section ${anchor} of the same document${title === null ? '' : ` (${title})`}`,
    other: (name: string) => `"${name}", a document outside the inventory`,
    files: 'Files that cite the source section:',
    noFiles: 'No file cites the source section.',
    citations: (count: number) =>
      count === 1 ? '1 citation' : `${count} citations`,
  },
  fr: {
    source: 'Source :',
    status: 'Statut de la source :',
    noStatus: 'non précisé',
    head: 'introduction',
    relations: 'Relations que la source énonce :',
    amends: 'Complète',
    supersedes: 'Remplace',
    section: (anchor: string, title: string | null) =>
      `la section ${anchor} du même document${title === null ? '' : ` (${title})`}`,
    other: (name: string) => `« ${name} », un document hors de l'inventaire`,
    files: 'Fichiers qui citent la section source :',
    noFiles: 'Aucun fichier ne cite la section source.',
    citations: (count: number) =>
      count === 1 ? '1 citation' : `${count} citations`,
  },
}

/** A text of the service or of the document on one line. */
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** A text inside the brackets of a Markdown link. */
const linkText = (text: string) => oneLine(text).replace(/([\\[\]])/g, '\\$1')

/** A path as the target of a Markdown link. */
const linkTarget = (path: string) =>
  path
    .split('/')
    .map(part => encodeURIComponent(part))
    .join('/')

/**
 * The fragment that GitHub gives to a heading: its text in lower case,
 * without punctuation, each space as a hyphen. A second heading with the
 * same text takes a suffix on GitHub, which this function does not read: the
 * link then opens the first of them.
 */
function headingFragment(title: string): string {
  return title
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M} _-]/gu, '')
    .replace(/ /g, '-')
}

/**
 * A text of the service as plain paragraphs of a section. The text never
 * opens a section, a front matter or a block that would hold the lines
 * after it: a line that starts with a heading sign, a line that only draws
 * a rule or underlines a heading (`---`, `===`, `***`, `___`), and a line
 * that opens a code block take a backslash, and so does the opening of an
 * HTML comment. A reader then sees the signs as text.
 */
export function plainMarkdown(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line =>
      line
        .replace(/^([ \t]*)(#|`{3}|~{3})/, '$1\\$2')
        .replace(/^([ \t]*)([-=*_])(?=(?:[ \t]*\2){2,}[ \t]*$)/, '$1\\$2')
    )
    .join('\n')
    .replace(/<!--/g, '<\\!--')
    .trim()
}

/** A path that a code span can hold: no backtick, no line break. */
const citable = (file: string) => !/[`\r\n]/.test(file)

/**
 * The language of the records of an extraction: the one of the latest record
 * of the repository, or the one of the source document when the folder of
 * the records is empty.
 */
function languageOf(
  source: Pick<ExtractSource, 'document' | 'sections'>,
  latest: string | null
): 'en' | 'fr' {
  if (latest !== null && latest.trim() !== '') {
    return writtenInFrench(latest) ? 'fr' : 'en'
  }
  const titles = [
    source.document.title,
    ...source.sections.map(section => section.title),
  ].filter((title): title is string => title !== null)
  const french = titles.filter(readsAsFrench).length
  return french * 2 > titles.length ? 'fr' : 'en'
}

/**
 * The records of the decisions of an extract suggestion that the guard
 * accepted, in their order. The first record takes the number after the last
 * record of `report` and of `taken`, the records that the same extraction
 * wrote already and that `report` does not hold yet. A decision whose section
 * is not a section of `source` gives no record.
 *
 * The Decision section of a record holds, in this order: what is decided,
 * the line `Source:` with a link to the section of origin, the line
 * `Source status:` with the status as the source writes it, the relations
 * that the source states, and the list `Files that cite the source section:`.
 * The paths of that list are between backticks, so the drift report counts
 * them as code references of the record. A relation is written as text and
 * not as a link between records: it names a section or a document, and a
 * person turns it into a link once the records exist.
 */
export function draftExtractedDecisions(
  report: DriftReport,
  source: Pick<ExtractSource, 'document' | 'sections' | 'citations'>,
  decisions: readonly ExtractedDecision[],
  latest: string | null,
  today: string,
  taken: readonly Pick<ProposedRecord, 'path' | 'number' | 'name'>[] = []
): ExtractedRecord[] {
  const language = languageOf(source, latest)
  const words = WORDS[language]
  const sections = new Map(source.sections.map(s => [s.anchor, s]))
  const adrDir = report.repository.adrDir
  const toDocument = (path: string) =>
    linkTarget(posix.relative(adrDir, path) || posix.basename(path))
  const documentLabel = source.document.title ?? source.document.path

  const relationLine = (relation: ExtractRelation): string | null => {
    const verb = relation.type === 'amends' ? words.amends : words.supersedes
    const named = (target: string | null): target is string =>
      target !== null && target.trim() !== ''
    if (named(relation.section)) {
      const target = sections.get(relation.section)
      return `- ${verb} ${words.section(
        oneLine(relation.section),
        target === undefined || target.title === null
          ? null
          : oneLine(target.title)
      )}.`
    }
    if (named(relation.document)) {
      const path = relation.document.trim()
      return `- ${verb} [${linkText(path)}](${toDocument(path)}).`
    }
    if (named(relation.other)) {
      return `- ${verb} ${words.other(oneLine(relation.other))}.`
    }
    return null
  }

  // The records that the report does not hold yet count as its decisions,
  // for the number and the name of the next record only.
  const working: DriftReport = {
    ...report,
    decisions: [
      ...report.decisions,
      ...taken.map(
        record =>
          ({
            number: record.number,
            file: record.path,
            ...(record.name === undefined ? {} : { name: record.name }),
            title: '',
            status: 'proposed',
          }) as Decision
      ),
    ],
  }
  const paths = new Set(working.decisions.map(d => d.file))
  const records: ExtractedRecord[] = []
  for (const decision of decisions) {
    const section = sections.get(decision.section)
    if (section === undefined) continue
    const title = oneLine(decision.title)

    const whole =
      section.anchor === EXTRACT_DOCUMENT_ANCHOR ||
      section.anchor === EXTRACT_HEAD_ANCHOR ||
      section.title === null
    const label = whole
      ? section.anchor === EXTRACT_HEAD_ANCHOR
        ? `${documentLabel}, ${words.head}`
        : documentLabel
      : `${documentLabel}, ${section.title}`
    const fragment = whole ? '' : `#${headingFragment(section.title!)}`
    const status = oneLine(decision.sourceStatus ?? '')
    const relations = decision.relations
      .map(relationLine)
      .filter((line): line is string => line !== null)
    const files = filesCitingSection(source, section.anchor).filter(entry =>
      citable(entry.file)
    )
    const body = [
      plainMarkdown(decision.decision),
      '',
      `${words.source} [${linkText(label)}](${toDocument(source.document.path)}${fragment})`,
      '',
      `${words.status} ${status === '' ? words.noStatus : status}`,
      ...(relations.length === 0
        ? []
        : ['', words.relations, '', ...relations]),
      '',
      ...(files.length === 0
        ? [words.noFiles]
        : [
            words.files,
            '',
            ...files.map(
              ({ file, count }) => `- \`${file}\` (${words.citations(count)})`
            ),
          ]),
    ]
      .join('\n')
      .trim()

    // Two decisions of one day may share a title in a folder of records
    // named by their date: the second one takes a suffix.
    const slug = recordSlug(title)
    let record: ProposedRecord | null = null
    for (let n = 1; record === null || paths.has(record.path); n++) {
      record = draftDecision(
        working,
        {
          title,
          rule: decision.rule,
          decision: body,
          ...(decision.feature.trim() === ''
            ? {}
            : { feature: decision.feature.trim() }),
          slug: n === 1 ? slug : `${slug}-${n}`,
        },
        latest,
        today,
        { language, closingNotes: false }
      )
    }
    paths.add(record.path)
    working.decisions.push({
      number: record.number,
      file: record.path,
      ...(record.name === undefined ? {} : { name: record.name }),
      title,
      status: 'proposed',
    } as Decision)
    records.push({
      ...record,
      title,
      section: section.anchor,
      files: files.map(entry => entry.file),
    })
  }
  return records
}
