// `compadr portal`: shows the address of the hosted portal and opens it in
// the browser. The command line sends nothing over the network for it: it
// prints a fixed address and asks the operating system to open it.
import { spawn } from 'node:child_process'
import type { About } from '@compadr/engine/about'

/** Page of the hosted service that finds the portal of a team. */
export const PORTAL_URL = 'https://app.compadr.io/portal'
/** Page of the hosted service that starts the trial of Pro. */
export const TRIAL_URL = 'https://app.compadr.io/'

/** One line that `compadr console` prints when it starts, on a terminal. */
export const PORTAL_HINT =
  'Share these decisions with your team in a hosted portal: npx compadr portal'

/** Opens an address in the browser, then whether a program started. */
export type UrlOpener = (url: string) => Promise<boolean>

/** Program and arguments that open an address on this platform. */
export function openerCommand(
  platform: NodeJS.Platform,
  url: string
): [string, string[]] {
  if (platform === 'darwin') return ['open', [url]]
  if (platform === 'win32') return ['explorer.exe', [url]]
  return ['xdg-open', [url]]
}

export const openUrl: UrlOpener = url =>
  new Promise(done => {
    const [program, args] = openerCommand(process.platform, url)
    const child = spawn(program, args, { stdio: 'ignore', detached: true })
    child.once('error', () => done(false))
    child.once('spawn', () => {
      child.unref()
      done(true)
    })
  })

type Env = Record<string, string | undefined>

/** A variable that is set, other than to "0" or "false". */
export function isOn(value: string | undefined): boolean {
  return (
    value !== undefined &&
    value !== '' &&
    value !== '0' &&
    value.toLowerCase() !== 'false'
  )
}

/**
 * Whether a browser can open on the screen of the person who runs the
 * command: not in CI, not over SSH, and on Linux only with a display.
 */
export function canOpenBrowser(
  env: Env,
  platform: NodeJS.Platform,
  interactive: boolean
): boolean {
  if (!interactive || isOn(env.CI)) return false
  if (env.SSH_CONNECTION || env.SSH_TTY) return false
  if (platform === 'darwin' || platform === 'win32') return true
  return Boolean(env.DISPLAY || env.WAYLAND_DISPLAY)
}

/** Whether the arguments ask a program for a JSON output. */
function asksForJson(args: readonly string[]): boolean {
  return args.some(
    (arg, index) =>
      arg === '--json' ||
      arg === '--format=json' ||
      (arg === '--format' && args[index + 1] === 'json')
  )
}

/**
 * Whether `compadr console` prints the line about the hosted portal: only
 * on a terminal, never in CI, never with a JSON output, never with
 * COMPADR_NO_HINTS, and never for the help or the version.
 */
export function showsPortalHint(
  args: readonly string[],
  env: Env,
  interactive: boolean
): boolean {
  if (!interactive || isOn(env.CI) || isOn(env.COMPADR_NO_HINTS)) return false
  if (asksForJson(args)) return false
  return !args.some(arg => ['-h', '--help', '-v', '--version'].includes(arg))
}

/**
 * The lines of `compadr portal --about`: each mode with its command, its
 * sentence and its facts, then the links. The text comes from the engine,
 * as on the page "Local and hosted" of the console.
 */
export function aboutLines(about: About): string[] {
  const lines = [about.title]
  for (const mode of about.modes) {
    lines.push('', `${mode.name}: ${mode.command}`, `  ${mode.summary}`)
    for (const feature of mode.features) lines.push(`  - ${feature}`)
  }
  lines.push('', 'Links:')
  for (const link of about.links) lines.push(`  ${link.label}: ${link.target}`)
  return lines
}
