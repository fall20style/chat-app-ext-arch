import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseConfig } from '../src/server/config.ts'

const valid = {
  host: '127.0.0.1',
  port: 4310,
  plugins: ['history-memory', 'router-echo'],
  historyCapacity: 200,
  messageMaxLength: 4000,
}

test('a complete config parses', () => {
  assert.deepEqual(parseConfig(valid), valid)
})

test('the port must be an integer inside the TCP range', () => {
  for (const port of [0, 70000, 1.5, '4310', undefined]) {
    assert.throws(() => parseConfig({ ...valid, port }), /"port" must be an integer/)
  }
})

test('the plugin list must not be empty', () => {
  assert.throws(() => parseConfig({ ...valid, plugins: [] }), /"plugins" must be a non-empty array/)
  assert.throws(() => parseConfig({ ...valid, plugins: [''] }), /every "plugins" entry/)
})

test('the plugin catalog is optional and must be a non-empty path', () => {
  assert.deepEqual(parseConfig({ ...valid, pluginCatalog: 'plugins_repo' }), {
    ...valid,
    pluginCatalog: 'plugins_repo',
  })
  for (const pluginCatalog of ['', '  ', 42, null]) {
    assert.throws(
      () => parseConfig({ ...valid, pluginCatalog }),
      /"pluginCatalog" must be a non-empty directory path/,
    )
  }
})

test('missing numeric fields fail instead of defaulting', () => {
  const { historyCapacity: _capacity, ...withoutCapacity } = valid
  assert.throws(() => parseConfig(withoutCapacity), /"historyCapacity" must be a positive integer/)
})
