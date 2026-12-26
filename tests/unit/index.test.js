const { describe, it, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const os = require('os')

const defineShipwrightHook = require('../../index')

describe('index.js', () => {
  let tmpDir
  let manifestPath

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shipwright-hook-'))
    manifestPath = path.join(tmpDir, '.tmp', 'public', 'manifest.json')
    fs.mkdirSync(path.dirname(manifestPath), { recursive: true })
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  describe('build: false', () => {
    function defineHook(shipwright) {
      const log = { silly() {}, verbose() {}, warn() {}, error() {} }
      const hook = defineShipwrightHook({
        config: { appPath: tmpDir, port: 1337, shipwright },
        log
      })
      hook.configure()
      return hook
    }

    it('serves the existing manifest without building', async () => {
      const manifest = JSON.stringify({ allFiles: ['/js/app.a1b2c3d4.js'] })
      fs.writeFileSync(manifestPath, manifest)

      const hook = defineHook({
        js: { entry: 'assets/js/app.js' },
        // Would throw if the Less plugin had to be installed
        styles: { entry: 'assets/styles/importer.less' },
        build: false
      })
      await hook.initialize()

      assert.strictEqual(fs.readFileSync(manifestPath, 'utf8'), manifest)
      assert.strictEqual(
        hook.scripts(),
        '<script src="/js/app.a1b2c3d4.js"></script>'
      )
    })

    it('fails with instructions when nothing was built', async () => {
      const hook = defineHook({ js: {}, styles: {}, build: false })

      await assert.rejects(hook.initialize(), /npx shipwright build/)
    })
  })

  it('passes entry names through hook-level tag helpers', () => {
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({
        entries: {
          admin: {
            initial: {
              js: ['/js/admin.js'],
              css: ['/css/admin.css']
            }
          }
        },
        allFiles: [
          '/js/app.js',
          '/js/admin.js',
          '/css/app.css',
          '/css/admin.css'
        ]
      })
    )

    const sails = {
      config: {
        appPath: tmpDir,
        port: 1337,
        shipwright: {
          js: { inject: [] },
          styles: { inject: [] },
          build: {}
        }
      },
      log: {
        silly: () => {},
        verbose: () => {},
        warn: () => {}
      }
    }

    const hook = defineShipwrightHook(sails)

    hook.configure()

    assert.strictEqual(
      hook.scripts('admin'),
      '<script src="/js/admin.js"></script>'
    )
    assert.strictEqual(
      hook.styles('admin'),
      '<link rel="stylesheet" href="/css/admin.css">'
    )
  })
})
