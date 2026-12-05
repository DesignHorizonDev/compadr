#!/usr/bin/env node
import { fileURLToPath } from 'node:url'
import packageJson from '../package.json' with { type: 'json' }
import { main } from './main.ts'
import { terminalText } from './terminal.ts'
import {
  defaultCacheDir,
  fetchLatestVersion,
  withUpdateCheck,
} from './update-check.ts'

const argv = process.argv.slice(2)
const output = {
  out: (line: string) => console.log(terminalText(line)),
  err: (line: string) => console.error(terminalText(line)),
}

process.exitCode = await withUpdateCheck(
  {
    argv,
    current: packageJson.version,
    env: process.env,
    interactive: Boolean(process.stdout.isTTY && process.stderr.isTTY),
    cacheDir: defaultCacheDir(process.env),
    now: Date.now,
    fetchLatest: fetchLatestVersion,
    err: output.err,
  },
  () =>
    main(
      argv,
      output,
      // The build copies the .wasm files next to this file (tsup.config.ts).
      {
        locateWasm: file =>
          fileURLToPath(new URL(`./wasm/${file}`, import.meta.url)),
      }
    )
)
