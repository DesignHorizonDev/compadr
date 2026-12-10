// What `compadr` prints without a command. On a terminal, it shows a menu
// of numbered choices for the current folder and runs the chosen command.
// Elsewhere, it prints the same choices as static text, one command per
// line, and asks nothing. Each choice runs the command that a person would
// type: the menu adds and removes nothing. The choice of the coding agent
// only explains how to declare `compadr mcp`, since its server reads the
// standard input of the agent, not of a person.
import { createInterface } from 'node:readline'
import type { Readable } from 'node:stream'
import { shellArgument } from './first-steps.ts'

/** One choice of the menu, with the command that it runs. */
export interface MenuChoice {
  label: string
  /** The arguments of the command line, without `compadr`. */
  argv: readonly string[]
  /** True when the menu explains the command instead of running it. */
  explainsOnly?: boolean
}

const INVENTORY: MenuChoice = {
  label: 'List the documents that look like decisions',
  argv: ['inventory', '.'],
}
const INIT: MenuChoice = {
  label: 'Write the first decision record',
  argv: ['init', '.'],
}
const COVERAGE: MenuChoice = {
  label: 'Show the zones of the code that the decisions reach',
  argv: ['coverage', '.'],
}

/**
 * The choices of the menu. When the folder holds decision records, the
 * coverage replaces the inventory and the first record.
 */
export function menuChoices(hasRecords = false): readonly MenuChoice[] {
  return [
    { label: 'Show the next steps of this folder', argv: ['next', '.'] },
    { label: 'Open the console on this folder', argv: ['console', '.'] },
    ...(hasRecords ? [COVERAGE] : [INVENTORY, INIT]),
    { label: 'Run the check of the CI', argv: ['check', '.'] },
    {
      label: 'Connect a coding agent to the decisions',
      argv: ['mcp', '.'],
      explainsOnly: true,
    },
    {
      label: 'Read what the hosted portal adds',
      argv: ['portal', '--about'],
    },
  ]
}

/** The choices of a folder without decision records. */
export const MENU_CHOICES = menuChoices()

/** The address of the section of the reference on the MCP server. */
export const MCP_REFERENCE =
  'https://github.com/DesignHorizonDev/compadr/blob/main/docs/reference.md#mcp-server-for-coding-agents'

/** What the menu prints for the choice of the coding agent. */
export function mcpGuideLines(repository: string): string[] {
  return [
    'compadr mcp serves the decisions to a coding agent over its standard input and output. The agent starts the server itself.',
    'To connect an agent, declare this command as an MCP server in its settings:',
    `  npx compadr mcp ${shellArgument(repository)}`,
    `The reference describes the tools of the server: ${MCP_REFERENCE}`,
  ]
}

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
export function menuLines(
  nextStep: string | null,
  choices: readonly MenuChoice[] = MENU_CHOICES
): string[] {
  const quit = choices.length + 1
  return [
    TITLE,
    ...(nextStep === null ? [] : ['', `Next step: ${nextStep}`]),
    '',
    ...choices.map((c, i) => `  ${i + 1}. ${c.label} (${commandOf(c)})`),
    `  ${quit}. Quit`,
    '',
    HELP,
  ]
}

/**
 * The choice of one answer: a choice, 'quit', or null for an answer that
 * the menu does not know.
 */
export function readChoice(
  answer: string,
  choices: readonly MenuChoice[] = MENU_CHOICES
): MenuChoice | 'quit' | null {
  const text = answer.trim().toLowerCase()
  if (text === 'q' || text === 'quit') return 'quit'
  if (!/^\d+$/.test(text)) return null
  const n = Number(text)
  if (n === choices.length + 1) return 'quit'
  return choices[n - 1] ?? null
}

export interface MenuIo {
  input: Readable
  out: (line: string) => void
  err: (line: string) => void
}

/**
 * Asks for a choice until the answer is valid. The end of the input quits.
 * The interface closes before the function returns, which pauses the input:
 * no command that the menu runs reads the standard input.
 */
export async function askChoice(
  io: MenuIo,
  nextStep: string | null,
  choices: readonly MenuChoice[] = MENU_CHOICES
): Promise<MenuChoice | 'quit'> {
  for (const line of menuLines(nextStep, choices)) io.out(line)
  const quit = choices.length + 1
  const rl = createInterface({ input: io.input, terminal: false })
  const lines = rl[Symbol.asyncIterator]()
  try {
    for (;;) {
      io.out(`Choose a number from 1 to ${quit}:`)
      const next = await lines.next()
      if (next.done === true) return 'quit'
      const choice = readChoice(next.value, choices)
      if (choice !== null) return choice
      io.err(`compadr: "${next.value.trim()}" is not a choice of the menu.`)
    }
  } finally {
    rl.close()
  }
}
