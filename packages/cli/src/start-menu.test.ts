import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { ABOUT } from '@compadr/engine/about'
import { createFixtureRepo, type FixtureRepo } from '@compadr/engine/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { main, type MainOptions } from './main.ts'
import { aboutLines } from './portal-command.ts'
import {
  commandOf,
  mcpGuideLines,
  MENU_CHOICES,
  menuChoices,
  readChoice,
  staticMenuLines,
} from './start-menu.ts'

// No test reads the hosts.json of the person who runs them.
const config = mkdtempSync(join(tmpdir(), 'compadr-menu-'))
const hostsFile = join(config, 'compadr', 'hosts.json')
afterAll(() => rmSync(config, { recursive: true, force: true }))

/** An input that gives these lines, then ends. */
function typed(...lines: string[]): Readable & { isTTY: boolean } {
  return Object.assign(Readable.from(lines.map(line => `${line}\n`)), {
    isTTY: true,
  })
}

async function run(argv: string[], options: MainOptions) {
  const out: string[] = []
  const err: string[] = []
  const code = await main(
    argv,
    { out: line => out.push(line), err: line => err.push(line) },
    { hostsFile, env: {}, ...options }
  )
  return { code, out, err }
}

/** Runs `compadr` on a terminal whose input gives these lines. */
function menu(lines: string[], options: MainOptions = {}) {
  return run([], {
    interactive: () => true,
    stdin: typed(...lines),
    ...options,
  })
}

const QUIT = String(MENU_CHOICES.length + 1)
/** The last choice of the menu of a folder that holds records. */
const QUIT_WITH_RECORDS = String(menuChoices(true).length + 1)

describe('the choices of the menu', () => {
  it('lists the commands in the order of the work', () => {
    expect(MENU_CHOICES.map(commandOf)).toEqual([
      'compadr next .',
      'compadr console .',
      'compadr inventory .',
      'compadr init .',
      'compadr check .',
      'compadr mcp .',
      'compadr portal --about',
    ])
  })

  it('offers the coverage instead of the inventory and the first record when the folder holds records', () => {
    expect(menuChoices(true).map(commandOf)).toEqual([
      'compadr next .',
      'compadr console .',
      'compadr coverage .',
      'compadr check .',
      'compadr mcp .',
      'compadr portal --about',
    ])
    expect(
      menuChoices(true)
        .filter(c => c.explainsOnly)
        .map(commandOf)
    ).toEqual(['compadr mcp .'])
  })

  it('reads each number as its choice, and the last one as quit', () => {
    MENU_CHOICES.forEach((choice, i) => {
      expect(readChoice(` ${i + 1} `)).toBe(choice)
    })
    expect(readChoice(QUIT)).toBe('quit')
    expect(readChoice('q')).toBe('quit')
    for (const answer of ['', '0', '9', '1.5', 'next', '-1']) {
      expect(readChoice(answer)).toBeNull()
    }
  })
})

describe('compadr without a command, without a terminal', () => {
  it('prints the choices as static text and exits with 0', async () => {
    const { code, out, err } = await run([], { interactive: () => false })
    expect(code).toBe(0)
    expect(out).toEqual(staticMenuLines())
    expect(err).toEqual([])
    for (const choice of MENU_CHOICES) {
      expect(out.some(line => line.includes(commandOf(choice)))).toBe(true)
    }
  })

  it('asks nothing when the input is not a terminal', async () => {
    const stdin = Object.assign(Readable.from(['1\n']), { isTTY: false })
    const { code, out } = await run([], { interactive: () => true, stdin })
    expect(code).toBe(0)
    expect(out).toEqual(staticMenuLines())
  })

  it('asks nothing in CI', async () => {
    const { code, out } = await run([], {
      interactive: () => true,
      stdin: typed('1'),
      env: { CI: 'true' },
    })
    expect(code).toBe(0)
    expect(out).toEqual(staticMenuLines())
  })

  it('keeps the list of every command in --help', async () => {
    const { code, out } = await run(['--help'], { interactive: () => true })
    expect(code).toBe(0)
    expect(out.join('\n')).toMatch(/^Usage: compadr <command>/)
    expect(out.join('\n')).toContain('mark-checked <repository>')
  })
})

describe('compadr without a command, on a terminal', () => {
  const QUIT = QUIT_WITH_RECORDS
  inRepository({
    'docs/adr/0001-queue.md':
      '# 1. Keep the jobs in a queue\n\n## Status\n\nAccepted\n',
    'src/jobs/queue.ts': 'export const queue = []\n',
  })

  it('quits with 0 on the last choice', async () => {
    const { code, out, err } = await menu([QUIT])
    expect(code).toBe(0)
    expect(out).toContain(`  ${QUIT}. Quit`)
    expect(out.some(line => line.startsWith('$ '))).toBe(false)
    expect(err).toEqual([])
  })

  it('quits with 0 at the end of the input', async () => {
    const { code, out } = await menu([])
    expect(code).toBe(0)
    expect(out.at(-1)).toBe(`Choose a number from 1 to ${QUIT}:`)
  })

  it('asks again after an answer that is not a choice', async () => {
    const { code, out, err } = await menu(['9', 'console', QUIT])
    expect(code).toBe(0)
    expect(err).toEqual([
      'compadr: "9" is not a choice of the menu.',
      'compadr: "console" is not a choice of the menu.',
    ])
    expect(out.filter(line => line.startsWith('Choose a number')).length).toBe(
      3
    )
  })

  it('prints the command, then runs it as typed: portal --about', async () => {
    const opened: string[] = []
    const { code, out } = await menu(['6'], {
      openUrl: url => {
        opened.push(url)
        return Promise.resolve(true)
      },
    })
    expect(code).toBe(0)
    const at = out.indexOf('$ compadr portal --about')
    expect(at).toBeGreaterThan(0)
    expect(out.slice(at + 1)).toEqual(aboutLines(ABOUT))
    expect(opened).toEqual([])
  })

  it('runs compadr console . through the same launcher', async () => {
    const launched: (readonly string[])[] = []
    const { code, out } = await menu(['2'], {
      launch: (_program, args) => {
        launched.push(args)
        return Promise.resolve(0)
      },
    })
    expect(code).toBe(0)
    expect(out).toContain('$ compadr console .')
    expect(launched).toHaveLength(1)
    expect(launched[0]).toEqual(['.'])
  })

  it.each([
    ['1', ['next', '.']],
    ['4', ['check', '.']],
  ])(
    'gives choice %s the exit code and errors of the typed command',
    async (answer, argv) => {
      const typedCommand = await run(argv, { interactive: () => true })
      const chosen = await menu([answer])
      expect(chosen.code).toBe(typedCommand.code)
      expect(chosen.err).toEqual(typedCommand.err)
      const at = chosen.out.indexOf(`$ compadr ${argv.join(' ')}`)
      expect(at).toBeGreaterThan(0)
      expect(chosen.out.slice(at + 1)).toEqual(typedCommand.out)
    }
  )
})

