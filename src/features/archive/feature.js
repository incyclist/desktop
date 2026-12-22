const { ipcMain } = require('electron')
const { ipcHandle, ipcCall } = require('../utils')
const Feature = require('../base')
const { unzip } = require('./unzip')

/**
 * Unpacks archives (the ZIP of a downloaded 3D world). The renderer only gets the outcome; an error is
 * returned as `{ error: { code, message } }` so that it survives the IPC boundary.
 */
class ArchiveFeature extends Feature {
    static _instance

    static getInstance() {
        if (!ArchiveFeature._instance)
            ArchiveFeature._instance = new ArchiveFeature()
        return ArchiveFeature._instance
    }

    async unzip(file, dest, opts) {
        try {
            const res = await unzip(file, dest, opts)
            return { success: true, ...res }
        }
        catch (err) {
            return { success: false, error: { code: err.code ?? 'unzip-failed', message: err.message } }
        }
    }

    register(_props) {
        ipcHandle('archive-unzip', this.unzip.bind(this), ipcMain)
    }

    registerRenderer(spec, ipcRenderer) {
        spec.archive = {}
        spec.archive.unzip = ipcCall('archive-unzip', ipcRenderer)

        spec.registerFeatures(['archive', 'archive-unzip'])
    }
}

module.exports = ArchiveFeature
