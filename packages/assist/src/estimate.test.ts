import {
  ASSIST_SCHEMA_VERSION,
  AssistSuggestionSchema,
  type ExtractRequest,
  type ExtractSuggestion,
  type DriftReport,
} from '@compadr/format'
import { verifySuggestion } from '@compadr/engine'
import { describe, expect, it } from 'vitest'
import { AssistServiceError, httpAssistEstimates } from './client.ts'
import { fakeAssistClient, fakeAssistEstimates } from './fake.ts'

const request: ExtractRequest = {
  kind: 'extract',
  schemaVersion: ASSIST_SCHEMA_VERSION,
  repository: { name: 'shop', commit: 'a'.repeat(40), adrDir: 'docs/adr' },
  document: {
    path: 'docs/design/Sync notes.md',
    title: 'Sync design',
    class: 'probable-decision',
    status: 'Approved',
  },
  part: { index: 1, of: 1 },
  sections: [
    {
      anchor: '_head',
      title: null,
      text: '# Sync design\n\nStatus: Approved\n',
    },
    { anchor: '1', title: '1. Purpose', text: '## 1. Purpose\n\nShort.\n' },
    {
      anchor: '2',
      title: '2. Queue',
      text: '## 2. Queue\n\nThe client must queue every write while it is offline, and it sends them in order.\n',
    },
  ],
  otherSections: [],
  citations: [],
  inventory: [],
  nextNumber: 1,
  knownFeatures: [],
}

function fetchAnswering(status: number, body: string, seen: Request[] = []) {
  return ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    seen.push(new Request(input, init))
    return Promise.resolve(new Response(body, { status }))
  }) as typeof globalThis.fetch
}

describe('httpAssistEstimates', () => {
  const estimate = { kind: 'extract', credits: 2, replay: false, remaining: 40 }

  it('posts the request to the estimate route of its kind', async () => {
    const seen: Request[] = []
    const client = httpAssistEstimates({
      url: 'https://assist.test/',
      token: 'secret',
      fetch: fetchAnswering(200, JSON.stringify(estimate), seen),
    })
    expect(await client.estimate(request)).toEqual(estimate)
    expect(seen.map(r => [r.method, r.url])).toEqual([
      ['POST', 'https://assist.test/v1/assist/extract/estimate'],
    ])
    expect(seen[0]!.headers.get('authorization')).toBe('Bearer secret')
    expect(await seen[0]!.json()).toEqual(request)
  })

  it('keeps the cost at most when the service gives it, and no other field', async () => {
    const client = httpAssistEstimates({
      url: 'https://assist.test',
      token: 'secret',
      fetch: fetchAnswering(
        200,
        JSON.stringify({
          ...estimate,
          sufficient: true,
          maxCredits: 5,
          formula: 'kept by the service',
        })
      ),
    })
    expect(await client.estimate(request)).toEqual({
      ...estimate,
      sufficient: true,
      maxCredits: 5,
    })
  })

  it('gives null for a service without the route', async () => {
    const client = httpAssistEstimates({
      url: 'https://assist.test',
      token: 'secret',
      fetch: fetchAnswering(404, 'Not found'),
    })
    expect(await client.estimate(request)).toBeNull()
  })

  it('refuses an estimate outside the contract, and an error of the service', async () => {
    for (const body of [
      'not json',
      JSON.stringify({ ...estimate, credits: 1.5 }),
      JSON.stringify({ ...estimate, maxCredits: '5' }),
    ]) {
      await expect(
        httpAssistEstimates({
          url: 'https://assist.test',
          token: 'secret',
          fetch: fetchAnswering(200, body),
        }).estimate(request)
      ).rejects.toThrow('does not follow the contract')
    }
    await expect(
      httpAssistEstimates({
        url: 'https://assist.test',
        token: 'secret',
        fetch: fetchAnswering(503, 'the estimate cannot be read now'),
      }).estimate(request)
    ).rejects.toBeInstanceOf(AssistServiceError)
  })

  it('names the repository to the hosted service', async () => {
    const seen: Request[] = []
    await httpAssistEstimates({
      url: 'https://assist.test',
      token: 'secret',
      hosted: { repository: 'acme/shop' },
      fetch: fetchAnswering(200, JSON.stringify(estimate), seen),
    }).estimate(request)
    expect(seen[0]!.headers.get('compadr-repository')).toBe('acme/shop')
  })
})

describe('the fake clients, for an extraction', () => {
  it('proposes one decision for each section that has a text of its own', async () => {
    const suggestion = (await fakeAssistClient().suggest(
      request
    )) as ExtractSuggestion
    expect(AssistSuggestionSchema.parse(suggestion)).toEqual(suggestion)
    expect(suggestion.decisions).toEqual([
      {
        title: 'Queue',
        rule: 'The client must queue every write while it is offline, and it sends them in',
        section: '2',
        quote:
          'The client must queue every write while it is offline, and it sends them in',
        sourceStatus: 'Approved',
        feature: 'sync-notes',
        relations: [],
        decision:
          'The client must queue every write while it is offline, and it sends them in',
      },
    ])
    expect(suggestion.skipped.map(entry => entry.section)).toEqual([
      '_head',
      '1',
    ])
    // The answer passes the guard, which reads no decision of the report.
    const report = { decisions: [] } as unknown as DriftReport
    expect(verifySuggestion(request, suggestion, report)).toEqual({
      ok: true,
      problems: [],
    })
  })

  it('gives the same estimate for every request', async () => {
    expect(await fakeAssistEstimates().estimate(request)).toEqual({
      kind: 'extract',
      credits: 1,
      replay: false,
      remaining: null,
    })
    expect(
      await fakeAssistEstimates({
        credits: 2,
        maxCredits: 4,
        remaining: 30,
      }).estimate(request)
    ).toEqual({
      kind: 'extract',
      credits: 2,
      replay: false,
      remaining: 30,
      maxCredits: 4,
    })
  })
})
