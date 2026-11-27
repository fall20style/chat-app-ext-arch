export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

/** Minimal logging seam so plugins and the server share one output stream. */
export interface Logger {
  log(level: LogLevel, message: string): void
}

/** Logger that writes one timestamped line per event to the console. */
export function createConsoleLogger(scope = 'echochat'): Logger {
  return {
    log(level, message) {
      const time = new Date().toTimeString().slice(0, 8)
      const line = `${time} ${level.toUpperCase().padEnd(5)} [${scope}] ${message}`
      if (level === 'error') console.error(line)
      else if (level === 'warn') console.warn(line)
      else console.log(line)
    },
  }
}
