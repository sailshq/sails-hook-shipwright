/**
 * sails-hook-shipwright
 *
 * Modern asset pipeline for Sails.js, powered by Rsbuild.
 *
 * @see https://github.com/sailshq/sails-hook-shipwright
 */

const fs = require('fs')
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

      // Nothing gets compiled when serving assets that are already built
      if (config.build !== false) {
        validatePlugins({ appPath, stylesEntry: config.styles.entry, log })
      }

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

      if (config.build === false) {
        const manifestPath = path.join('.tmp', 'public', 'manifest.json')
        if (!fs.existsSync(path.resolve(appPath, manifestPath))) {
          throw new Error(
            `\`shipwright.build\` is false, but ${manifestPath} is missing, so there are no built assets to serve. Run \`npx shipwright build\` first, or remove the setting to build when the app starts.`
          )
        }
        log.verbose('Serving the assets that are already built')
        return
      }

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
          const devServer = await rsbuild.createDevServer()

          sails.after('hook:http:loaded', () => {
            sails.hooks.http.app.use(devServer.middlewares)
            devServer.connectWebSocket({ server: sails.hooks.http.server })
          })

          sails.on('lifted', () => {
            devServer.afterListen()
            log.verbose('Dev server ready ⚓')
            log.silly('🚢 %s', randomQuote())
          })

          sails.on('lower', () => {
            devServer.close()
            log.silly('Dropping anchor... goodbye!')
          })
        }
      } catch (error) {
        log.error('Build failed')
        log.error(error)
        // The app still starts, but `shipwright build` has to report it
        this.buildError = error
      }
    }
  }
}
