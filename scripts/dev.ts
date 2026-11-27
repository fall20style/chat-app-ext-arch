import { spawn, type ChildProcess } from 'node:child_process'

const children: ChildProcess[] = []

function run(command: string, args: string[], useShell: boolean): void {
  const child = spawn(command, args, { stdio: 'inherit', shell: useShell })
  child.on('exit', (code) => {
    if (code !== null && code !== 0) console.error(`${command} exited with code ${code}`)
  })
  children.push(child)
}

function stop(): void {
  for (const child of children) child.kill()
}

process.on('SIGINT', () => {
  stop()
  process.exit(0)
})
process.on('SIGTERM', () => {
  stop()
  process.exit(0)
})

run('pnpm', ['run', 'watch:client'], process.platform === 'win32')
run(process.execPath, ['--watch', '--watch-preserve-output', 'src/server/main.ts'], false)
