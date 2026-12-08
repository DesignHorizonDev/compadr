import { createContext, useContext, type ReactNode } from 'react'
import { COMMAND_KINDS, type CommandKind } from '../capabilities.ts'

/**
 * The kinds of local commands that the pages show. Without a provider, as on
 * a server older than the capabilities, every kind shows.
 */
export const LocalCommandsContext = createContext<ReadonlySet<CommandKind>>(
  new Set(COMMAND_KINDS)
)

/** Whether the pages show the local commands of a kind. */
export function useLocalCommand(kind: CommandKind): boolean {
  return useContext(LocalCommandsContext).has(kind)
}

/**
 * A command that the person runs on their own computer, with the text that
 * introduces it. Nothing shows when the server leaves out its kind.
 */
export function LocalCommand({
  kind,
  command,
  children,
}: {
  kind: CommandKind
  /** The command, as a text or as the element that holds it. */
  command: ReactNode
  /** What comes before the command, such as a hint that introduces it. */
  children?: ReactNode
}) {
  if (!useLocalCommand(kind)) return null
  return (
    <>
      {children}
      <pre className="code-block">{command}</pre>
    </>
  )
}
