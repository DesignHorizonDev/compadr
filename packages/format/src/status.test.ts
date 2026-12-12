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
