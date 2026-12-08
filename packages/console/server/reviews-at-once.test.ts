// @vitest-environment node
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createFixtureRepo, type FixtureRepo } from '@compadr/engine/testing'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

/** The most `merge-base` commands that ran at the same time. */
const running = { now: 0, most: 0 }

vi.mock('@compadr/engine', async importOriginal => {
  const engine = await importOriginal<typeof import('@compadr/engine')>()
  return {
    ...engine,
    runGit: async (...args: Parameters<typeof engine.runGit>) => {
      if (args[1] !== 'merge-base') return engine.runGit(...args)
      running.most = Math.max(running.most, ++running.now)
      try {
        return await engine.runGit(...args)
      } finally {
        running.now--
      }
    },
  }
})

const { REVIEWS_AT_ONCE, findReviews } = await import('./reviews.ts')

let fixture: FixtureRepo
let main: string
const names = Array.from(
  { length: 12 },
  (_, index) => `feat/${String.fromCharCode(108 - index)}`
)

beforeAll(() => {
  fixture = createFixtureRepo([
    { date: '2026-01-10T09:00:00Z', files: { 'src/mail.ts': 'export {}\n' } },
  ])
  fixture.git('config', 'user.name', 'Compadr')
  fixture.git('config', 'user.email', 'fixture@example.com')
  main = fixture.git('rev-parse', 'HEAD').trim()
  for (const [index, name] of names.entries()) {
    fixture.git('checkout', '-q', '-b', name, 'main')
    writeFileSync(
      join(fixture.path, 'src/mail.ts'),
      `export const a = ${index}\n`
    )
    fixture.git('commit', '-q', '-am', name)
    fixture.git('checkout', '-q', 'main')
  }
})

afterAll(() => fixture.remove())

it('compares several branches with the base at once, and sorts them by name', async () => {
  const reviews = await findReviews(fixture.path, 'docs/adr', main)
  expect(reviews.map(review => review.branch.name)).toEqual([...names].sort())
  expect(running.most).toBeGreaterThan(1)
  expect(running.most).toBeLessThanOrEqual(REVIEWS_AT_ONCE)
})
