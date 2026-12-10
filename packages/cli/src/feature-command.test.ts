import { createDriftReport } from '@compadr/engine'
import { createFixtureRepo, type FixtureRepo } from '@compadr/engine/testing'
import { parseFeatureGlossary, type DriftReport } from '@compadr/format'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  buildFeatureCorrection,
  type FeatureCorrection,
} from './feature-command.ts'

vi.setConfig({ testTimeout: 20_000 })

let fixture: FixtureRepo
let report: DriftReport

beforeAll(async () => {
  fixture = createFixtureRepo([
    {
      date: '2026-01-10T09:00:00Z',
      files: {
        'docs/adr/0001-trash.md':
          '# ADR 0001 — Trash\n\n- **Status**: accepted\n\n## Decision\n\nA trash.\n',
        'docs/adr/0002-purge.md':
          '# ADR 0002 — Purge\n\n- **Status**: accepted\n\n## Decision\n\nA purge.\n',
        'docs/adr/features.yml':
          '# Ours\ntrash:\n  label: Trash\n  main: 1\n  decisions: [2]\n',
      },
    },
  ])
  report = await createDriftReport(fixture.path, { generatorVersion: '0.0.0' })
})
afterAll(() => fixture.remove())

const read = (file: string) =>
  Promise.resolve(fixture.git('show', `HEAD:${file}`))
const GLOSSARY = 'docs/adr/features.yml'
const TRASH: FeatureCorrection = {
  feature: 'trash',
  label: ' Trash and restore ',
  description: 'Deleted items go to a trash.',
  paths: ['src/trash/**', ' ', 'src/jobs/purge.ts', 'src/trash/** '],
  main: 2,
}

describe('buildFeatureCorrection', () => {
  it('corrects the entry of a declared feature, and no record', async () => {
    const correction = await buildFeatureCorrection(
      fixture.path,
      report,
      TRASH,
      read
    )
    expect(correction.title).toBe(
      'docs(adr): correct the feature Trash and restore'
    )
    expect(correction.branch).toMatch(/^compadr\/feature-trash-[0-9a-f]{8}$/)
    expect([...correction.files.keys()]).toEqual([GLOSSARY])
    const written = correction.files.get(GLOSSARY)!
    expect(written).toContain('# Ours')
    expect(parseFeatureGlossary(written).features).toEqual([
      {
        id: 'trash',
        label: 'Trash and restore',
        main: 2,
        description: 'Deleted items go to a trash.',
        paths: ['src/trash/**', 'src/jobs/purge.ts'],
        decisions: [{ number: 2 }],
      },
    ])
  })

  it('declares a proposed feature with its paths', async () => {
    const proposed: DriftReport = {
      ...report,
      features: [
        ...report.features!,
        {
          id: 'billing',
          label: 'billing',
          main: null,
          source: 'proposed',
          decisions: [],
          paths: ['packages/billing/**'],
        },
      ],
    }
    const correction = await buildFeatureCorrection(
      fixture.path,
      proposed,
      {
        feature: 'billing',
        label: 'Billing',
        description: '',
        paths: ['packages/billing/**'],
        main: null,
      },
      read
    )
    expect(correction.title).toBe('docs(adr): declare the feature Billing')
    expect(
      parseFeatureGlossary(correction.files.get(GLOSSARY)!).features[1]
    ).toEqual({
      id: 'billing',
      label: 'Billing',
      main: null,
      paths: ['packages/billing/**'],
    })
  })

  it('refuses an unknown feature, a wrong label, path or decision, and no change', async () => {
    const build = (change: Partial<FeatureCorrection>) =>
      buildFeatureCorrection(
        fixture.path,
        report,
        { ...TRASH, ...change },
        read
      )
    await expect(build({ feature: 'nothing' })).rejects.toThrow(
      'the report has no feature nothing'
    )
    await expect(build({ label: ' ' })).rejects.toThrow('the label is empty')
    await expect(build({ main: 7 })).rejects.toThrow(
      'ADR 7 is not a decision of the feature trash'
    )
    await expect(build({ label: 'Trash\nand more' })).rejects.toThrow(
      'the label holds a line break'
    )
    await expect(build({ paths: ['../outside'] })).rejects.toThrow('../outside')
    // The entry as it stands: nothing to commit.
    await expect(
      build({ label: 'Trash', description: '', paths: [], main: 1 })
    ).rejects.toThrow(
      'the entry trash of docs/adr/features.yml already reads so'
    )
  })

  it('refuses an entry that reads so in another form, and keeps the form of the keys it does not change', async () => {
    const flow =
      '# Ours\ntrash:\n  label: Trash\n  main: 1\n  paths: [src/trash/]\n'
    const readFlow = (file: string) =>
      file === GLOSSARY ? Promise.resolve(flow) : read(file)
    const same: FeatureCorrection = {
      feature: 'trash',
      label: 'Trash',
      description: '',
      paths: ['src/trash/'],
      main: 1,
    }
    await expect(
      buildFeatureCorrection(fixture.path, report, same, readFlow)
    ).rejects.toThrow(
      'the entry trash of docs/adr/features.yml already reads so'
    )
    const renamed = await buildFeatureCorrection(
      fixture.path,
      report,
      { ...same, label: 'Trash bin' },
      readFlow
    )
    expect(renamed.files.get(GLOSSARY)).toBe(
      '# Ours\ntrash:\n  label: Trash bin\n  main: 1\n  paths: [src/trash/]\n'
    )
  })
})
