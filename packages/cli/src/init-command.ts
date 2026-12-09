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

export interface InitRequest {
  kind: InitKind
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
  const file = `${dir}/${INIT_FILES[request.kind]}`
  const commit = report.repository.commit
  const zone = templateZone(report)
  const template = request.kind === 'template'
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
