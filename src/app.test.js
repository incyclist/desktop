// features/index.js transitively requires src/features/serial/ipc-binding.js, which uses
// `interface` (a reserved word in strict mode) as a parameter name and fails to parse under
// Jest/Babel. That is a pre-existing, unrelated issue - mock the module out so requiring
// app.js for these unit tests doesn't pull that file in.
jest.mock('./features', () => ({ initFeaturesApp: jest.fn(), initFeaturesWeb: jest.fn() }))

jest.mock('./modules/AutoUpdate', () => jest.fn())

jest.mock('electron', () => ({
    ipcMain: { on: jest.fn(), once: jest.fn() },
    ipcRenderer: { on: jest.fn() },
    app: { quit: jest.fn(), exit: jest.fn(), getPath: jest.fn(() => './test/out') },
    globalShortcut: { unregisterAll: jest.fn() },
}))

const { app, globalShortcut } = require('electron')
const EventEmitter = require('node:events')
const AutoUpdate = require('./modules/AutoUpdate')
const IncyclistApp = require('./app.js')
const SecretsFeature = require('./features/secrets/feature')
const { initFeaturesApp } = require('./features')

describe('IncyclistApp - ready event', () => {

    let incyclistApp
    let secretsLoaded

    beforeEach(() => {
        jest.clearAllMocks()
        jest.spyOn(SecretsFeature, 'getInstance').mockReturnValue({
            init: jest.fn(() => new Promise(resolve => { secretsLoaded = resolve }))
        })

        incyclistApp = Object.create(IncyclistApp.prototype)
        incyclistApp.logger = { logEvent: jest.fn() }
        incyclistApp.state = { ready: true }
        incyclistApp.windowManager = { showLoadingWindow: jest.fn() }
        incyclistApp.checkForUpdates = jest.fn().mockResolvedValue()
    })

    afterEach(() => {
        SecretsFeature.getInstance.mockRestore()
    })

    test('shows the loading window while the secrets are still being fetched', async () => {
        const ready = incyclistApp.onReady()

        expect(incyclistApp.windowManager.showLoadingWindow).toHaveBeenCalledTimes(1)
        expect(initFeaturesApp).not.toHaveBeenCalled()
        expect(incyclistApp.checkForUpdates).not.toHaveBeenCalled()

        secretsLoaded('ok')
        await ready

        expect(initFeaturesApp).toHaveBeenCalledTimes(1)
        expect(incyclistApp.checkForUpdates).toHaveBeenCalledTimes(1)
    })
})

describe('IncyclistApp - app update at startup', () => {

    let incyclistApp
    let updateChecker

    beforeEach(() => {
        jest.clearAllMocks()

        updateChecker = new EventEmitter()
        updateChecker.checkForUpdates = jest.fn().mockResolvedValue({ available: true })
        AutoUpdate.mockImplementation(() => updateChecker)

        incyclistApp = Object.create(IncyclistApp.prototype)
        incyclistApp.logger = { logEvent: jest.fn() }
        incyclistApp.state = {}
        incyclistApp.windowManager = {
            setChecking: jest.fn(),
            setUpdating: jest.fn(),
            setLoading: jest.fn(),
            createMainWindow: jest.fn(),
        }
    })

    test('waits for the relaunch while the update is installed', async () => {
        await incyclistApp.checkForUpdates()

        expect(incyclistApp.windowManager.setUpdating).toHaveBeenCalled()
        expect(incyclistApp.windowManager.createMainWindow).not.toHaveBeenCalled()
    })

    test('loads the app when the update fails while waiting', async () => {
        await incyclistApp.checkForUpdates()
        updateChecker.emit('app-update-failed')

        expect(incyclistApp.windowManager.createMainWindow).toHaveBeenCalledTimes(1)
    })

    test('loads the app when the update has failed before the check completed', async () => {
        updateChecker.updateFailed = true

        await incyclistApp.checkForUpdates()

        expect(incyclistApp.windowManager.setUpdating).not.toHaveBeenCalled()
        expect(incyclistApp.windowManager.createMainWindow).toHaveBeenCalledTimes(1)
    })
})

