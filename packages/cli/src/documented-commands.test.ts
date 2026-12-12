import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { main } from './main.ts'

const DOCUMENTS = [
  '../../../docs/reference.md',
  '../../../README.md',
  '../../../CONTRIBUTING.md',
  '../../cli/README.md',
  '../../console/README.md',
]

/** The commands that `compadr --help` lists. */
async function listedCommands(): Promise<Set<string>> {
  const out: string[] = []
  await main(['--help'], { out: line => out.push(line), err: () => {} })
  const section = out.join('\n').split('Commands:')[1]!.split('Options:')[0]!
  return new Set(
    [...section.matchAll(/^ {2}([a-z][a-z-]*)/gm)].map(match => match[1]!)
  )
}

/**
 * The commands that a document names: `compadr <word>` in a code span, or at
 * the start of a line of a code block.
 */
function namedCommands(text: string): Set<string> {
  const named = new Set<string>()
  const spans = [
    ...[...text.matchAll(/`([^`\n]+)`/g)].map(match => match[1]!),
    ...text.split('\n').filter(line => /^(npx )?compadr /.test(line)),
  ]
  for (const span of spans) {
    for (const match of span.matchAll(/(?:^|[\s(])compadr ([a-z][a-z-]*)/g)) {
      named.add(match[1]!)
    }
  }
  return named
}

describe('documentation', () => {
  it.each(DOCUMENTS)('%s names only commands that exist', async document => {
    const commands = await listedCommands()
    expect(commands).toContain('check')
    const text = readFileSync(new URL(document, import.meta.url), 'utf8')
    const unknown = [...namedCommands(text)].filter(
      command => !commands.has(command)
    )
    expect(unknown).toEqual([])
  })
})
