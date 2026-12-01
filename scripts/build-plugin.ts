import { rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { buildPluginZip, formatBytes } from './plugin-builder.ts'
import { PLUGIN_CONFIG_FILE, readPluginConfig } from './plugin-config.ts'

const HELP = `EchoChat plugin builder

Usage:
  pnpm build:plugin <plugin-dir> [--out <dir>]

Reads <plugin-dir>/${PLUGIN_CONFIG_FILE}, bundles its server and client entries,
and writes <name>-<version>.zip. The default output directory is the plugin's
"outDir" from the config, or <plugin-dir>/dist when it is omitted.

Options:
  --out <dir>   Write the zip to this directory instead.
  -h, --help    Show this message.

Examples:
  pnpm build:plugin examples/hello-panel
  pnpm build:plugin examples/hello-panel --out plugins_repo
`

interface BuildArguments {
  pluginDir: string
  outDir?: string
}

/**
 * Bundle one plugin project and write its zip archive.
 *
 * The bundle work happens in `<plugin-dir>/.build`, which is removed after the
 * archive is written, including when the build fails.
 */
async function main(args: readonly string[]): Promise<void> {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(HELP)
    return
  }

  const options = parseBuildArguments(args)
  const config = await readPluginConfig(options.pluginDir)
  const outDir = options.outDir ?? config.outDir ?? join(config.directory, 'dist')
  const workDir = join(config.directory, '.build')

  try {
    const built = await buildPluginZip(
      {
        name: config.name,
        version: config.version,
        description: config.description,
        ...(config.kind === undefined ? {} : { kind: config.kind }),
        ...(config.server === undefined ? {} : { server: config.server }),
        ...(config.client === undefined ? {} : { client: config.client }),
        styles: config.styles,
      },
      { workDir, outDir },
    )

    console.log(`built ${built.fileName} (${formatBytes(built.bytes)})`)
    console.log(`out ${outDir}`)
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
}

function parseBuildArguments(args: readonly string[]): BuildArguments {
  let pluginArg: string | undefined
  let outDir: string | undefined

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === undefined) continue

    if (arg === '--out') {
      const next = args[index + 1]
      if (next === undefined || next.startsWith('-')) {
        throw new Error('--out needs a directory')
      }
      outDir = resolve(next)
      index += 1
      continue
    }

    if (arg.startsWith('--out=')) {
      const value = arg.slice('--out='.length)
      if (value.length === 0) throw new Error('--out needs a directory')
      outDir = resolve(value)
      continue
    }

    if (arg.startsWith('-')) {
      throw new Error(`unknown option "${arg}" (try --help)`)
    }

    if (pluginArg !== undefined) {
      throw new Error(`only one plugin directory is allowed (got "${pluginArg}" and "${arg}")`)
    }
    pluginArg = arg
  }

  if (pluginArg === undefined) {
    throw new Error('missing plugin directory (try --help)')
  }

  return {
    pluginDir: resolve(pluginArg),
    ...(outDir === undefined ? {} : { outDir }),
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(`build:plugin failed: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
