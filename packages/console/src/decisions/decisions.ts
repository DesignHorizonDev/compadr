// How the Decisions view presents one decision of a report: its code links
// with their date and state, the files that cite it, and its text. These
// functions read the report only; they hold no state.
import { shellArgument, shellQuote } from '../review/commands.ts'
import type {
  AdrCitation,
  Attribution,
  CodeReference,
  Decision,
  DriftReport,
  Feature,
  ReplacedRule,
  Signal,
} from '@compadr/format'
import {
  decisionLabelIn,
  DRIFT_LEVELS,
  SIGNAL_TITLES,
  type DriftLevel,
} from '../drift/signals.ts'
import { decisionStates, type DecisionState } from '../features/features.ts'
import type { Mark } from '../features/markdown.tsx'

export interface DecisionRow {
  decision: Decision
  state: DecisionState
  feature: Feature | undefined
  links: number
  citations: number
  /** The files that cite the decision, in the code or elsewhere. */
  citingFiles: number
  /**
   * The search whose text the server found in the whole file of the
   * decision, when it searched.
   */
  found?: string
}

function featureOf(report: DriftReport, number: number): Feature | undefined {
  return report.features?.find(feature => feature.decisions.includes(number))
}

/** The cards above the list of decisions, each a filter of the list. */
export const TALLIES = ['all', 'in-force', 'proposed', 'drift'] as const
export type Tally = (typeof TALLIES)[number]

/**
 * Whether a row counts in a card: every decision, the accepted ones, the
 * proposed ones, or those with a link that is broken or to review. A link
 * in review order raises no alert, so it leaves a decision out of "With
 * drift".
 */
export function tallyOf(row: DecisionRow, tally: Tally): boolean {
  switch (tally) {
    case 'all':
      return true
    case 'in-force':
      return row.decision.status === 'accepted'
    case 'proposed':
      return row.decision.status === 'proposed'
    case 'drift':
      return row.state === 'broken' || row.state === 'review'
  }
}

/** One row per decision, in number order. */
export function decisionRows(report: DriftReport): DecisionRow[] {
  const states = decisionStates(report)
  return [...report.decisions]
    .sort((a, b) => a.number - b.number)
    .map(decision => ({
      decision,
      state: states.get(decision.number) ?? 'in-sync',
      feature: featureOf(report, decision.number),
      links: report.references.filter(r => r.decision === decision.number)
        .length,
      citations: report.citations.filter(c => c.decision === decision.number)
        .length,
      citingFiles: new Set(
        report.citations
          .filter(c => c.decision === decision.number)
          .map(c => c.file)
      ).size,
    }))
}

/** The worst drift signal of each reference, by reference identifier. */
export function referenceSignals(report: DriftReport): Map<string, Signal> {
  const rank = (signal: Signal) =>
    (DRIFT_LEVELS as readonly string[]).indexOf(signal.level)
  const worst = new Map<string, Signal>()
  for (const signal of report.signals) {
    if (signal.level === 'info' || !('reference' in signal)) continue
    const current = worst.get(signal.reference)
    if (current === undefined || rank(signal) < rank(current)) {
      worst.set(signal.reference, signal)
    }
  }
  return worst
}

export interface CodeLink {
  reference: CodeReference
  /** The worst drift of the reference, or null when it is in sync. */
  level: DriftLevel | null
  title: string
}

export interface CitingFile {
  file: string
  lines: number[]
  inCode: boolean
}

export interface DecisionPage {
  decision: Decision
  state: DecisionState
  feature: Feature | undefined
  /** Main decision of the feature, when this one is a detail. */
  main: number | null
  links: CodeLink[]
  citedBy: CitingFile[]
  /** Rules of older decisions that this one replaces. */
  replaces: ReplacedRule[]
  /** Marks of the rules of this decision that later decisions replace. */
  marks: Mark[][]
}

function linkState(
  reference: CodeReference,
  signal: Signal | undefined
): Pick<CodeLink, 'level' | 'title'> {
  if (signal !== undefined && signal.level !== 'info') {
    return { level: signal.level, title: SIGNAL_TITLES[signal.type] }
  }
  if (reference.kind === 'symbol') {
    return {
      level: null,
      title: reference.foundInCode ? 'Symbol found in the code' : 'Not checked',
    }
  }
  if (reference.anchor !== null) {
    return { level: null, title: 'Anchored symbol in sync' }
  }
  return {
    level: null,
    title:
      reference.resolvedPaths.length > 0 ? 'Path found' : 'Path not checked',
  }
}

function citingFiles(citations: AdrCitation[]): CitingFile[] {
  const files = new Map<string, CitingFile>()
  for (const citation of citations) {
    const entry = files.get(citation.file) ?? {
      file: citation.file,
      lines: [],
      inCode: citation.inCode,
    }
    entry.lines.push(citation.line)
    files.set(citation.file, entry)
  }
  return [...files.values()]
    .map(entry => ({ ...entry, lines: entry.lines.sort((a, b) => a - b) }))
    .sort(
      (a, b) =>
        Number(b.inCode) - Number(a.inCode) || a.file.localeCompare(b.file)
    )
}

