const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')
const { pipeline } = require('node:stream/promises')
const yauzl = require('yauzl')

const S_IFMT = 0o170000
const S_IFLNK = 0o120000

/** the archive is rejected if it unpacks to more than this (zip bombs) */
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024 * 1024
const DEFAULT_MAX_ENTRIES = 100000

class ArchiveError extends Error {
    constructor(code, message) {
        super(message)
        this.code = code
    }
}

const openZip = (file) => new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true, validateEntrySizes: true, autoClose: true }, (err, zip) => err ? reject(err) : resolve(zip))
})

const openEntry = (zip, entry) => new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => err ? reject(err) : resolve(stream))
})

/**
 * Where an entry goes, or an error if it would leave the target folder (zip-slip), is absolute or is a link.
 */
const targetOf = (root, entry) => {
    const name = entry.fileName
    if (name.includes('\0') || name.includes('\\') || path.isAbsolute(name) || /^[a-zA-Z]:/.test(name))
        throw new ArchiveError('unsafe-path', `unsafe entry name: ${name}`)

    const target = path.resolve(root, name)
    if (target !== root && !target.startsWith(root + path.sep))
        throw new ArchiveError('unsafe-path', `entry leaves the target folder: ${name}`)

    const mode = (entry.externalFileAttributes >>> 16) & S_IFMT
    if (mode === S_IFLNK)
        throw new ArchiveError('unsafe-link', `entry is a link: ${name}`)
    return target
}

const extractAll = (zip, root, { maxBytes, maxEntries }) => new Promise((resolve, reject) => {
    const result = { files: 0, bytes: 0 }
    let entries = 0

    const fail = (err) => { zip.close(); reject(err) }

    zip.on('error', fail)
    zip.on('end', () => resolve(result))
    zip.on('entry', async (entry) => {
        try {
            entries++
            if (entries > maxEntries)
                throw new ArchiveError('too-many-entries', `more than ${maxEntries} entries`)

            const target = targetOf(root, entry)
            if (entry.fileName.endsWith('/')) {
                await fsp.mkdir(target, { recursive: true })
            }
            else {
                result.bytes += entry.uncompressedSize
                if (result.bytes > maxBytes)
                    throw new ArchiveError('too-large', `more than ${maxBytes} bytes`)
                await fsp.mkdir(path.dirname(target), { recursive: true })
                await pipeline(await openEntry(zip, entry), fs.createWriteStream(target, { flags: 'wx' }))
                result.files++
            }
            zip.readEntry()
        }
        catch (err) {
            fail(err)
        }
    })
    zip.readEntry()
})

/**
 * Unpacks a ZIP file into `dest`.
 *
 * The files are unpacked into a temporary folder next to `dest` and the folder is renamed when everything is
 * there, so `dest` either holds the complete content or does not exist. Entries that would leave the folder
 * (zip-slip), absolute paths and links are refused, as are archives with too many or too large entries.
 *
 * @param {string} file the ZIP file
 * @param {string} dest the folder to create (must not exist unless `replace` is set)
 * @param {{ replace?: boolean, maxBytes?: number, maxEntries?: number }} [opts]
 * @returns {Promise<{files:number, bytes:number}>}
 */
const unzip = async (file, dest, opts = {}) => {
    const { replace = false, maxBytes = DEFAULT_MAX_BYTES, maxEntries = DEFAULT_MAX_ENTRIES } = opts
    const target = path.resolve(dest)
    const tmp = `${target}.tmp-${crypto.randomBytes(6).toString('hex')}`

    if (!replace && fs.existsSync(target))
        throw new ArchiveError('exists', `target exists: ${target}`)

    await fsp.mkdir(tmp, { recursive: true })
    try {
        const zip = await openZip(file)
        const result = await extractAll(zip, tmp, { maxBytes, maxEntries })
        if (replace)
            await fsp.rm(target, { recursive: true, force: true })
        await fsp.rename(tmp, target)
        return result
    }
    catch (err) {
        await fsp.rm(tmp, { recursive: true, force: true }).catch(() => { /* nothing left to clean */ })
        throw err
    }
}

module.exports = { unzip, ArchiveError }