describe('IncyclistApp - quit sequence', () => {

    let incyclistApp
    let logger
    let processKill

    beforeEach(() => {
        jest.useFakeTimers()
        jest.clearAllMocks()

        // on macOS, quit() terminates the process with a real SIGKILL - never let it reach the test runner
        processKill = jest.spyOn(process, 'kill').mockImplementation(() => true)

        logger = { logEvent: jest.fn() }

        app.quit = jest.fn()
        app.exit = jest.fn()
        globalShortcut.unregisterAll = jest.fn()

        incyclistApp = Object.create(IncyclistApp.prototype)
        incyclistApp.logger = logger
        incyclistApp.state = { isQuitting: false }
        incyclistApp.restAdapter = { flush: jest.fn().mockResolvedValue() }
        incyclistApp.enableScreensaver = jest.fn()
        incyclistApp.quitHooks = []
    })

    afterEach(() => {
        processKill.mockRestore()
        jest.useRealTimers()
    })

    describe('onBeforeQuit', () => {

        test('first trigger (isQuitting=false): prevents default, flushes, and re-triggers quit()', async () => {
            incyclistApp.quit = jest.fn()
            const e = { preventDefault: jest.fn() }

            await incyclistApp.onBeforeQuit(e)

            expect(e.preventDefault).toHaveBeenCalled()
            expect(incyclistApp.restAdapter.flush).toHaveBeenCalled()
            expect(incyclistApp.quit).toHaveBeenCalled()
        })

        test('already quitting (isQuitting=true): does not prevent default, does not flush or requit', async () => {
            incyclistApp.state.isQuitting = true
            incyclistApp.quit = jest.fn()
            const e = { preventDefault: jest.fn() }

            await incyclistApp.onBeforeQuit(e)

            expect(e.preventDefault).not.toHaveBeenCalled()
            expect(incyclistApp.restAdapter.flush).not.toHaveBeenCalled()
            expect(incyclistApp.quit).not.toHaveBeenCalled()
        })

        test('swallows flush errors and still requits when not already quitting', async () => {
            incyclistApp.restAdapter.flush = jest.fn().mockRejectedValue(new Error('boom'))
            incyclistApp.quit = jest.fn()
            const e = { preventDefault: jest.fn() }

            await expect(incyclistApp.onBeforeQuit(e)).resolves.not.toThrow()
            expect(incyclistApp.quit).toHaveBeenCalled()
        })
    })

    describe('onWindowAllClosed', () => {

        beforeEach(() => {
            incyclistApp.windowManager = { hasMainWindow: jest.fn(() => false), closeMainWindow: jest.fn() }
        })

        test('routes through quit() instead of calling app.quit() directly', () => {
            incyclistApp.quit = jest.fn()

            incyclistApp.onWindowAllClosed()

            expect(incyclistApp.quit).toHaveBeenCalled()
            expect(app.quit).not.toHaveBeenCalled()
        })

        test('is a safe no-op when a quit is already in progress (does not bypass the watchdog-protected quit())', async () => {
            incyclistApp.state.isQuitting = true

            incyclistApp.onWindowAllClosed()
            await Promise.resolve()

            // real quit() runs, but its own re-entrancy guard makes it a no-op
            expect(app.quit).not.toHaveBeenCalled()
        })

        test('closes the main window and re-enables the screensaver if still present', () => {
            incyclistApp.windowManager.hasMainWindow = jest.fn(() => true)
            incyclistApp.quit = jest.fn()

            incyclistApp.onWindowAllClosed()

            expect(incyclistApp.windowManager.closeMainWindow).toHaveBeenCalled()
            expect(incyclistApp.enableScreensaver).toHaveBeenCalled()
        })
    })

    describe('onWillQuit', () => {

        test('does not prevent default and does not call quit() again', () => {
            incyclistApp.quit = jest.fn()
            const e = { preventDefault: jest.fn() }

            incyclistApp.onWillQuit(e)

            expect(e.preventDefault).not.toHaveBeenCalled()
            expect(incyclistApp.quit).not.toHaveBeenCalled()
        })
    })

    describe('registerQuitHook / runQuitHooks', () => {

        test('runs registered hooks in order and awaits them', async () => {
            const order = []
            incyclistApp.registerQuitHook(async () => { await Promise.resolve(); order.push('first') })
            incyclistApp.registerQuitHook(() => { order.push('second') })

            await incyclistApp.runQuitHooks()

            expect(order).toEqual(['first', 'second'])
        })

        test('logs and continues if a hook throws, without skipping later hooks', async () => {
            const later = jest.fn()
            incyclistApp.registerQuitHook(() => { throw new Error('boom') })
            incyclistApp.registerQuitHook(later)

            await expect(incyclistApp.runQuitHooks()).resolves.not.toThrow()

            expect(later).toHaveBeenCalled()
            expect(logger.logEvent).toHaveBeenCalledWith(expect.objectContaining({message:'quit hook error'}))
        })
    })

    describe('quit', () => {

        test('is a no-op on re-entry when isQuitting is already true', async () => {
            incyclistApp.state.isQuitting = true

            await incyclistApp.quit()

            expect(app.quit).not.toHaveBeenCalled()
            expect(app.exit).not.toHaveBeenCalled()
        })

        test('runs registered quit hooks before terminating', async () => {
            const hook = jest.fn()
            incyclistApp.registerQuitHook(hook)

            await incyclistApp.quit()

            expect(hook).toHaveBeenCalled()
        })

        describe('termination step (after flush/shortcuts/screensaver cleanup)', () => {

            const withPlatform = (platform) => Object.defineProperty(process, 'platform', { value: platform })

            let originalPlatform
            let killSpy

            beforeEach(() => {
                originalPlatform = process.platform
                killSpy = jest.spyOn(process, 'kill').mockImplementation(() => {})
            })

            afterEach(() => {
                withPlatform(originalPlatform)
                killSpy.mockRestore()
            })

            test('on non-macOS: flushes, unregisters shortcuts, re-enables screensaver, and calls app.quit()', async () => {
                withPlatform('win32')

                await incyclistApp.quit()

                expect(incyclistApp.state.isQuitting).toBe(true)
                expect(incyclistApp.restAdapter.flush).toHaveBeenCalled()
                expect(globalShortcut.unregisterAll).toHaveBeenCalled()
                expect(incyclistApp.enableScreensaver).toHaveBeenCalled()
                expect(app.quit).toHaveBeenCalled()
                expect(killSpy).not.toHaveBeenCalled()
            })

            test('on macOS: never calls app.quit()/app.exit() - sends a real SIGKILL directly instead', async () => {
                withPlatform('darwin')

                await incyclistApp.quit()

                expect(incyclistApp.state.isQuitting).toBe(true)
                expect(incyclistApp.restAdapter.flush).toHaveBeenCalled()
                expect(globalShortcut.unregisterAll).toHaveBeenCalled()
                expect(incyclistApp.enableScreensaver).toHaveBeenCalled()
                expect(killSpy).toHaveBeenCalledWith(process.pid, 'SIGKILL')
                expect(app.quit).not.toHaveBeenCalled()
                expect(app.exit).not.toHaveBeenCalled()
            })
        })

        describe('watchdog (fires if quit hangs)', () => {

            const withPlatform = (platform) => Object.defineProperty(process, 'platform', { value: platform })

            let originalPlatform
            let killSpy

            beforeEach(() => {
                originalPlatform = process.platform
                killSpy = jest.spyOn(process, 'kill').mockImplementation(() => {})
                // make the flush hang forever so the try-block never reaches app.quit()
                incyclistApp.restAdapter.flush = jest.fn(() => new Promise(() => {}))
            })

            afterEach(() => {
                withPlatform(originalPlatform)
                killSpy.mockRestore()
            })

            test('on macOS: sends a real SIGKILL to itself, not app.exit()', async () => {
                withPlatform('darwin')

                incyclistApp.quit()
                await Promise.resolve()
                jest.advanceTimersByTime(2000)

                expect(killSpy).toHaveBeenCalledWith(process.pid, 'SIGKILL')
                expect(app.exit).not.toHaveBeenCalled()
            })

            test('on other platforms: still uses app.exit(), not SIGKILL - this deadlock is not known to occur there', async () => {
                withPlatform('win32')

                incyclistApp.quit()
                await Promise.resolve()
                jest.advanceTimersByTime(2000)

                expect(app.exit).toHaveBeenCalled()
                expect(killSpy).not.toHaveBeenCalled()
            })
        })
    })
})