export function decisionPage(
  report: DriftReport,
  number: number
): DecisionPage | undefined {
  const decision = report.decisions.find(d => d.number === number)
  if (decision === undefined) return undefined
  const signals = referenceSignals(report)
  const feature = featureOf(report, number)
  const rules = report.replacedRules ?? []
  const label = decisionLabelIn(report.decisions)
  return {
    decision,
    state: decisionStates(report).get(number) ?? 'in-sync',
    feature,
    main:
      feature?.main !== undefined && feature.main !== number
        ? feature.main
        : decision.parent,
    links: report.references
      .filter(reference => reference.decision === number)
      .sort((a, b) => a.adrLine - b.adrLine)
      .map(reference => ({
        reference,
        ...linkState(reference, signals.get(reference.id)),
      })),
    citedBy: citingFiles(report.citations.filter(c => c.decision === number)),
    replaces: rules.filter(rule => rule.decision === number),
    marks: (decision.text?.sections ?? []).map((_, index) =>
      rules
        .filter(
          rule => rule.target === number && rule.location?.section === index
        )
        .map(rule => ({
          start: rule.location!.start,
          end: rule.location!.end,
          title: `Replaced by ${label(rule.decision)}`,
          note: label(rule.decision),
        }))
    ),
  }
}

/** The command that records references as checked, on a pull request. */
export function markCheckedCommand(ref: string, references: string[]): string {
  return [
    'compadr mark-checked .',
    `--ref ${shellQuote(ref)}`,
    ...[...references].sort().map(id => `--reference ${shellArgument(id)}`),
    '--open-pr',
  ].join(' ')
}

export interface HistoryEntry {
  /** Unique in the history: the commit, or the reference checked. */
  id: string
  date: string
  /** A commit of the record, or the check of one of its references. */
  kind: 'commit' | 'check'
  commit: string | null
  text: string
  /** The author of the commit, or the person who checked. */
  by: Attribution | null
}

/** A name and where it comes from, as the page shows it. */
export function describeAttribution(attribution: Attribution): string {
  const names = attribution.names.join(', ')
  const pull = attribution.pullRequest
  if (attribution.source === 'pull-request' && pull !== undefined) {
    return `${names} (${pull.role} #${pull.number})`
  }
  return attribution.source === 'declared' ? names : `${names} (commit author)`
}

/** The label of the attribution of a record in its page header. */
export function attributionLabel(attribution: Attribution): string {
  if (attribution.source === 'declared') return 'Decided by'
  if (attribution.source === 'pull-request') {
    return attribution.pullRequest?.role === 'approved'
      ? 'Approved by'
      : 'Merged by'
  }
  return 'Written by'
}

/** The commits of a record and the checks of its references, newest first. */
export function decisionHistory(
  report: DriftReport,
  number: number
): HistoryEntry[] {
  const decision = report.decisions.find(d => d.number === number)
  const commits: HistoryEntry[] = (decision?.history ?? []).map(entry => ({
    id: `commit:${entry.commit}`,
    date: entry.date,
    kind: 'commit',
    commit: entry.commit,
    text: entry.subject,
    by: entry.author ? { names: [entry.author], source: 'commit' } : null,
  }))
  const checks: HistoryEntry[] = report.references
    .filter(r => r.decision === number && r.checkedAt)
    .map(r => ({
      id: `check:${r.id}`,
      date: r.checkedAt!,
      kind: 'check',
      commit: null,
      text: r.text,
      by: r.checkedBy ?? null,
    }))
  return [...commits, ...checks].sort((a, b) =>
    a.date === b.date ? 0 : a.date < b.date ? 1 : -1
  )
}

/** The number of code links of a decision at each level, and in sync. */
export type LinkCounts = Record<DriftLevel | 'in-sync', number>

export function linkCounts(page: DecisionPage): LinkCounts {
  const counts: LinkCounts = { broken: 0, review: 0, order: 0, 'in-sync': 0 }
  for (const link of page.links) counts[link.level ?? 'in-sync'] += 1
  return counts
}

/**
 * The next action of the page of a decision, as its banner shows it: the
 * first case that applies, or null.
 */
export type DecisionBanner =
  | { kind: 'applies'; files: number }
  | { kind: 'broken'; links: number }
  | { kind: 'review'; links: number }
  | { kind: 'superseded'; by: number }
  | null

export function decisionBanner(page: DecisionPage): DecisionBanner {
  const files = page.citedBy.filter(file => file.inCode).length
  if (page.decision.status === 'proposed' && files > 0) {
    return { kind: 'applies', files }
  }
  const counts = linkCounts(page)
  if (counts.broken > 0) return { kind: 'broken', links: counts.broken }
  if (counts.review > 0) return { kind: 'review', links: counts.review }
  const by = page.decision.supersededBy[0]
  return by === undefined ? null : { kind: 'superseded', by }
}

/** The label of the date of a decision: when it was proposed or decided. */
export function dateLabel(decision: Decision): string {
  return decision.status === 'proposed' ? 'Proposed on' : 'Decided on'
}
