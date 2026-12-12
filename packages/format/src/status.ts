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

// Some repositories write the progress of the work in place of the status.
// "Implemented", "Partially implemented" and "Implementing" count as
// accepted: the decision is taken and the code follows it. "Implementable"
// and "Implementation" give no status. "In review" and "On hold" count as
// proposed. "Withdrawn", "Abandoned" and "Declined" count as rejected: the
// decision never came into force. "Reverted" counts as deprecated: the
// decision was in force and no longer is. These words give the status only
// when the text holds no keyword of a status: "Implemented. Superseded by
// ADR-0013" is superseded, and "Accepted, then reverted" is accepted.
const PROGRESS_KEYWORDS: readonly [DecisionStatus, RegExp][] = [
  ['deprecated', /(?<![a-z])reverted(?![a-z])/g],
  ['rejected', /(?<![a-z])(?:withdrawn|abandoned|declined)(?![a-z])/g],
  ['proposed', /(?<![a-z])(?:in review|on hold)(?![a-z])/g],
  ['accepted', /(?<![a-z])(?:implemented|implementing)(?![a-z])/g],
]

// A keyword right after a negation does not give the status: "not accepted",
// "no longer accepted", "not yet implemented", "pas acceptée".
const NEGATION =
  /\b(?:not|never|no longer|non|pas|jamais)(?:\s+(?:yet|encore))?\s+$/
// The negation and its spaces sit in the few characters before the keyword:
// reading only those keeps the reading linear in the length of the text. A
// negation followed by more than about 30 spaces is no longer read.
const NEGATION_REACH = 40

/**
 * The first keyword of a status that no negation precedes, and its place.
 * Without one, the first word that gives the progress of the work.
 */
function firstKeyword(
  text: string
): { index: number; status: DecisionStatus } | null {
  return firstOf(STATUS_KEYWORDS, text) ?? firstOf(PROGRESS_KEYWORDS, text)
}

function firstOf(
  keywords: readonly [DecisionStatus, RegExp][],
  text: string
): { index: number; status: DecisionStatus } | null {
  let best: { index: number; status: DecisionStatus } | null = null
  for (const [status, keyword] of keywords) {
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
  return best
}

/**
 * Reads the status of a decision from its raw text. The first keyword of the
 * text wins: "Accepted (proposed on 2026-01-02)" is accepted.
 */
export function normalizeStatus(
  raw: string | null | undefined
): DecisionStatus {
  return firstKeyword((raw ?? '').trim().toLowerCase())?.status ?? 'unknown'
}

// A sentence that refuses the decision: "The team decided not to move forward
// with this change", "We decided against it", "Nous avons décidé de ne pas
// retenir cette option". Each alternative starts with a fixed word.
const REFUSAL =
  /\bdecided (?:not to|against)\b|\b(?:will not|won't|not to|did not|didn't) (?:move|go|proceed) (?:forward|ahead)\b|d[ée]cid[ée]e?s? de ne pas\b/
// A status section is read on its first paragraph, up to this length.
const PROSE_REACH = 2_000

/**
 * Reads the status that the first paragraph of a `## Status` section gives.
 * The first keyword of its first line wins, as in `normalizeStatus`. A
 * sentence that refuses the decision gives rejected, when it comes before
 * that keyword or when the line holds none: "The team decided not to accept
 * this proposal" is rejected.
 */
export function normalizeStatusParagraph(
  firstLine: string,
  paragraph: string
): DecisionStatus {
  const keyword = firstKeyword(firstLine.trim().toLowerCase())
  const refusal = REFUSAL.exec(
    paragraph.trim().toLowerCase().slice(0, PROSE_REACH)
  )
  if (refusal !== null && (keyword === null || refusal.index < keyword.index)) {
    return 'rejected'
  }
  return keyword?.status ?? 'unknown'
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
