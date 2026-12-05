import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { commandEnvironment, runCommand } from './publish.ts'

describe('the environment of the commands of a draft', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('keeps the variables of the process out of git', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'compadr-trace-'))
    const trace = join(folder, 'trace')
    vi.stubEnv('GIT_TRACE', trace)
    try {
      await runCommand('git', ['--version'])
      expect(existsSync(trace)).toBe(false)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  it('gives git the allowed variables, the agent socket and the added ones', () => {
    expect(
      commandEnvironment(
        'git',
        { GIT_INDEX_FILE: '/tmp/index' },
        {
          PATH: '/bin',
          SSH_AUTH_SOCK: '/tmp/agent',
          GIT_TRACE: '1',
          PORTAL_SECRET: 'secret',
        }
      )
    ).toEqual({
      PATH: '/bin',
      SSH_AUTH_SOCK: '/tmp/agent',
      GIT_TERMINAL_PROMPT: '0',
      GIT_INDEX_FILE: '/tmp/index',
    })
  })

  it('gives gh its token, its host and the allowed variables only', () => {
    expect(
      commandEnvironment(
        'gh',
        {},
        {
          PATH: '/bin',
          GH_TOKEN: 'token',
          GH_HOST: 'github.example.com',
          GH_REPO: 'other/repository',
          GIT_TRACE: '1',
          PORTAL_SECRET: 'secret',
        }
      )
    ).toEqual({
      PATH: '/bin',
      GH_TOKEN: 'token',
      GH_HOST: 'github.example.com',
      GIT_TERMINAL_PROMPT: '0',
    })
  })
})
