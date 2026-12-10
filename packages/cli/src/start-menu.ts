// What `compadr` prints without a command. On a terminal, it shows a menu
// of numbered choices for the current folder and runs the chosen command.
// Elsewhere, it prints the same choices as static text, one command per
// line, and asks nothing. Each choice runs the command that a person would
// type: the menu adds and removes nothing.
import { createInterface } from 'node:readline'
import type { Readable } from 'node:stream'

/** One choice of the menu, with the command that it runs. */
export interface MenuChoice {
  label: string
  /** The arguments of the command line, without `compadr`. */
  argv: readonly string[]
}

export const MENU_CHOICES: readonly MenuChoice[] = [
  { label: 'Show the next steps of this folder', argv: ['next', '.'] },
  { label: 'Open the console on this folder', argv: ['console', '.'] },
  { label: 'Write the first decision record', argv: ['init', '.'] },
  { label: 'Run the check of the CI', argv: ['check', '.'] },
  { label: 'Serve the decisions to a coding agent', argv: ['mcp', '.'] },
  {
    label: 'Read what the hosted portal adds',
    argv: ['portal', '--about'],
  },
]

const TITLE =
  'Compadr compares the decision records of a repository with its code.'
const HELP = 'compadr --help lists every command.'

/** The command of a choice, as a person types it. */
export function commandOf(choice: MenuChoice): string {
  return ['compadr', ...choice.argv].join(' ')
}

/** The text of `compadr` without a terminal: one command per line. */
export function staticMenuLines(): string[] {
  const width = Math.max(...MENU_CHOICES.map(c => commandOf(c).length))
  return [
    TITLE,
    '',
    'Commands for the current folder:',
    ...MENU_CHOICES.map(c => `  ${commandOf(c).padEnd(width)}  ${c.label}`),
    '',
    HELP,
  ]
}

/** The text of the menu on a terminal, before the question. */
export function menuLines(nextStep: string | null): string[] {
  const quit = MENU_CHOICES.length + 1
  return [
    TITLE,
    ...(nextStep === null ? [] : ['', `Next step: ${nextStep}`]),
    '',
    ...MENU_CHOICES.map((c, i) => `  ${i + 1}. ${c.label} (${commandOf(c)})`),
    `  ${quit}. Quit`,
    '',
    HELP,
  ]
}

/**
 * The choice of one answer: a choice, 'quit', or null for an answer that
 * the menu does not know.
 */
export function readChoice(answer: string): MenuChoice | 'quit' | null {
  const text = answer.trim().toLowerCase()
  if (text === 'q' || text === 'quit') return 'quit'
  if (!/^\d+$/.test(text)) return null
  const n = Number(text)
  if (n === MENU_CHOICES.length + 1) return 'quit'
  return MENU_CHOICES[n - 1] ?? null
}

export interface MenuIo {
  input: Readable
  out: (line: string) => void
  err: (line: string) => void
}

/**
 * Asks for a choice until the answer is valid. The end of the input quits.
 * The interface closes before the function returns, so that the chosen
 * command reads the standard input alone (`compadr mcp` does).
 */
export async function askChoice(
  io: MenuIo,
  nextStep: string | null
): Promise<MenuChoice | 'quit'> {
  for (const line of menuLines(nextStep)) io.out(line)
  const quit = MENU_CHOICES.length + 1
  const rl = createInterface({ input: io.input, terminal: false })
  const lines = rl[Symbol.asyncIterator]()
  try {
    for (;;) {
      io.out(`Choose a number from 1 to ${quit}:`)
      const next = await lines.next()
      if (next.done === true) return 'quit'
      const choice = readChoice(next.value)
      if (choice !== null) return choice
      io.err(`compadr: "${next.value.trim()}" is not a choice of the menu.`)
    }
  } finally {
    rl.close()
  }
}
