// The sidebar of the console: the views of VIEWS, grouped in the order of
// VIEW_GROUPS.

import type { DriftReport } from '@compadr/format'
import {
  UNTITLED_GROUPS,
  VIEW_GROUPS,
  VIEWS,
  viewEntry,
  type ViewEntry,
  type ViewId,
} from './views.ts'

export type { ViewId } from './views.ts'

const ENTRIES: readonly ViewEntry[] = VIEWS

/**
 * The groups of the sidebar and their views. Without a portal, the views of
 * the portal stay out, and a group without a view too. A view of the line at
 * the bottom of the sidebar stays out as well, and so does a view that the
 * server does not serve.
 */
export function navigation(
  portal: boolean,
  served: (id: ViewId) => boolean = () => true
) {
  return VIEW_GROUPS.map(group => ({
    group,
    titled: !UNTITLED_GROUPS.includes(group),
    views: ENTRIES.filter(
      view =>
        view.group === group &&
        view.footer !== true &&
        (portal || view.portal !== true) &&
        served(view.id as ViewId)
    ) as { id: ViewId; label: string }[],
  })).filter(({ views }) => views.length > 0)
}

/** A count next to an entry of the sidebar. */
export interface NavCount {
  value: number
  /** What the count says, for a screen reader. */
  label: string
  /** A broken count reads as an alert. */
  broken?: true
}

/**
 * The counts next to the entries of the sidebar, for the report on screen
 * and the commits of its draft. A repository without a decision shows the
 * count of its draft only: the signals of its code name decisions that no
 * record holds.
 */
export function navCounts(
  report: DriftReport | undefined,
  draftCommits: number | undefined
): Partial<Record<ViewId, NavCount>> {
  const counts: Partial<Record<ViewId, NavCount>> = {}
  if (draftCommits !== undefined) {
    counts.draft = {
      value: draftCommits,
      label:
        draftCommits === 1 ? 'commit in the draft' : 'commits in the draft',
    }
  }
  if (report === undefined) return counts
  // A proposal is a suggestion, not a feature of the repository yet.
  const features = (report.features ?? []).filter(
    feature => feature.source === 'declared'
  ).length
  if (features > 0) {
    counts['feature-map'] = {
      value: features,
      label: features === 1 ? 'declared feature' : 'declared features',
    }
  }
  if (report.decisions.length === 0) return counts
  const decisions = report.decisions.length
  counts.decisions = {
    value: decisions,
    label: decisions === 1 ? 'decision' : 'decisions',
  }
  const broken = report.signals.filter(s => s.level === 'broken').length
  if (broken > 0) {
    counts.drift = {
      value: broken,
      label: broken === 1 ? 'broken signal' : 'broken signals',
      broken: true,
    }
  }
  const proposed = report.decisions.filter(d => d.status === 'proposed').length
  if (proposed > 0) {
    counts.reviews = {
      value: proposed,
      label: proposed === 1 ? 'proposed decision' : 'proposed decisions',
    }
  }
  return counts
}

export const DEFAULT_VIEW: ViewId = 'drift'

export function viewLabel(id: ViewId): string {
  return viewEntry(id).label
}
