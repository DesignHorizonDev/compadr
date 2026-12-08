// The AI credits of the month by person, as the assist service counts them
// for the administrators of a portal.
import type { LoginCredits } from '../portal.ts'

/** The name of the line that holds the calls that named no person. */
export const NO_PERSON = 'No GitHub account (CI tokens and portal pages)'

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

/**
 * The credits by login that the usage holds, read with care: the console
 * trusts no shape. An entry without a login (a non-empty text, or null) or
 * without a count of credits is left out, as is a second entry for the same
 * login. The rows come the largest first, and the line without a person
 * comes last. A usage without the list gives null.
 */
export function readByLogin(value: unknown): LoginCredits[] | null {
  if (!Array.isArray(value)) return null
  const seen = new Set<string | null>()
  const rows = (value as unknown[]).flatMap(entry => {
    const { login, credits } = (entry ?? {}) as Record<string, unknown>
    const valid =
      login === null || (typeof login === 'string' && login.trim() !== '')
    if (!valid || !isCount(credits) || seen.has(login)) return []
    seen.add(login)
    return [{ login, credits }]
  })
  return rows.sort(
    (a, b) =>
      Number(a.login === null) - Number(b.login === null) ||
      b.credits - a.credits ||
      (a.login ?? '').localeCompare(b.login ?? '')
  )
}
