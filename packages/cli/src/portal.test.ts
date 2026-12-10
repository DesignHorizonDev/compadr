import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  ProgramNotFoundError,
  type ProgramLauncher,
} from './console-command.ts'
import { main, type MainOptions } from './main.ts'
import { ABOUT } from '@compadr/engine/about'
import {
  aboutLines,
  canOpenBrowser,
  openerCommand,
  PORTAL_HINT,
  PORTAL_URL,
  showsPortalHint,
  TRIAL_URL,
} from './portal-command.ts'

// No test reads the hosts.json of the person who runs them.
const config = mkdtempSync(join(tmpdir(), 'compadr-portal-'))
const hostsFile = join(config, 'compadr', 'hosts.json')
afterAll(() => rmSync(config, { recursive: true, force: true }))

async function run(argv: string[], options: MainOptions) {
  const out: string[] = []
  const err: string[] = []
  const code = await main(
    argv,
    { out: line => out.push(line), err: line => err.push(line) },
    { hostsFile, ...options }
  )
  return { code, out, err }
}

function opener() {
  const opened: string[] = []
  return {
    opened,
    openUrl: (url: string) => {
      opened.push(url)
      return Promise.resolve(true)
    },
  }
}

describe('compadr portal --about', () => {
  it('prints the two modes and the links, without a browser or a request', async () => {
    const browser = opener()
    const requests: string[] = []
    const { code, out, err } = await run(['portal', '--about'], {
      env: {},
      platform: 'darwin',
      interactive: () => true,
      openUrl: browser.openUrl,
      fetch: input => {
        requests.push(input instanceof Request ? input.url : input.toString())
        return Promise.reject(new Error('no request'))
      },
    })
    expect(code).toBe(0)
    expect(err).toEqual([])
    expect(browser.opened).toEqual([])
    expect(requests).toEqual([])
    expect(out).toEqual(aboutLines(ABOUT))
    expect(out[0]).toBe('Local and hosted')
    for (const mode of ABOUT.modes) {
      expect(out).toContain(`${mode.name}: ${mode.command}`)
      expect(out).toContain(`  ${mode.summary}`)
      for (const feature of mode.features)
        expect(out).toContain(`  - ${feature}`)
    }
    for (const link of ABOUT.links) {
      expect(out).toContain(`  ${link.label}: ${link.target}`)
    }
  })

  it.each([['--trial'], ['--portal', 'acme']])(
    'refuses --about with %s',
    async (...flags) => {
      const browser = opener()
      const { code, err } = await run(['portal', '--about', ...flags], {
        env: {},
        interactive: () => true,
        openUrl: browser.openUrl,
      })
      expect(code).toBe(2)
      expect(err[0]).toBe(
        'compadr portal: --about does not go with --trial or --portal'
      )
      expect(browser.opened).toEqual([])
    }
  )
})

describe('compadr portal', () => {
  it('prints the address of the portal and opens it in the browser', async () => {
    const browser = opener()
    const { code, out, err } = await run(['portal'], {
      env: {},
      platform: 'darwin',
      interactive: () => true,
      openUrl: browser.openUrl,
    })
    expect(code).toBe(0)
    expect(out).toEqual([PORTAL_URL])
    expect(PORTAL_URL).toBe('https://app.compadr.io/portal')
    expect(browser.opened).toEqual([PORTAL_URL])
    expect(err).toEqual(['compadr portal: opened in your browser'])
  })

  it('opens the page of the trial with --trial', async () => {
    const browser = opener()
    const { code, out } = await run(['portal', '--trial'], {
      env: {},
      platform: 'win32',
      interactive: () => true,
      openUrl: browser.openUrl,
    })
    expect(code).toBe(0)
    expect(out).toEqual([TRIAL_URL])
    expect(TRIAL_URL).toBe('https://app.compadr.io/')
    expect(browser.opened).toEqual([TRIAL_URL])
  })

  it('only prints the address without a terminal', async () => {
    const browser = opener()
    const { code, out, err } = await run(['portal'], {
      env: {},
      platform: 'darwin',
      interactive: () => false,
      openUrl: browser.openUrl,
    })
    expect(code).toBe(0)
    expect(out).toEqual([PORTAL_URL])
    expect(err).toEqual([])
    expect(browser.opened).toEqual([])
  })

  it('only prints the address on Linux without a display', async () => {
    const browser = opener()
    const { out } = await run(['portal'], {
      env: {},
      platform: 'linux',
      interactive: () => true,
      openUrl: browser.openUrl,
    })
    expect(out).toEqual([PORTAL_URL])
    expect(browser.opened).toEqual([])
  })

  it('says nothing more when no browser program starts', async () => {
    const { code, out, err } = await run(['portal'], {
      env: {},
      platform: 'darwin',
      interactive: () => true,
      openUrl: () => Promise.resolve(false),
    })
    expect(code).toBe(0)
    expect(out).toEqual([PORTAL_URL])
    expect(err).toEqual([])
  })

  it('shows its help', async () => {
    const { code, out } = await run(['portal', '--help'], {})
    expect(code).toBe(0)
    expect(out.join('\n')).toContain('Usage: compadr portal')
    expect(out.join('\n')).toContain('sends nothing over the network')
  })

  it('refuses an argument it does not know', async () => {
    const { code, err } = await run(['portal', 'repo'], {})
    expect(code).toBe(2)
    expect(err[0]).toMatch(/^compadr portal: /)
  })
})

