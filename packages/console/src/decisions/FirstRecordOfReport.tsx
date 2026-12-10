// The start of a repository without records, on its empty Decisions page:
// the step of the Overview, with the same choice of a start, or the draft
// that already holds the first record.
import type { DriftReport } from '@compadr/format'
import { useDraft } from '../drafts/draft-context.tsx'
import {
  FirstRecordStep,
  type CitedNumber,
} from '../overview/FirstRecordStep.tsx'
import type { StepText } from '../overview/next-step-text.ts'
import type { ReportSource } from '../reports.ts'
import { Button } from '../ui/index.ts'
import { useAcceptedInDraft } from './DecisionsView.tsx'

/** The decision numbers that the code cites without a record. */
export function citedWithoutRecord(report: DriftReport): CitedNumber[] {
  const byNumber = new Map<number, number>()
  for (const signal of report.signals) {
    if (signal.type !== 'unknown-decision-cited') continue
    byNumber.set(signal.decision, (byNumber.get(signal.decision) ?? 0) + 1)
  }
  return [...byNumber].map(([decision, citations]) => ({
    decision,
    citations,
  }))
}

export function FirstRecordOfReport({
  report,
  reportId,
  draftReports,
  onOpenDraft,
}: {
  report: DriftReport
  reportId: string
  draftReports?: Pick<ReportSource, 'get'>
  onOpenDraft?: () => void
}) {
  const drafts = useDraft()
  const inDraft = useAcceptedInDraft(draftReports)
  if (
    inDraft !== undefined &&
    inDraft.baseReportId === reportId &&
    inDraft.records.size > 0
  ) {
    return (
      <p className="hint">
        The draft <code>{inDraft.name}</code> holds the first record of this
        repository. This page lists it once a person publishes the draft.{' '}
        {onOpenDraft && (
          <Button size="small" onClick={onOpenDraft}>
            Open the draft
          </Button>
        )}
      </p>
    )
  }
  if (!drafts.actions.has('init')) return null
  const step: StepText = {
    text: `This repository has no decision record in ${report.repository.adrDir}. Write a first record in this folder, or create one from a template.`,
    action: null,
    blocking: false,
    firstRecord: true,
    pill: { tone: 'info', label: 'New' },
    rank: 4,
  }
  return (
    <FirstRecordStep
      reportId={reportId}
      repository={report.repository.name}
      step={step}
      cited={citedWithoutRecord(report)}
      kicker="First record"
      action={{
        init: (id, start) =>
          drafts.init(
            id,
            start === undefined
              ? { kind: 'template' }
              : { kind: 'template', start }
          ),
      }}
      onAction={action => {
        if (action.view === 'draft') onOpenDraft?.()
      }}
    />
  )
}
