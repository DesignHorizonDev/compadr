import { createContext } from 'react'

/**
 * Whether the server said that it is a local console. The value stays false
 * until the server answers and in a portal: a text then names no machine,
 * since the drafts and the requests belong to the server.
 */
export const LocalConsoleContext = createContext(false)

/** Where a draft lives, as a text names it: "local draft" or "draft". */
export function draftNoun(local: boolean): string {
  return local ? 'local draft' : 'draft'
}

/**
 * The sentence that says where a text goes when a person asks the assist
 * service. A local console sends it from the machine of the person. A
 * portal sends it from its server.
 */
export function sentToAssist(subject: string, local: boolean): string {
  return local
    ? `${subject} leaves the machine.`
    : `${subject} is sent to the assist service.`
}