describe('canOpenBrowser', () => {
  it('opens on macOS and Windows on a terminal', () => {
    expect(canOpenBrowser({}, 'darwin', true)).toBe(true)
    expect(canOpenBrowser({}, 'win32', true)).toBe(true)
  })

  it('opens on Linux with a display', () => {
    expect(canOpenBrowser({ DISPLAY: ':0' }, 'linux', true)).toBe(true)
    expect(
      canOpenBrowser({ WAYLAND_DISPLAY: 'wayland-0' }, 'linux', true)
    ).toBe(true)
  })

  it('does not open in CI, over SSH or without a terminal', () => {
    expect(canOpenBrowser({ CI: 'true' }, 'darwin', true)).toBe(false)
    expect(canOpenBrowser({ SSH_CONNECTION: 'a b c d' }, 'darwin', true)).toBe(
      false
    )
    expect(canOpenBrowser({}, 'darwin', false)).toBe(false)
  })
})

describe('openerCommand', () => {
  it('uses the program of each platform', () => {
    expect(openerCommand('darwin', PORTAL_URL)).toEqual(['open', [PORTAL_URL]])
    expect(openerCommand('win32', PORTAL_URL)).toEqual([
      'explorer.exe',
      [PORTAL_URL],
    ])
    expect(openerCommand('linux', PORTAL_URL)).toEqual([
      'xdg-open',
      [PORTAL_URL],
    ])
  })
})

describe('showsPortalHint', () => {
  it('shows the line on a terminal', () => {
    expect(showsPortalHint(['repo'], {}, true)).toBe(true)
  })

  it('never shows the line in CI', () => {
    expect(showsPortalHint(['repo'], { CI: 'true' }, true)).toBe(false)
    expect(showsPortalHint(['repo'], { CI: '1' }, true)).toBe(false)
  })

  it('shows the line when CI is set to false', () => {
    expect(showsPortalHint(['repo'], { CI: 'false' }, true)).toBe(true)
  })

  it('never shows the line without a terminal', () => {
    expect(showsPortalHint(['repo'], {}, false)).toBe(false)
  })

  it('never shows the line with COMPADR_NO_HINTS=1', () => {
    expect(showsPortalHint(['repo'], { COMPADR_NO_HINTS: '1' }, true)).toBe(
      false
    )
  })

  it('never shows the line with a JSON output', () => {
    expect(showsPortalHint(['repo', '--json'], {}, true)).toBe(false)
    expect(showsPortalHint(['repo', '--format', 'json'], {}, true)).toBe(false)
    expect(showsPortalHint(['repo', '--format=json'], {}, true)).toBe(false)
  })

  it('never shows the line for the help or the version', () => {
    expect(showsPortalHint(['--help'], {}, true)).toBe(false)
    expect(showsPortalHint(['-v'], {}, true)).toBe(false)
  })
})

describe('the line about the portal', () => {
  const launch: ProgramLauncher = (_program, _args, started) => {
    started?.()
    return Promise.resolve(0)
  }

  it('is printed when compadr console starts on a terminal', async () => {
    const { out, err } = await run(['console', 'repo'], {
      env: {},
      interactive: () => true,
      launch,
    })
    expect(err).toEqual([PORTAL_HINT])
    expect(out).toEqual([])
    expect(PORTAL_HINT).toBe(
      'Share these decisions with your team in a hosted portal: npx compadr portal'
    )
  })

  it('is not printed when the console program is missing', async () => {
    const { code, err } = await run(['console', 'repo'], {
      env: {},
      interactive: () => true,
      launch: program => Promise.reject(new ProgramNotFoundError(program)),
    })
    expect(code).toBe(1)
    expect(err).toEqual([
      'compadr console: compadr-console is not installed: install @compadr/console next to @compadr/cli',
    ])
  })

  it('is not printed by compadr console in CI', async () => {
    const { err } = await run(['console', 'repo'], {
      env: { CI: 'true' },
      interactive: () => true,
      launch,
    })
    expect(err).toEqual([])
  })

  it('is not printed by another command', async () => {
    const { err } = await run(['--version'], {
      env: {},
      interactive: () => true,
    })
    expect(err).toEqual([])
  })
})
