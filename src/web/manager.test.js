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
