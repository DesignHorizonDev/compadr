import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AssistRefusedError,
  ESTIMATE_API,
  assistAvailability,
  fetchEstimate,
  httpDraftDecisionSource,
  httpPlainSource,
  type AssistEstimate,
  type DraftDecisionSource,
  type PlainSource,
} from './assist.ts'
import { PlainSection } from './decisions/PlainSection.tsx'
import { DraftDecisionCell } from './review/DraftDecisionCell.tsx'

afterEach(cleanup)

const estimate = (values: Partial<AssistEstimate> = {}): AssistEstimate => ({
  kind: 'plain',
  credits: 2,
  replay: false,
  remaining: 7,
  ...values,
})

function answering(status: number, body: unknown) {
  const asked: { url: string; init?: RequestInit }[] = []
  const fetch = (url: string | URL | Request, init?: RequestInit) => {
    asked.push({ url: url as string, init })
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      })
    )
  }
  return { asked, fetch }
}

describe('fetchEstimate', () => {
  it('posts the report and the decision, and gives the answer of the server', async () => {
    const { asked, fetch } = answering(200, estimate())
    expect(
      await fetchEstimate('plain', { report: 'shop', decision: 4 }, fetch)
    ).toEqual(estimate())
    expect(asked[0]!.url).toBe(`${ESTIMATE_API}/plain`)
    expect(asked[0]!.init?.method).toBe('POST')
    expect(JSON.parse(asked[0]!.init?.body as string)).toEqual({
      report: 'shop',
      decision: 4,
    })
  })

  it('gives null when the server cannot tell or answers something else', async () => {
    expect(
      await fetchEstimate('draft', { report: 'shop' }, answering(404, {}).fetch)
    ).toBeNull()
    expect(
      await fetchEstimate(
        'draft',
        { report: 'shop' },
        answering(200, { credits: 'two' }).fetch
      )
    ).toBeNull()
    const failing = () => Promise.reject(new Error('offline'))
    expect(await fetchEstimate('draft', { report: 'shop' }, failing)).toBeNull()
  })

  it('reads whether the credits cover the call, when the server tells', async () => {
    const told = estimate({ sufficient: false })
    expect(
      await fetchEstimate(
        'draft',
        { report: 'shop' },
        answering(200, told).fetch
      )
    ).toEqual(told)
    expect(
      await fetchEstimate(
        'draft',
        { report: 'shop' },
        answering(200, estimate()).fetch
      )
    ).not.toHaveProperty('sufficient')
    expect(
      await fetchEstimate(
        'draft',
        { report: 'shop' },
        answering(200, { ...estimate(), sufficient: 'no' }).fetch
      )
    ).toBeNull()
  })
})

describe('what the server offers', () => {
  it('says whether the server gives the cost of a call, when it tells', async () => {
    expect(
      await assistAvailability(
        answering(200, { plain: true, draft: true, estimates: false }).fetch
      )
    ).toEqual({ plain: true, draft: true, estimates: false })
    // An older server does not tell.
    expect(
      await assistAvailability(
        answering(200, { plain: true, draft: true }).fetch
      )
    ).toEqual({ plain: true, draft: true })
  })
})

describe('a call that the service refuses', () => {
  it('tells the refusal of a draft from a failure, with the wait', async () => {
    const refused = await httpDraftDecisionSource(
      answering(429, {
        error: 'ask again later',
        refusal: 'rate',
        retryAfter: 12,
      }).fetch
    )
      .draft('shop--feat')
      .catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(AssistRefusedError)
    expect(refused).toMatchObject({
      message: 'ask again later',
      refusal: 'rate',
      retryAfter: 12,
    })
    const failed = await httpDraftDecisionSource(
      answering(502, { error: 'the service answered 503' }).fetch
    )
      .draft('shop--feat')
      .catch((error: unknown) => error)
    expect(failed).not.toBeInstanceOf(AssistRefusedError)
    expect((failed as Error).message).toBe('the service answered 503')
  })

  it('tells the refusal of a plain version, and ignores an unknown kind', async () => {
    const refused = await httpPlainSource(
      answering(402, { error: 'the credits are used', refusal: 'cap' }).fetch
    )
      .read('shop', 1)
      .catch((error: unknown) => error)
    expect(refused).toMatchObject({ refusal: 'cap', retryAfter: null })
    const unknown = await httpPlainSource(
      answering(402, { error: 'no', refusal: 'other' }).fetch
    )
      .read('shop', 1)
      .catch((error: unknown) => error)
    expect(unknown).not.toBeInstanceOf(AssistRefusedError)
  })
})