describe('IncyclistApp - activate event (macOS)', () => {

    let incyclistApp

    beforeEach(() => {
        incyclistApp = Object.create(IncyclistApp.prototype)
        incyclistApp.logger = { logEvent: jest.fn() }
        incyclistApp.windowManager = { restoreMainWindow: jest.fn(), createMainWindow: jest.fn(), isMainWindowMinimized: jest.fn(() => false) }
    })

    test('brings back the main window if no window is visible, but never creates one', () => {
        incyclistApp.onActive(false)

        expect(incyclistApp.windowManager.restoreMainWindow).toHaveBeenCalledTimes(1)
        expect(incyclistApp.windowManager.createMainWindow).not.toHaveBeenCalled()
    })

    test('brings back a minimised main window, even if another window is visible', () => {
        incyclistApp.windowManager.isMainWindowMinimized.mockReturnValue(true)

        incyclistApp.onActive(true)

        expect(incyclistApp.windowManager.restoreMainWindow).toHaveBeenCalledTimes(1)
    })

    test('does nothing if the main window is not minimised and a window is visible', () => {
        incyclistApp.onActive(true)

        expect(incyclistApp.windowManager.restoreMainWindow).not.toHaveBeenCalled()
        expect(incyclistApp.windowManager.createMainWindow).not.toHaveBeenCalled()
    })
})

