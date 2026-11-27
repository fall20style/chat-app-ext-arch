import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Kernel, type Plugin } from '../src/core/kernel.ts'
import type { MessageRouter } from '../src/core/services.ts'
import { silentLogger } from './helpers.ts'

const stubRouter: MessageRouter = { name: 'stub', route: () => [] }

test('a plugin that requires a missing service fails at load time', async () => {
  const kernel = new Kernel(silentLogger)
  const plugin: Plugin = {
    name: 'needs-router',
    requires: ['router'],
    apply() {},
  }
  await assert.rejects(kernel.use(plugin), /requires unprovided service\(s\): router/)
})

test('providing the same service twice fails and names the first provider', async () => {
  const kernel = new Kernel(silentLogger)
  await kernel.use({
    name: 'first',
    apply(context) {
      context.provide('router', stubRouter)
    },
  })
  await assert.rejects(
    kernel.use({
      name: 'second',
      apply(context) {
        context.provide('router', stubRouter)
      },
    }),
    /already provided by plugin "first"/,
  )
  assert.equal(kernel.get('router'), stubRouter)
})

test('a plugin that throws while applying leaves no services behind', async () => {
  const kernel = new Kernel(silentLogger)
  await assert.rejects(
    kernel.use({
      name: 'broken',
      apply(context) {
        context.provide('router', stubRouter)
        throw new Error('boom')
      },
    }),
    /boom/,
  )
  assert.throws(() => kernel.get('router'), /Service "router" is not provided/)
})

test('dispose reverses plugin effects and clears services', async () => {
  const kernel = new Kernel(silentLogger)
  const order: string[] = []
  await kernel.use({
    name: 'a',
    apply(context) {
      context.effect(() => {
        order.push('a')
      })
    },
  })
  await kernel.use({
    name: 'b',
    apply(context) {
      context.effect(() => {
        order.push('b')
      })
      context.provide('router', stubRouter)
    },
  })
  assert.equal(kernel.get('router'), stubRouter)

  await kernel.dispose()

  assert.deepEqual(order, ['b', 'a'])
  assert.throws(() => kernel.get('router'), /not provided/)
})

test('loading the same plugin name twice fails', async () => {
  const kernel = new Kernel(silentLogger)
  const plugin: Plugin = { name: 'once', apply() {} }
  await kernel.use(plugin)
  await assert.rejects(kernel.use(plugin), /already loaded/)
})
