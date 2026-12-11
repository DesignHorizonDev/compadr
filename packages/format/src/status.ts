export const DECISION_STATUSES = [
  'proposed',
  'accepted',
  'rejected',
  'deprecated',
  'superseded',
  'unknown',
] as const

export type DecisionStatus = (typeof DECISION_STATUSES)[number]

// Keywords of each status, in English and in French. Log4brains `draft` counts
// as proposed, and so does a decision that waits for a review ("Pending
// review", "To be decided"). "Approved" and "Merged" (the pull request of
// the record) count as accepted, and so does "Decided" on its own, at the
// start of the text: "Decided to wait" and "Decided against" are sentences,
// not a status. A keyword starts a word: "Undecided" and "Unapproved" give no
// status.
const STATUS_KEYWORDS: readonly [DecisionStatus, RegExp][] = [
  ['superseded', /supersed|remplac[ée]+ par/g],
  ['deprecated', /deprecat|obsol[eè]te/g],
  ['rejected', /reject|rejet/g],
  [
    'proposed',
    /propos|draft|brouillon|(?<![a-z])pending|en attente|to be decided|[àa] d[ée]cider/g,
  ],
  [
    'accepted',
    /accept|(?<![a-z])(?:approved|approuv[ée]e?s?|merged)(?![a-z])/g,
  ],
  // Followed by the end, a punctuation mark, a date or "on 2024-03-01".
  [
    'accepted',
    /^(?:decided|d[ée]cid[ée]e?s?)(?=[ \t]*(?:$|[.,;:([]|on\b|le\b|\d))/g,
  ],
]

// A keyword right after a negation does not give the status: "not accepted",
// "no longer accepted", "pas acceptée".
const NEGATION = /\b(?:not|never|no longer|non|pas|jamais)\s+$/
// The negation and its spaces sit in the few characters before the keyword:
// reading only those keeps the reading linear in the length of the text. A
// negation followed by more than about 30 spaces is no longer read.
const NEGATION_REACH = 40

/**
 * Reads the status of a decision from its raw text. The first keyword of the
 * text wins: "Accepted (proposed on 2026-01-02)" is accepted.
 */
export function normalizeStatus(
  raw: string | null | undefined
): DecisionStatus {
  const text = (raw ?? '').trim().toLowerCase()
  let best: { index: number; status: DecisionStatus } | null = null
  for (const [status, keyword] of STATUS_KEYWORDS) {
    const match = [...text.matchAll(keyword)].find(
      m =>
        !NEGATION.test(
          text.slice(Math.max(0, m.index - NEGATION_REACH), m.index)
        )
    )
    if (match && (best === null || match.index < best.index)) {
      best = { index: match.index, status }
    }
  }
  return best?.status ?? 'unknown'
}

/**
 * A decision is in force when its record has the status accepted. A proposed
 * decision binds nothing until a person accepts it, and neither does a
 * decision whose status is rejected or unknown.
 */
export function isInForce(status: DecisionStatus): boolean {
  return status === 'accepted'
}

/**
 * A superseded or deprecated decision was in force once and no longer is.
 * A proposed decision is not retired: it is not in force yet.
 */
export function isRetired(status: DecisionStatus): boolean {
  return status === 'superseded' || status === 'deprecated'
}

/**
 * A rejected, superseded or deprecated decision is out of force: it binds
 * nothing and it will not. A proposed decision may still be accepted, and a
 * decision without a known status is left to the person who reads it.
 */
export function isOutOfForce(status: DecisionStatus): boolean {
  return status === 'rejected' || isRetired(status)
}
