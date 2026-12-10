import { describe, expect, it } from 'vitest'
import type { DriftReport } from '@compadr/format'
import { formatCoverage } from './coverage-command.ts'
import { recordName } from './record-name.ts'

describe('recordName', () => {
  it('names a numbered record by its number', () => {
    expect(recordName({ number: 12 })).toBe('ADR 0012')
    expect(recordName({ number: 12 }, true)).toBe("l'ADR 0012")
  })

  it('names a record named by its date by its file name', () => {
    const record = { number: 3, name: '20200924-use-markdown' }
    expect(recordName(record)).toBe('20200924-use-markdown')
    expect(recordName(record, true)).toBe('20200924-use-markdown')
  })
})

describe('the label of a dated record in the coverage', () => {
  it('names the record by its date', () => {
    const report = {
      repository: { name: 'r', commit: 'c0ffee00' },
      decisions: [{ number: 1, name: '20200924-use-markdown' }],
      zones: [
        {
          path: 'server',
          own: false,
          files: 2,
          linkedFiles: 1,
          crossChecked: 0,
          coverage: 'partial',
          decisions: [{ number: 1, weight: 1 }],
          folderCited: [],
        },
      ],
    } as unknown as DriftReport
    expect(formatCoverage(report).join('\n')).toContain('2020-09-24')
    expect(formatCoverage(report).join('\n')).not.toContain('ADR-0001')
  })
})
