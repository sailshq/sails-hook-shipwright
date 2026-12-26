/**
 * sails-hook-shipwright
 *
 * Modern asset pipeline for Sails.js, powered by Rsbuild.
 *
 * @see https://github.com/sailshq/sails-hook-shipwright
 */

const path = require('path')
const {
  detectStylesEntry,
  detectJsEntry,
  expandEntryPatterns,
  validatePlugins
} = require('./lib/entry')
const { createTagGenerators } = require('./lib/tags')
const { createLogger, randomQuote } = require('./lib/log')
const { createDefaultRsbuildConfig } = require('./lib/rsbuild-config')

module.exports = function defineShipwrightHook(sails) {
  let log
  let tagGenerators

  return {
    defaults: {
      shipwright: {
        styles: {},
        js: {},
        build: {}
      }
    },

    /**
     * Configure hook.
     * Runs after defaults merge, before initialize.
     * Detects entry points and validates plugins early.
     */
    configure: function () {
      log = createLogger(sails.log)

      const { appPath } = sails.config
      const config = sails.config.shipwright

      config.styles.entry = detectStylesEntry(appPath, config.styles.entry)
      config.js.entry = detectJsEntry(appPath, config.js.entry)

      validatePlugins({ appPath, stylesEntry: config.styles.entry, log })

      // Create tag generators early so other hooks can use them
      tagGenerators = createTagGenerators(appPath, {
        jsInject: config.js.inject,
        cssInject: config.styles.inject
      })

      // Register view locals
      sails.config.views = sails.config.views || {}
      sails.config.views.locals = {
        ...sails.config.views.locals,
        shipwright: tagGenerators
      }
    },

    // Expose tag generators on hook for other hooks to use
    scripts: (entryName) => tagGenerators?.scripts(entryName) || '',
    styles: (entryName) => tagGenerators?.styles(entryName) || '',

    /**
     * Initialize hook.
     * Starts Rsbuild build (production) or dev server (development).
     */
    initialize: async function () {
      if (sails.config.dontLift) {
        log.verbose('Skipping build (dontLift)')
        return
      }

      const { appPath } = sails.config
      const config = sails.config.shipwright

      // Build entry object - array patterns get expanded to file list
      const entry = {}
      const jsFiles = expandEntryPatterns(config.js.entry, appPath)
      if (jsFiles?.length) {
        entry.app = jsFiles
        log.verbose('Bundling %d JS files', jsFiles.length)
      } else if (config.js.entry && !Array.isArray(config.js.entry)) {
        entry.app = [path.resolve(appPath, config.js.entry)]
        log.verbose('Bundling %s', config.js.entry)
      }
      if (config.styles.entry) {
        const stylesPath = path.resolve(appPath, config.styles.entry)
        if (entry.app) {
          // Bundle CSS with the JS entry so the chunk keeps a JS module map.
          // CSS-only entries produce chunks with no JS modules, which crashes
          // the HMR runtime in jsonp_chunk_loading when it tries to apply
          // updates. The CSS extract plugin still outputs a separate CSS file.
          entry.app.unshift(stylesPath)
        } else {
          entry.styles = stylesPath
        }
        log.verbose('Compiling %s', config.styles.entry)
      }

      log.silly('Preparing to set sail...')

      if (!Object.keys(entry).length) {
        log.verbose('No entry points found, skipping')
        return
      }

      const { defineConfig, mergeRsbuildConfig, createRsbuild } =
        await import('@rsbuild/core')

      const defaultConfig = defineConfig(
        createDefaultRsbuildConfig({
          appPath,
          entry,
          port: sails.config.port
        })
      )

      const rsbuildConfig = mergeRsbuildConfig(defaultConfig, config.build)

      try {
        const rsbuild = await createRsbuild({ rsbuildConfig })

        if (process.env.NODE_ENV === 'production') {
          log.silly('Building for production...')
          await rsbuild.build()
          log.verbose('Build complete ⚓')
          log.silly('🚢 %s', randomQuote())
        } else {
          // `sails run`, `sails.load()` and Quest jobs load the app without ever
          // listening for requests, and hooks aren't told which one is going on.
          // Sails only calls `handleLift()` when it lifts, so wait for that. It
          // has to be the http hook's: Rsbuild checks that the port is free, so
          // it must be done before Sails starts listening on it.
          let devServer

          sails.after('hook:http:loaded', () => {
            const { http } = sails.hooks

            // Added now to keep its place in front of the app's own routes
            http.app.use((req, res, next) =>
              devServer ? devServer.middlewares(req, res, next) : next()
            )

            const startListening = http.handleLift
            http.handleLift = async (done) => {
              try {
                devServer = await rsbuild.createDevServer()
                devServer.connectWebSocket({ server: http.server })
              } catch (error) {
                log.error('Build failed')
                log.error(error)
              }
              startListening(done)
            }
          })

          sails.on('lifted', () => {
            if (!devServer) return
            devServer.afterListen()
            log.verbose('Dev server ready ⚓')
            log.silly('🚢 %s', randomQuote())
          })

          sails.on('lower', () => {
            if (!devServer) return
            devServer.close()
            log.silly('Dropping anchor... goodbye!')
          })
        }
      } catch (error) {
        log.error('Build failed')
        log.error(error)
      }
    }
  }
}