/** A fixture repository that becomes the current folder of the tests. */
function inRepository(files: Record<string, string>) {
  const state: { repo?: FixtureRepo; before?: string; status?: string } = {}
  beforeAll(() => {
    state.repo = createFixtureRepo([{ date: '2026-03-02T09:00:00Z', files }])
    // compadr init reads the author of the record in the git settings.
    state.repo.git('config', 'user.name', 'Init Author')
    state.repo.git('config', 'user.email', 'init@example.invalid')
    state.status = state.repo.git('status', '--porcelain', '--ignored')
    state.before = process.cwd()
    process.chdir(state.repo.path)
  })
  afterAll(() => {
    process.chdir(state.before!)
    state.repo!.remove()
  })
  return state
}

describe('the menu in a folder without decision records', () => {
  const state = inRepository({
    'src/jobs/queue.ts': 'export const queue = []\n',
  })

  it('shows the first step that compadr next gives', async () => {
    const steps = await run(['next', '.'], {})
    const { code, out } = await menu([QUIT])
    expect(code).toBe(0)
    // The list leaves out the subject that its title gives; the menu shows
    // the step as a sentence that stands alone.
    expect(steps.out[1]).toBe('1. No decision record in docs/adr.')
    expect(out).toContain(
      'Next step: The repository has no decision record in docs/adr.'
    )
    expect(out).toContain(
      '  3. List the documents that look like decisions (compadr inventory .)'
    )
    expect(out).toContain(
      '  4. Write the first decision record (compadr init .)'
    )
  })

  it('runs compadr inventory . as typed', async () => {
    const typedCommand = await run(['inventory', '.'], {})
    const chosen = await menu(['3'])
    expect(chosen.code).toBe(typedCommand.code)
    expect(chosen.err).toEqual(typedCommand.err)
    const at = chosen.out.indexOf('$ compadr inventory .')
    expect(at).toBeGreaterThan(0)
    expect(chosen.out.slice(at + 1)).toEqual(typedCommand.out)
  })

  it('runs compadr init . as typed, and leaves the repository as it was', async () => {
    const typedCommand = await run(['init', '.'], { today: () => '2026-12-10' })
    const chosen = await menu(['4'], { today: () => '2026-12-10' })
    expect(typedCommand.code).toBe(0)
    expect(chosen.code).toBe(0)
    expect(chosen.err).toEqual(typedCommand.err)
    const at = chosen.out.indexOf('$ compadr init .')
    expect(at).toBeGreaterThan(0)
    expect(chosen.out.slice(at + 1)).toEqual(typedCommand.out)
    expect(state.repo!.git('status', '--porcelain', '--ignored')).toBe(
      state.status
    )
  })

  it('explains how to connect an agent instead of starting the server', async () => {
    const request = '{"jsonrpc":"2.0","id":1,"method":"initialize"}'
    const { code, out, err } = await menu(['6', request])
    expect(code).toBe(0)
    expect(err).toEqual([])
    expect(out.some(line => line.startsWith('$ '))).toBe(false)
    expect(out.slice(-4)).toEqual(mcpGuideLines(resolve('.')))
    expect(out.at(-2)).toBe(`  npx compadr mcp ${resolve('.')}`)
    expect(out.join('\n')).not.toContain('jsonrpc')
  })
})

describe('the menu in a folder with decision records', () => {
  inRepository({
    'docs/adr/0001-queue.md':
      '# 1. Keep the jobs in a queue\n\n## Status\n\nAccepted\n',
    'src/jobs/queue.ts': 'export const queue = []\n',
  })

  it('offers the coverage instead of a first record', async () => {
    const typedCommand = await run(['coverage', '.'], {})
    const chosen = await menu(['3'])
    expect(chosen.out).toContain(
      '  3. Show the zones of the code that the decisions reach (compadr coverage .)'
    )
    expect(chosen.out.join('\n')).not.toContain('compadr init .')
    expect(chosen.out.join('\n')).not.toContain('compadr inventory .')
    expect(chosen.code).toBe(typedCommand.code)
    expect(chosen.err).toEqual(typedCommand.err)
    const at = chosen.out.indexOf('$ compadr coverage .')
    expect(at).toBeGreaterThan(0)
    expect(chosen.out.slice(at + 1)).toEqual(typedCommand.out)
  })
})
