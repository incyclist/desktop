const mockSetPath = jest.fn()
jest.mock('electron', () => ({
    app: { getPath: jest.fn(() => 'test/out'), setPath: mockSetPath },
    ipcMain: { on: jest.fn() }
}))
jest.mock('./index', () => ({
    ...jest.requireActual('./index'),
    checkDir: jest.fn(),
    getAppDirectory: jest.fn(() => 'test/out/Incyclist/profiles/example.org')
}))

const fs = require('node:fs')
const AppSettings = require('../features/AppSettings')
const { getCustomDomain, setCustomDomain } = require('./backend')
const { checkDir } = require('./index')
const { setupProfile } = require('./profile')

describe('setupProfile', () => {

    beforeEach(() => {
        jest.spyOn(AppSettings, 'getRootSettingsFileName').mockReturnValue('settings.json')
        jest.spyOn(fs, 'readFileSync').mockReturnValue('{}')
        jest.spyOn(console, 'log').mockImplementation(() => {})
    })

    afterEach(() => {
        jest.restoreAllMocks()
        jest.clearAllMocks()
        setCustomDomain(undefined)
    })

    test('keeps the default profile without a custom domain', () => {
        setupProfile([])

        expect(getCustomDomain()).toBeUndefined()
        expect(mockSetPath).not.toHaveBeenCalled()
    })

    test('moves the user data into the profile of the domain given as launch argument', () => {
        setupProfile(['--backend-domain=example.org'])

        expect(getCustomDomain()).toBe('example.org')
        expect(checkDir).toHaveBeenCalledWith('test/out/Incyclist/profiles/example.org')
        expect(mockSetPath).toHaveBeenCalledWith('userData', 'test/out/Incyclist/profiles/example.org')
    })

    test('reads the domain from the settings backup if the settings are broken', () => {
        fs.readFileSync.mockImplementation((name) => name.endsWith('.backup') ? '{"DOMAIN":"example.org"}' : '{broken')

        setupProfile([])

        expect(getCustomDomain()).toBe('example.org')
    })

    test('does not start with an invalid domain', () => {
        expect(() => setupProfile(['--backend-domain=https://example.org'])).toThrow('invalid backend domain')
        expect(mockSetPath).not.toHaveBeenCalled()
    })
})
