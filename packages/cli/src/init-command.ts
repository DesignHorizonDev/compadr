// `compadr init`: the correction that writes the first decision record of a
// repository. By default the record is a template that cites the largest zone
// of the code, with the status proposed: a person fills it in, and accepts
// the decision. With --classic, the record is the first record of adr-tools,
// which accepts to keep decision records.
import type { DriftReport, Zone } from '@compadr/format'
import type { Correction } from './publish.ts'

export class InitCommandError extends Error {}

export type InitKind = 'template' | 'classic'

/** File names of the first record, in the folder of the records. */
export const INIT_FILES: Record<InitKind, string> = {
  template: '0001-first-decision.md',
  classic: '0001-record-architecture-decisions.md',
}

/**
 * Where a first template starts, instead of the largest zone of the code: a
 * document of the repository that looks like it holds decisions, whose text
 * the caller read at the commit of the report, or a decision number that the
 * code cites without a record.
 */
export type InitStart =
  | { kind: 'document'; path: string; text: string }
  | { kind: 'number'; number: number }

export interface InitRequest {
  kind: InitKind
  /** The start of a template. A classic record takes none. */
  start?: InitStart
  /** Date of the record, YYYY-MM-DD. */
  today: string
  branch?: string
  title?: string
  body?: string
}

/**
 * The zone that the template cites: the largest zone that no decision
 * reaches, else the largest zone. Null for a report without zones.
 */
export function templateZone(report: DriftReport): Zone | null {
  const zones = [...(report.zones ?? [])].sort(
    (a, b) => b.files - a.files || a.path.localeCompare(b.path)
  )
  return zones.find(z => z.coverage === 'none') ?? zones[0] ?? null
}

function templateRecord(zone: Zone | null, today: string): string {
  const code = zone === null || zone.path === '.' ? null : `\`${zone.path}\``
  const about = code === null ? 'the code' : `the code of ${code}`
  return `# 1. ${code === null ? 'First decision' : `First decision about ${code}`}

Date: ${today}

## Status

Proposed

## Context

Describe the problem that ${about} solves, and the constraints that shaped it.

## Decision

Write the rule that ${about} follows, in one sentence. Name the files or the folders that apply it, such as ${code ?? '`src/`'}.

## Consequences

Describe what this decision makes easier, and what it makes harder.
`
}

/** The documents whose headings the record shifts: the Markdown ones. */
const MARKDOWN = /\.(md|markdown|mdx)$/i

/** A heading of a Markdown document, outside its fenced blocks. */
interface Heading {
  /** The line of the heading. */
  index: number
  level: number
  text: string
  /** True for a setext heading, whose next line underlines it. */
  underlined: boolean
}

/**
 * The lines of a Markdown document without its front matter, and its
 * headings: the ATX ones (`# Title`) and the setext ones (a line underlined
 * by `===` or `---`). A heading inside a fenced block is code.
 */
function markdownOutline(text: string): {
  lines: string[]
  headings: Heading[]
} {
  let lines = text.replace(/\r\n?/g, '\n').split('\n')
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex(
      (line, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(line)
    )
    if (end !== -1) lines = lines.slice(end + 1)
  }
  const headings: Heading[] = []
  let fence: string | null = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (marker !== undefined) {
      if (fence === null) fence = marker
      else if (marker[0] === fence[0] && marker.length >= fence.length)
        fence = null
      continue
    }
    if (fence !== null) continue
    const atx = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (atx) {
      headings.push({
        index: i,
        level: atx[1]!.length,
        text: atx[2]!,
        underlined: false,
      })
      continue
    }
    const next = lines[i + 1]
    if (
      line.trim() !== '' &&
      next !== undefined &&
      /^\s{0,3}(=+|-+)\s*$/.test(next)
    ) {
      headings.push({
        index: i,
        level: next.trim().startsWith('=') ? 1 : 2,
        text: line.trim(),
        underlined: true,
      })
      i++
    }
  }
  return { lines, headings }
}

