jest.mock('electron', () => ({ ipcMain: { handle: jest.fn(), on: jest.fn() }, app: {} }))
jest.mock('../utils', () => ({ ipcHandle: jest.fn(), ipcCall: jest.fn() }))
jest.mock('./unzip')

const { unzip } = require('./unzip')
const ArchiveFeature = require('./feature')

describe('ArchiveFeature.unzip', () => {
    let feature
    beforeEach(() => { jest.resetAllMocks(); feature = new ArchiveFeature() })

    test('returns the outcome', async () => {
        unzip.mockResolvedValue({ files: 3, bytes: 30 })
        expect(await feature.unzip('/a.zip', '/out', { replace: true })).toEqual({ success: true, files: 3, bytes: 30 })
        expect(unzip).toHaveBeenCalledWith('/a.zip', '/out', { replace: true })
    })

    test('an error is returned, not thrown (it has to cross the IPC boundary)', async () => {
        const err = new Error('entry leaves the target folder')
        err.code = 'unsafe-path'
        unzip.mockRejectedValue(err)
        expect(await feature.unzip('/a.zip', '/out')).toEqual({ success: false, error: { code: 'unsafe-path', message: 'entry leaves the target folder' } })
    })

    test('announces the capability', () => {
        const spec = { registerFeatures: jest.fn() }
        feature.registerRenderer(spec, {})
        expect(spec.registerFeatures).toHaveBeenCalledWith(['archive', 'archive-unzip'])
    })
})
