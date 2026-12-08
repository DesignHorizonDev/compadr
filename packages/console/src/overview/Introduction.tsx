import { useId, useState } from 'react'

/** The key under which the browser keeps that the introduction is closed. */
export const INTRODUCTION_KEY = 'compadr.overview.introduction'

/** The storage of the browser, or null when the page cannot use it. */
function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    // A browser that blocks the storage throws on access.
    return null
  }
}

function readClosed(): boolean {
  try {
    return storage()?.getItem(INTRODUCTION_KEY) === 'closed'
  } catch {
    return false
  }
}

function writeClosed(closed: boolean): void {
  try {
    if (closed) storage()?.setItem(INTRODUCTION_KEY, 'closed')
    else storage()?.removeItem(INTRODUCTION_KEY)
  } catch {
    // The introduction then opens again on the next visit.
  }
}

/**
 * The terms that the Overview uses. A person closes the introduction, and the
 * browser keeps it closed until the person opens it again.
 */
export function Introduction() {
  const [closed, setClosed] = useState(readClosed)
  const titleId = useId()

  if (closed) {
    return (
      <p className="content-note">
        <button
          type="button"
          className="signal-title"
          onClick={() => {
            writeClosed(false)
            setClosed(false)
          }}
        >
          How Compadr reads your repositories
        </button>
      </p>
    )
  }
  return (
    <section className="notice" aria-labelledby={titleId}>
      <h2 className="section-title" id={titleId}>
        How Compadr reads your repositories
      </h2>
      <ul>
        <li>
          A decision is an architecture decision record (ADR) in the folder of
          the records. Compadr reads adr-tools, MADR and Log4brains records.
        </li>
        <li>
          A decision is in force when its status is accepted. A proposed
          decision waits for the team to accept it.
        </li>
        <li>
          A zone is a folder of code files. A zone is covered when the decisions
          in force cite enough of its files.
        </li>
        <li>
          A broken signal marks a decision that no longer matches the code, such
          as a cited path that no longer exists.
        </li>
        <li>
          A signal to review marks cited code that changed after its citation. A
          person checks that the decision still holds.
        </li>
        <li>
          The review order lists the changes that set the order of the reviews,
          without an alert.
        </li>
      </ul>
      <p>
        <button
          type="button"
          className="signal-title"
          onClick={() => {
            writeClosed(true)
            setClosed(true)
          }}
        >
          Close the introduction
        </button>
      </p>
    </section>
  )
}
