const { describe, it, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const os = require('os')
const http = require('http')
const { EventEmitter } = require('events')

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

  describe('development', () => {
    let nodeEnv
    let events
    let sails

    beforeEach(() => {
      nodeEnv = process.env.NODE_ENV
      process.env.NODE_ENV = 'development'

      fs.mkdirSync(path.join(tmpDir, 'assets', 'js'), { recursive: true })
      fs.writeFileSync(path.join(tmpDir, 'assets', 'js', 'app.js'), '')

      events = []
      sails = Object.assign(new EventEmitter(), {
        after: (event, fn) => fn(),
        config: {
          appPath: tmpDir,
          port: 0,
          shipwright: {
            js: {},
            styles: {},
            build: {
              root: tmpDir,
              logLevel: 'silent',
              plugins: [
                {
                  name: 'record-dev-server',
                  setup(api) {
                    api.onBeforeStartDevServer(() => {
                      events.push('dev server')
                    })
                  }
                }
              ]
            }
          }
        },
        hooks: {
          http: {
            app: { use: (fn) => (sails.middleware = fn) },
            server: http.createServer(),
            handleLift: (done) => {
              events.push('listen')
              done()
            }
          }
        },
        log: { silly() {}, verbose() {}, warn() {}, error: assert.fail }
      })
    })

    afterEach(() => {
      sails.emit('lower')
      if (nodeEnv === undefined) delete process.env.NODE_ENV
      else process.env.NODE_ENV = nodeEnv
    })

    async function load() {
      const hook = defineShipwrightHook(sails)
      hook.configure()
      await hook.initialize()
      return hook
    }

    it('does not start the dev server when the app is only loaded', async () => {
      const hook = await load()

      assert.deepStrictEqual(events, [])
      assert.strictEqual(hook.scripts(), '')
      assert.strictEqual(hook.styles(), '')
    })

    it('starts the dev server before listening when the app lifts', async () => {
      await load()
      await new Promise((resolve) => sails.hooks.http.handleLift(resolve))

      assert.deepStrictEqual(events, ['dev server', 'listen'])
      assert.strictEqual(sails.hooks.http.server.listenerCount('upgrade'), 1)
    })

    it('lets requests through until the dev server is ready', async () => {
      await load()

      let passedThrough = false
      sails.middleware({}, {}, () => (passedThrough = true))

      assert.ok(passedThrough)
    })
  })
})
