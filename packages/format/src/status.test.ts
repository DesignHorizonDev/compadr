import { describe, expect, it } from 'vitest'
import {
  DECISION_STATUSES,
  isInForce,
  isOutOfForce,
  isRetired,
  normalizeStatus,
  normalizeStatusParagraph,
} from './status.ts'

describe('normalizeStatus', () => {
  it.each([
    ['Accepted', 'accepted'],
    ['accepted', 'accepted'],
    ['Acceptée', 'accepted'],
    ['Proposed', 'proposed'],
    ['Proposée', 'proposed'],
    ['draft', 'proposed'],
    ['Brouillon', 'proposed'],
    ['Rejected', 'rejected'],
    ['Rejetée', 'rejected'],
    ['Deprecated', 'deprecated'],
    ['Obsolète', 'deprecated'],
    ['Superseded by ADR-0012', 'superseded'],
    ['Remplacée par l’ADR 0012', 'superseded'],
    ['Decided', 'accepted'],
    ['Approved', 'accepted'],
    ['Approuvée', 'accepted'],
    ['Merged', 'accepted'],
    ['Pending', 'proposed'],
    ['Pending review', 'proposed'],
    ['Pending approval', 'proposed'],
    ['En attente', 'proposed'],
    ['To be decided', 'proposed'],
  ] as const)('reads "%s" as %s', (raw, status) => {
    expect(normalizeStatus(raw)).toBe(status)
  })

  it.each([
    ['Implemented', 'accepted'],
    ['Implemented in #1234', 'accepted'],
    ['Partially implemented', 'accepted'],
    ['Partially Implemented (2026-04-23)', 'accepted'],
    ['implementing', 'accepted'],
    ['In review', 'proposed'],
    ['In Review.', 'proposed'],
    ['On hold', 'proposed'],
    ['Withdrawn', 'rejected'],
    ['ABANDONED. A replacement is being discussed.', 'rejected'],
    ['Declined', 'rejected'],
    ['Reverted', 'deprecated'],
    ['Reverted by the discussion 1198', 'deprecated'],
  ] as const)('reads the progress of the work "%s" as %s', (raw, status) => {
    expect(normalizeStatus(raw)).toBe(status)
  })

  it.each([
    ['Implementable', 'unknown'],
    ['Deferred', 'unknown'],
    ['Incomplete', 'unknown'],
    ['Implementation', 'unknown'],
    ['Unimplemented', 'unknown'],
    ['Not implemented', 'unknown'],
    ['Not yet implemented', 'unknown'],
    ['Pas encore acceptée', 'unknown'],
    ['Preview', 'unknown'],
    ['Threshold', 'unknown'],
  ] as const)('reads no status in "%s"', (raw, status) => {
    expect(normalizeStatus(raw)).toBe(status)
  })

  it.each([
    ['Accepted, not yet implemented', 'accepted'],
    ['Accepted (not implemented)', 'accepted'],
    ['Proposed: not implemented', 'proposed'],
    ['Draft, not implemented', 'proposed'],
    ['Accepted, then reverted', 'accepted'],
    ['Not implemented, withdrawn', 'rejected'],
    ['Implemented. Superseded by ADR-0013', 'superseded'],
    ['Implemented, then deprecated', 'deprecated'],
    ['In review, proposed by the platform team', 'proposed'],
    ['Reverted, see the rejected option', 'rejected'],
  ] as const)(
    'reads a keyword of a status before the progress of the work: %s',
    (raw, status) => {
      expect(normalizeStatus(raw)).toBe(status)
    }
  )

  it.each([
    ['Decided (2024-03-01)', 'accepted'],
    ['Décidée le 2024-03-01', 'accepted'],
    ['Decided to wait', 'unknown'],
    ['Decided against', 'unknown'],
    ['Decided by the team, rejected', 'rejected'],
    ['Décidé de reporter', 'unknown'],
  ] as const)(
    'reads "Decided" as a status only on its own: %s',
    (raw, status) => {
      expect(normalizeStatus(raw)).toBe(status)
    }
  )

  it('keeps the first keyword of the text', () => {
    expect(normalizeStatus('Accepted (proposed on 2026-01-02)')).toBe(
      'accepted'
    )
    expect(normalizeStatus('Proposed, then accepted')).toBe('proposed')
  })

  it.each([
    ['Not accepted', 'unknown'],
    ['No longer accepted, superseded by ADR-0004', 'superseded'],
    ['Pas acceptée', 'unknown'],
    ['Never proposed, rejected', 'rejected'],
  ] as const)('does not read a negated keyword in "%s"', (raw, status) => {
    expect(normalizeStatus(raw)).toBe(status)
  })

  it.each(['', 'In progress', 'Undecided', 'Unapproved', null, undefined])(
    'returns unknown for %j',
    raw => {
      expect(normalizeStatus(raw)).toBe('unknown')
    }
  )
})

describe('normalizeStatusParagraph', () => {
  it('reads the first keyword of the first line', () => {
    expect(normalizeStatusParagraph('Accepted', 'Accepted on Monday.')).toBe(
      'accepted'
    )
  })

  it('reads a sentence that refuses the decision as rejected', () => {
    const line = 'The team decided not to accept this proposal.'
    expect(normalizeStatusParagraph(line, line)).toBe('rejected')
  })

  it('keeps a keyword that comes before the refusal', () => {
    const line = 'Accepted. The team decided against the other option.'
    expect(normalizeStatusParagraph(line, line)).toBe('accepted')
  })

  it('returns unknown without a keyword or a refusal', () => {
    expect(normalizeStatusParagraph('In progress', 'In progress')).toBe(
      'unknown'
    )
  })
})

describe('isInForce', () => {
  it('holds the accepted decisions only', () => {
    expect(DECISION_STATUSES.filter(isInForce)).toEqual(['accepted'])
  })
})

describe('isRetired', () => {
  it('holds the superseded and deprecated decisions only', () => {
    expect(DECISION_STATUSES.filter(isRetired)).toEqual([
      'deprecated',
      'superseded',
    ])
  })
})

describe('isOutOfForce', () => {
  it('holds the rejected, superseded and deprecated decisions only', () => {
    expect(DECISION_STATUSES.filter(isOutOfForce)).toEqual([
      'rejected',
      'deprecated',
      'superseded',
    ])
  })
})