const plainSource = (
  value: AssistEstimate | null | undefined
): PlainSource => ({
  available: () => Promise.resolve(true),
  cached: () => Promise.resolve(null),
  read: () => Promise.reject(new Error('not in this test')),
  ...(value === undefined ? {} : { estimate: () => Promise.resolve(value) }),
})

describe('the cost of a call on its button', () => {
  it('shows the credits and what is left, as the server gives them', async () => {
    render(
      <PlainSection source={plainSource(estimate())} id="shop" decision={4} />
    )
    expect(
      await screen.findByRole('button', {
        name: 'Read in plain language 2 credits',
      })
    ).toBeTruthy()
    expect(screen.getByText('7 credits left')).toBeTruthy()
  })

  it('says a kept answer costs nothing new, and shows no cap when there is none', async () => {
    render(
      <PlainSection
        source={plainSource(
          estimate({ credits: 0, replay: true, remaining: null })
        )}
        id="shop"
        decision={4}
      />
    )
    expect(
      await screen.findByRole('button', {
        name: 'Read in plain language already kept',
      })
    ).toBeTruthy()
    expect(screen.queryByText(/left$/)).toBeNull()
  })

  it('drops the cost shown when the estimate after a failed call gives none', async () => {
    const answers = [estimate(), null]
    const source: PlainSource = {
      ...plainSource(undefined),
      read: () => Promise.reject(new Error('The service is away')),
      estimate: () => Promise.resolve(answers.shift() ?? null),
    }
    const user = userEvent.setup()
    render(<PlainSection source={source} id="shop" decision={4} />)
    await user.click(
      await screen.findByRole('button', {
        name: 'Read in plain language 2 credits',
      })
    )
    expect(await screen.findByText(/The service is away/)).toBeTruthy()
    expect(
      await screen.findByRole('button', { name: 'Read in plain language' })
    ).toBeTruthy()
    expect(screen.queryByText('7 credits left')).toBeNull()
  })

  it('says that the cost is loading until the server answers', async () => {
    const source: PlainSource = {
      ...plainSource(undefined),
      estimate: () => new Promise(() => {}),
    }
    render(<PlainSection source={source} id="shop" decision={4} />)
    expect(
      await screen.findByRole('button', {
        name: 'Read in plain language loading the cost…',
      })
    ).toBeTruthy()
  })

  it('shows no cost when the server cannot tell', async () => {
    const { rerender } = render(
      <PlainSection source={plainSource(null)} id="shop" decision={4} />
    )
    expect(
      await screen.findByRole('button', { name: 'Read in plain language' })
    ).toBeTruthy()
    rerender(
      <PlainSection source={plainSource(undefined)} id="other" decision={4} />
    )
    expect(
      await screen.findByRole('button', { name: 'Read in plain language' })
    ).toBeTruthy()
  })

  it('shows the cost of a draft on the button of its branch', async () => {
    const asked: string[] = []
    const source: DraftDecisionSource = {
      available: () => Promise.resolve(true),
      cached: () => Promise.resolve(null),
      draft: () => Promise.reject(new Error('not in this test')),
      estimate: reportId => {
        asked.push(reportId)
        return Promise.resolve(estimate({ kind: 'draft', credits: 1 }))
      },
    }
    render(
      <DraftDecisionCell
        source={source}
        reportId="shop--feature"
        branch="feature"
      />
    )
    expect(
      await screen.findByRole('button', {
        name: 'Suggest a record from the change of feature, 1 credit',
      })
    ).toBeTruthy()
    expect(screen.getByText('7 credits left')).toBeTruthy()
    expect(asked).toEqual(['shop--feature'])
  })
})
