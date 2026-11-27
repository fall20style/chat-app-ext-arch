import type { Logger } from './logger.ts'
import type { ServiceMap, ServiceName } from './services.ts'

/** Releases one effect; may be async. */
export type Disposer = () => void | Promise<void>

/**
 * What a plugin may do while it is being applied.
 *
 * Every registration goes through `effect`, so unloading a plugin reverses
 * exactly what it contributed and nothing else.
 */
export interface Context {
  /** Name of the plugin currently being applied. */
  readonly plugin: string
  /** Plugin-prefixed logger. */
  readonly log: Logger
  /** Register cleanup that runs when the plugin is disposed, in reverse order. */
  effect(dispose: Disposer): void
  /** Publish a service. Providing an already-provided service fails loud. */
  provide<K extends ServiceName>(name: K, service: ServiceMap[K]): void
  /** Read a service provided by this or an earlier plugin. */
  get<K extends ServiceName>(name: K): ServiceMap[K]
}

/** A unit of behavior loaded at boot and unloaded on shutdown. */
export interface Plugin {
  readonly name: string
  /** Services this plugin reads; validated before `apply` runs. */
  readonly requires?: readonly ServiceName[]
  apply(context: Context): void | Promise<void>
}

interface LoadedPlugin {
  name: string
  disposers: Disposer[]
}

interface Registration {
  service: unknown
  provider: string
}

/**
 * Small plugin kernel: loads plugins in order, tracks their effects, and
 * disposes them in reverse order.
 *
 * Services are looked up by name at boot. A missing service fails the plugin
 * that requires it instead of surfacing as a runtime error later.
 */
export class Kernel {
  readonly #logger: Logger
  readonly #services = new Map<ServiceName, Registration>()
  readonly #loaded: LoadedPlugin[] = []

  /** @param logger Receives plugin lifecycle lines. */
  constructor(logger: Logger) {
    this.#logger = logger
  }

  /**
   * Load one plugin.
   *
   * @throws when the plugin name is already loaded, a required service is
   * missing, or the plugin provides a service that already exists.
   */
  async use(plugin: Plugin): Promise<void> {
    if (this.#loaded.some((loaded) => loaded.name === plugin.name)) {
      throw new Error(`Plugin "${plugin.name}" is already loaded`)
    }
    const missing = (plugin.requires ?? []).filter((name) => !this.#services.has(name))
    if (missing.length > 0) {
      throw new Error(
        `Plugin "${plugin.name}" requires unprovided service(s): ${missing.join(', ')}. ` +
          `Load a plugin that provides them first.`,
      )
    }

    const record: LoadedPlugin = { name: plugin.name, disposers: [] }
    const context: Context = {
      plugin: plugin.name,
      log: {
        log: (level, message) => this.#logger.log(level, `[${plugin.name}] ${message}`),
      },
      effect: (dispose) => {
        record.disposers.push(dispose)
      },
      provide: (name, service) => {
        const existing = this.#services.get(name)
        if (existing) {
          throw new Error(`Service "${name}" is already provided by plugin "${existing.provider}"`)
        }
        this.#services.set(name, { service, provider: plugin.name })
        record.disposers.push(() => {
          this.#services.delete(name)
        })
      },
      get: (name) => this.get(name),
    }

    try {
      await plugin.apply(context)
    } catch (error) {
      // A half-applied plugin must not leak services or effects.
      for (const dispose of [...record.disposers].reverse()) {
        try {
          await dispose()
        } catch (disposeError) {
          this.#logger.log('error', `cleanup of "${plugin.name}" failed: ${String(disposeError)}`)
        }
      }
      throw error
    }

    this.#loaded.push(record)
    this.#logger.log('info', `plugin loaded: ${plugin.name}`)
  }

  /**
   * Read a provided service.
   *
   * @throws when no plugin provides it, naming the available services.
   */
  get<K extends ServiceName>(name: K): ServiceMap[K] {
    const registration = this.#services.get(name)
    if (!registration) {
      const available = [...this.#services.keys()].sort().join(', ') || 'none'
      throw new Error(`Service "${name}" is not provided. Available services: ${available}`)
    }
    return registration.service as ServiceMap[K]
  }

  /** Unload every plugin in reverse load order and clear the service table. */
  async dispose(): Promise<void> {
    const failures: unknown[] = []
    for (const record of [...this.#loaded].reverse()) {
      for (const dispose of [...record.disposers].reverse()) {
        try {
          await dispose()
        } catch (error) {
          failures.push(error)
        }
      }
    }
    this.#loaded.length = 0
    this.#services.clear()
    if (failures.length > 0) {
      throw new AggregateError(failures, `Plugin disposal failed for ${failures.length} effect(s)`)
    }
  }
}