describe('IncyclistApp - session-created event', () => {

    test('does not log the electron session object (it would replace the session id of the log)', () => {
        const incyclistApp = Object.create(IncyclistApp.prototype)
        incyclistApp.session = 'abc'
        incyclistApp.logger = { logEvent: jest.fn(), setGlobal: jest.fn() }

        incyclistApp.onSessionCreated({ _events: {}, _eventsCount: 5 })

        const event = incyclistApp.logger.logEvent.mock.calls[0][0]
        expect(event).toEqual({ message: 'app event', event: 'session-created' })
        expect(incyclistApp.logger.setGlobal).toHaveBeenCalledWith({ session: 'abc' })
    })
})

describe('IncyclistApp - unhandled errors', () => {

    let consoleError

    beforeEach(() => {
        consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
    })

    afterEach(() => {
        consoleError.mockRestore()
    })

    test('are written to the log', () => {
        const incyclistApp = Object.create(IncyclistApp.prototype)
        incyclistApp.logger = { logEvent: jest.fn() }
        const err = new Error('boom')

        incyclistApp.logUnhandledError(err)

        expect(incyclistApp.logger.logEvent).toHaveBeenCalledWith({ message: 'unhandled exception', error: 'boom', stack: err.stack })
        expect(consoleError).not.toHaveBeenCalled()
    })

    test('are written to the console if there is no logger yet', () => {
        const incyclistApp = Object.create(IncyclistApp.prototype)

        incyclistApp.logUnhandledError(new Error('boom'))

        expect(consoleError).toHaveBeenCalled()
    })

    test('an exception in the logger does not cause another unhandled error', () => {
        const incyclistApp = Object.create(IncyclistApp.prototype)
        incyclistApp.logger = { logEvent: jest.fn(() => { throw new Error('logger failed') }) }

        expect(() => incyclistApp.logUnhandledError(new Error('boom'))).not.toThrow()
    })
})
