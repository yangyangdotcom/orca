import { createRequire } from 'node:module'
import { expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const config = require('./electron-builder.config.cjs')

it('publishes update metadata for yangyangdotcom/orca, never upstream', () => {
  expect(config.publish).toMatchObject({
    provider: 'github',
    owner: 'yangyangdotcom',
    repo: 'orca',
    releaseType: 'release'
  })
  expect(JSON.stringify(config.publish)).not.toContain('stablyai')
})

it('keeps publisherName out of app-update.yml so unsigned Windows updates are not rejected', () => {
  // app-builder-lib writes publisherName only when verifyUpdateCodeSignature !== false or one is configured.
  expect(config.win.verifyUpdateCodeSignature).toBe(false)
  expect(config.win.signtoolOptions).not.toHaveProperty('publisherName')
  expect(config.publish).not.toHaveProperty('publisherName')
})
