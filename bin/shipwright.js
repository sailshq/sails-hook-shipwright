#!/usr/bin/env node

/**
 * shipwright build
 *
 * Build the app's assets for production without lifting it, so they can be
 * built once (in CI, or in a Docker image) instead of on every server.
 */

const [command] = process.argv.slice(2)

if (command !== 'build') {
  console.error('Usage: shipwright build')
  process.exit(1)
}

process.env.NODE_ENV = 'production'

const { Sails } = require(require.resolve('sails', { paths: [process.cwd()] }))
const sails = new Sails()

const config = {
  ...sails.getRc(),
  dontLift: false,
  // Only what it takes to read the app's config and build, so that this doesn't
  // need a database. sails-hook-content adds its pages to the build.
  loadHooks: [
    'moduleloader',
    'userconfig',
    'userhooks',
    'shipwright',
    'content'
  ]
}

sails.load(config, (error) => {
  const shipwright = sails.hooks?.shipwright

  if (!error && !shipwright) {
    error = new Error('The shipwright hook is disabled in this app.')
  } else if (!error && sails.config.shipwright.build === false) {
    error = new Error(
      '`shipwright.build` is false, so nothing was built. Only set it where the app runs, not where its assets are built.'
    )
  }

  // The hook has already logged a failed build
  if (error) console.error(error.message || error)

  const failed = error || shipwright.buildError
  sails.lower(() => process.exit(failed ? 1 : 0))
})
