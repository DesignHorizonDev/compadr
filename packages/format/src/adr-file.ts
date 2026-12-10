export interface AdrFileName {
  /** Sequence number of the decision, as written in the file name. */
  number: number
  /** Rest of the file name, without the number and the extension. */
  slug: string
}

/** The file name of a record named by its date, as Log4brains writes it. */
export interface DatedFileName {
  /** Date of the file name (YYYY-MM-DD). */
  date: string
  /** Rest of the file name, without the date and the extension. */
  slug: string
  /** The file name without its extension: the name of the record. */
  name: string
}

/** The highest number of a decision. */
const MAX_NUMBER = 9999

// adr-tools and MADR name each record `NNNN-title.md`. Other tools write the
// number with three to five digits, after an `ADR` prefix, before an
// underscore, or alone: `adr-001-title.md`, `ADR0001.md`, `0001_title.md`,
// `0001.md`. A name that starts with a date is not numbered.
const ADR_FILE_NAME =
  /^(?!\d{4}-\d{2}-\d{2}-)(?:adr[-_]?)?(\d{3,5})(?:[-_](.+))?\.md$/i

// Log4brains names each record `YYYYMMDD-title.md`; other teams write
// `YYYY-MM-DD-title.md`.
const DATED_FILE_NAME =
  /^(?:(\d{4})(\d{2})(\d{2})|(\d{4})-(\d{2})-(\d{2}))-(.+)\.md$/

/**
 * Reads the number and the slug of an ADR file name. Returns `null` when the
 * name carries no number (an index, a template, or a record named by its
 * date), or a number above 9999.
 */
export function parseAdrFileName(fileName: string): AdrFileName | null {
  const match = ADR_FILE_NAME.exec(fileName)
  if (!match) return null
  const number = Number(match[1])
  if (number > MAX_NUMBER) return null
  return { number, slug: match[2] ?? '' }
}

/**
 * Reads the date and the slug of a record named by its date. Returns `null`
 * when the name does not start with a valid date followed by a title.
 */
export function parseDatedFileName(fileName: string): DatedFileName | null {
  const match = DATED_FILE_NAME.exec(fileName)
  if (!match) return null
  const [year, month, day] =
    match[1] === undefined
      ? [match[4]!, match[5]!, match[6]!]
      : [match[1], match[2]!, match[3]!]
  const date = `${year}-${month}-${day}`
  // "20201399" is not a date: the calendar keeps it as written only when it
  // exists.
  const parsed = new Date(`${date}T00:00:00Z`)
  if (Number.isNaN(parsed.getTime()) || !parsed.toISOString().startsWith(date))
    return null
  return {
    date,
    slug: match[7]!,
    name: fileName.slice(0, -'.md'.length),
  }
}

// The name of a record named by its date, in a link, a path or a comment:
// `20201016-use-the-slug.md`, `@adr 2020-10-16-use-the-slug`.
// The name can hold letters of any language: `20200924-décision-é`.
const DATED_RECORD_NAME =
  /(?<![\p{L}\p{N}_-])(?:\d{8}|\d{4}-\d{2}-\d{2})-[\p{L}\p{N}_-]*[\p{L}\p{N}_]/gu

/**
 * The words of a text that look like the name of a record named by its date.
 * The caller keeps those that name a record of the folder.
 */
export function findDatedRecordNames(text: string): string[] {
  return [...text.matchAll(DATED_RECORD_NAME)].map(match => match[0])
}

/** Whether a file name is the name of a record, numbered or dated. */
export function isRecordFileName(fileName: string): boolean {
  return (
    parseAdrFileName(fileName) !== null || parseDatedFileName(fileName) !== null
  )
}