/**
 * The title of a record that starts from a document: the first heading of
 * level 1 of a Markdown document, without its numbering, else the name of
 * the file.
 */
function documentTitle(path: string, text: string): string {
  const heading = MARKDOWN.test(path)
    ? markdownOutline(text).headings.find(h => h.level === 1)?.text
    : undefined
  const title = heading?.replace(/^\d+(\.\d+)*\.?\s+/, '').trim()
  if (title) return title
  const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '')
  return name.replace(/[-_]+/g, ' ').trim() || 'First decision'
}

/** A file name from a title: lower case words joined by hyphens. */
export function slug(title: string): string {
  const words = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return words.slice(0, 60).replace(/-+$/, '') || 'first-decision'
}

/**
 * The text of a document under the Context of a record. A Markdown document
 * loses its front matter and its title, and its other headings go two levels
 * down, so that the sections of the record stay the only sections of level 2.
 * Another document keeps its text as it is, in a fenced block, since the
 * record cannot shift headings that Markdown does not read.
 */
function contextOf(path: string, text: string): string {
  if (!MARKDOWN.test(path)) {
    const longest = Math.max(
      2,
      ...[...text.matchAll(/`+/g)].map(run => run[0].length)
    )
    const fence = '`'.repeat(longest + 1)
    return `${fence}text\n${text.replace(/\r\n?/g, '\n').trim()}\n${fence}`
  }
  const { lines, headings } = markdownOutline(text)
  const title = headings.find(h => h.level === 1)
  const shifted = new Map(headings.map(h => [h.index, h]))
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const heading = shifted.get(i)
    if (heading === undefined) {
      out.push(lines[i]!)
      continue
    }
    if (heading !== title) {
      out.push(`${'#'.repeat(Math.min(heading.level + 2, 6))} ${heading.text}`)
    }
    // The underline of a setext heading goes with it.
    if (heading.underlined) i++
  }
  return out.join('\n').trim()
}

function documentRecord(path: string, text: string, today: string): string {
  return `# 1. ${documentTitle(path, text)}

Date: ${today}

## Status

Proposed

## Context

This record starts from \`${path}\`. The text below is a copy of that document. Keep the parts that state the decision, and remove the others.

${contextOf(path, text)}

## Decision

Write the rule that the code follows, in one sentence. Name the files or the folders that apply it.

## Consequences

Describe what this decision makes easier, and what it makes harder.
`
}

/** The code files that cite a decision without a record, in order. */
export function citingFiles(report: DriftReport, number: number): string[] {
  const files = new Set<string>()
  for (const signal of report.signals) {
    if (
      signal.type === 'unknown-decision-cited' &&
      signal.decision === number
    ) {
      files.add(signal.file)
    }
  }
  return [...files].sort()
}

function numberRecord(number: number, files: string[], today: string): string {
  const shown = files.slice(0, 5).map(file => `\`${file}\``)
  const more = files.length - shown.length
  const cited = `${shown.join(', ')}${more > 0 ? `, and ${more} other file${more === 1 ? '' : 's'}` : ''}`
  return `# ${number}. Decision cited by the code

Date: ${today}

## Status

Proposed

## Context

The code cites ADR-${pad(number)} in ${cited}. Describe the problem that this code solves, and the constraints that shaped it.

## Decision

Write the rule that this code follows, in one sentence.

## Consequences

Describe what this decision makes easier, and what it makes harder.
`
}

function pad(number: number): string {
  return String(number).padStart(4, '0')
}

function classicRecord(dir: string, today: string): string {
  return `# 1. Record architecture decisions

Date: ${today}

## Status

Accepted

## Context

We need to record the architectural decisions made on this project.

## Decision

We will use Architecture Decision Records, as described by Michael Nygard, and keep them in \`${dir}\`.

## Consequences

Each decision has a record in \`${dir}\`. Compadr reports when the code moves away from a decision in force.
`
}

/** The branch that writes the first record of the repository. */
export function buildInitCorrection(
  repository: string,
  report: DriftReport,
  request: InitRequest
): Correction {
  const dir = report.repository.adrDir
  if (report.decisions.length > 0) {
    throw new InitCommandError(
      `${dir} already holds ${report.decisions.length} decision record${report.decisions.length === 1 ? '' : 's'}, and Compadr writes the first record only in a folder without records`
    )
  }
  const commit = report.repository.commit
  const template = request.kind === 'template'
  const start = template ? request.start : undefined
  if (start !== undefined) {
    return startedCorrection(repository, report, request, start)
  }
  const file = firstRecordFile(dir, request.kind)
  const zone = templateZone(report)
  return {
    repository,
    commit,
    branch: request.branch ?? `compadr/init-${commit.slice(0, 8)}`,
    title:
      request.title ??
      (template
        ? 'docs(adr): propose a first decision record'
        : 'docs(adr): record architecture decisions'),
    body:
      request.body ??
      (template
        ? `Compadr writes \`${file}\`, a template with the status proposed${zone === null ? '' : ` that cites \`${zone.path}\``}. A person fills in its sections, then accepts the decision.`
        : `Compadr writes \`${file}\`, the first record of adr-tools, with the status accepted.`),
    files: new Map([
      [
        file,
        template
          ? templateRecord(zone, request.today)
          : classicRecord(dir, request.today),
      ],
    ]),
  }
}

/**
 * The path of the first record in the folder of the records. Every first
 * record takes its file name here.
 */
export function firstRecordFile(
  dir: string,
  kind: InitKind,
  start?: InitStart
): string {
  if (start?.kind === 'document') {
    return `${dir}/0001-${slug(documentTitle(start.path, start.text))}.md`
  }
  if (start?.kind === 'number') {
    return `${dir}/${pad(start.number)}-decision-cited-by-the-code.md`
  }
  return `${dir}/${INIT_FILES[kind]}`
}

/** The first template from a document or from a cited number. */
function startedCorrection(
  repository: string,
  report: DriftReport,
  request: InitRequest,
  start: InitStart
): Correction {
  const dir = report.repository.adrDir
  const commit = report.repository.commit
  let file: string
  let content: string
  let body: string
  if (start.kind === 'document') {
    file = firstRecordFile(dir, 'template', start)
    content = documentRecord(start.path, start.text, request.today)
    body = `Compadr writes \`${file}\`, a template with the status proposed that copies \`${start.path}\`. A person keeps the parts that state the decision, then accepts it.`
  } else {
    const files = citingFiles(report, start.number)
    if (files.length === 0) {
      throw new InitCommandError(
        `the code does not cite ADR-${pad(start.number)} without a record`
      )
    }
    file = firstRecordFile(dir, 'template', start)
    content = numberRecord(start.number, files, request.today)
    body = `Compadr writes \`${file}\`, a template with the status proposed for ADR-${pad(start.number)}, which the code cites without a record. A person fills in its sections, then accepts the decision.`
  }
  return {
    repository,
    commit,
    branch: request.branch ?? `compadr/init-${commit.slice(0, 8)}`,
    title: request.title ?? 'docs(adr): propose a first decision record',
    body: request.body ?? body,
    files: new Map([[file, content]]),
  }
}

/**
 * The lines that follow a first record: what to do next. A record added to a
 * draft is not in the repository until the draft is published, on the branch
 * compadr/<draft> by default.
 */
export function initNextLines(kind: InitKind, draft?: string): string[] {
  const fill =
    draft === undefined
      ? '◇ Next: fill in the sections of the record, then change its status to Accepted.'
      : `◇ Next: once the draft is published, fill in the sections of the record on the branch of the draft (compadr/${draft} by default), then change its status to Accepted.`
  return [
    ...(kind === 'template'
      ? [`${fill} The coverage stays at zero until a decision is accepted.`]
      : []),
    '◇ Then run compadr check in CI, so that a pull request fails when it breaks a decision in force.',
  ]
}
