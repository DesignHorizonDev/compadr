// The rule that reads a switch of the environment, shared by the command line
// and the console server so that one value gives one reading everywhere.

export type Env = Record<string, string | undefined>

/** A variable that is set, other than to "0" or "false". */
export function isOn(value: string | undefined): boolean {
  return (
    value !== undefined &&
    value !== '' &&
    value !== '0' &&
    value.toLowerCase() !== 'false'
  )
}

/** Whether `COMPADR_NO_HINTS` hides the mentions of the hosted portal. */
export function hintsHidden(env: Env): boolean {
  return isOn(env.COMPADR_NO_HINTS)
}
