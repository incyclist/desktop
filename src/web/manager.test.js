jest.mock('./pages/loading', () => jest.fn())
jest.mock('./pages/oauth', () => jest.fn())
jest.mock('./pages/main', () => jest.fn(function () { this.win = {} }))

const MainWindow = require('./pages/main')
const WindowManager = require('./manager')

describe('WindowManager - createMainWindow', () => {

    let manager

    beforeEach(() => {
        jest.clearAllMocks()
        manager = new WindowManager({})
    })

    test('creates the main window', () => {
        manager.createMainWindow()

        expect(MainWindow).toHaveBeenCalledTimes(1)
        expect(manager.hasMainWindow()).toBe(true)
    })

    test('keeps the existing main window instead of opening a second one', () => {
        manager.createMainWindow()
        const first = manager.getMainWindow()
        manager.createMainWindow()

        expect(MainWindow).toHaveBeenCalledTimes(1)
        expect(manager.getMainWindow()).toBe(first)
    })

    test('creates a new main window after the previous one was closed', () => {
        manager.createMainWindow()
        manager.getMainWindow().win = undefined
        manager.createMainWindow()

        expect(MainWindow).toHaveBeenCalledTimes(2)
    })
})

describe('WindowManager - restoreMainWindow', () => {

    let manager
    let win

    beforeEach(() => {
        win = { isMinimized: jest.fn(() => true), restore: jest.fn(), show: jest.fn() }
        manager = new WindowManager({})
        manager.mainWindow = { win, isReady: true }
    })

    test('restores a minimised window', () => {
        manager.restoreMainWindow()

        expect(win.restore).toHaveBeenCalled()
        expect(win.show).toHaveBeenCalled()
    })

    test('shows a hidden window', () => {
        win.isMinimized.mockReturnValue(false)
        manager.restoreMainWindow()

        expect(win.restore).not.toHaveBeenCalled()
        expect(win.show).toHaveBeenCalled()
    })

    test('does not show a window that is still loading', () => {
        manager.mainWindow.isReady = false
        manager.restoreMainWindow()

        expect(win.show).not.toHaveBeenCalled()
    })

    test('does nothing without an open main window', () => {
        manager.mainWindow.win = undefined
        expect(() => manager.restoreMainWindow()).not.toThrow()

        manager.mainWindow = undefined
        expect(() => manager.restoreMainWindow()).not.toThrow()
    })
})
