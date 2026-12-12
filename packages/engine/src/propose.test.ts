import { describe, expect, it } from 'vitest'
import type { DraftSuggestion, DriftReport } from '@compadr/format'
import { closeDecisions, draftDecision, proposalOfDraft } from './propose.ts'

const decision = (
  number: number,
  title: string,
  status: string,
  rule: string | null
) => ({
  number,
  title,
  status,
  file: `docs/adr/${String(number).padStart(4, '0')}-x.md`,
  rule: rule === null ? null : { text: rule, source: 'declared' },
})

const REPORT = {
  repository: { name: 'r', ref: 'main', commit: 'c', adrDir: 'docs/adr' },
  decisions: [
    decision(
      8,
      'Jetons de partage',
      'accepted',
      'Un jeton de partage est haché en SHA-256 avant le stockage.'
    ),
    decision(9, 'Ancien partage', 'superseded', null),
    decision(10, 'Admins', 'accepted', null),
  ],
  features: [
    {
      id: 'partage',
      label: 'Partage',
      main: 8,
      source: 'declared',
      decisions: [8, 9],
    },
  ],
} as unknown as DriftReport

const FRENCH = [
  '# ADR 0010 — Admins',
  '',
  '- **Statut** : acceptée',
  '- **Date** : 2026-09-22',
  '',
  '## Contexte',
  '',
].join('\n')

describe('draftDecision with amendments and replacements', () => {
  it('writes one line per relation, in the language of the records', () => {
    const draft = draftDecision(
      REPORT,
      { title: 'Durée des jetons', amends: [8], supersedes: [9, 8] },
      FRENCH,
      '2026-11-18'
    )
    const header = draft.content.split('## Contexte')[0]!
    expect(header).toContain("- Complète l'ADR 0008.\n- Remplace l'ADR 0009.")
    // A decision both amended and replaced is written once, as amended.
    expect(header.match(/0008/g)).toHaveLength(1)
    // The decisions changed belong to one feature: the record joins it.
    expect(draft.content).toContain('  feature: partage\n')
    expect(draft.content).not.toContain('parent:')
    expect(draft.notes).not.toContain('ADR 0008 is not in the repository.')
  })

  it('leaves out a feature that Compadr only proposes', () => {
    const inferred = {
      ...REPORT,
      features: [{ ...REPORT.features![0]!, source: 'proposed' }],
    } as unknown as DriftReport
    const draft = draftDecision(
      inferred,
      { title: 'Durée des jetons', amends: [8] },
      FRENCH,
      '2026-11-18'
    )
    expect(draft.content).not.toContain('feature:')
  })

  it.each(['rejected', 'superseded', 'deprecated'] as const)(
    'keeps a relation to a %s decision, with a note that gives its status',
    status => {
      const report = {
        ...REPORT,
        decisions: [
          ...REPORT.decisions.filter(d => d.number !== 9),
          decision(9, 'Ancien partage', status, null),
          decision(11, 'Jetons courts', status, null),
        ],
      } as unknown as DriftReport
      const draft = draftDecision(
        report,
        { title: 'Durée des jetons', amends: [8, 11], supersedes: [9] },
        null,
        '2026-11-18'
      )
      expect(draft.content).toContain(
        'Amends ADR 0008.\nAmends ADR 0011.\nSupersedes ADR 0009.'
      )
      expect(draft.notes.filter(note => /is (rej|sup|dep)/.test(note))).toEqual(
        [
          `ADR 0011 is ${status}: check the line "Amends ADR 0011." before the draft is published.`,
          `ADR 0009 is ${status}: check the line "Supersedes ADR 0009." before the draft is published.`,
        ]
      )
    }
  )

  it('gives the note for the parent, and none for a proposed or unknown decision', () => {
    const report = {
      ...REPORT,
      decisions: [
        ...REPORT.decisions,
        decision(11, 'Jetons courts', 'proposed', null),
        decision(12, 'Jetons longs', 'unknown', null),
      ],
    } as unknown as DriftReport
    const draft = draftDecision(
      report,
      { title: 'Durée des jetons', parent: 9, amends: [11, 12] },
      FRENCH,
      '2026-11-18'
    )
    expect(draft.notes.filter(note => note.includes('check the line'))).toEqual(
      [
        'ADR 0009 is superseded: check the line "Complète l\'ADR 0009." before the draft is published.',
      ]
    )
  })

  it('names a relation to a decision that does not exist', () => {
    const draft = draftDecision(
      REPORT,
      { title: 'X', supersedes: [42] },
      null,
      '2026-11-18'
    )
    expect(draft.content).toContain('Supersedes ADR 0042.')
    expect(draft.notes).toContain('ADR 0042 is not in the repository.')
  })
})

describe('proposalOfDraft', () => {
  it('turns each section of the decision into a subsection', () => {
    const proposal = proposalOfDraft({
      title: 'T',
      rule: 'R',
      context: 'C',
      decision: [
        { heading: ' First rule ', text: 'One.\n' },
        { heading: 'Second rule', text: 'Two.' },
      ],
      consequences: 'Q',
      amends: [1],
      supersedes: [],
    } as unknown as DraftSuggestion)
    expect(proposal.decision).toBe(
      '### First rule\n\nOne.\n\n### Second rule\n\nTwo.'
    )
    expect(proposal.amends).toEqual([1])
  })
})

describe('closeDecisions', () => {
  it('finds a decision in force with the same subject', () => {
    const close = closeDecisions(REPORT, {
      title: 'Hachage des jetons de partage',
      rule: 'Les jetons de partage sont hachés en SHA-256.',
    })
    expect(close.map(c => c.number)).toEqual([8])
    expect(close[0]!.shared).toEqual(
      expect.arrayContaining(['jeton', 'partage', 'hache'])
    )
  })

  it('leaves out the decisions that the proposal names, and other subjects', () => {
    expect(
      closeDecisions(REPORT, {
        title: 'Hachage des jetons de partage',
        rule: 'Les jetons de partage sont hachés en SHA-256.',
        amends: [8],
      })
    ).toEqual([])
    expect(
      closeDecisions(REPORT, {
        title: 'Isolation des transactions',
        rule: 'Une transaction de paiement lit en READ COMMITTED.',
      })
    ).toEqual([])
  })

  it.each(['superseded', 'deprecated', 'rejected'] as const)(
    'never counts a %s decision: a person does not amend it',
    status => {
      const report = {
        ...REPORT,
        decisions: [decision(9, 'Jetons de partage hachés', status, null)],
      } as unknown as DriftReport
      expect(
        closeDecisions(report, {
          title: 'Jetons de partage hachés',
          rule: 'Les jetons de partage sont hachés.',
        })
      ).toEqual([])
    }
  )

  it.each(['proposed', 'unknown'] as const)(
    'counts a %s decision with the same subject',
    status => {
      const report = {
        ...REPORT,
        decisions: [decision(9, 'Jetons de partage hachés', status, null)],
      } as unknown as DriftReport
      expect(
        closeDecisions(report, {
          title: 'Jetons de partage hachés',
          rule: 'Les jetons de partage sont hachés.',
        }).map(c => c.number)
      ).toEqual([9])
    }
  )
})
