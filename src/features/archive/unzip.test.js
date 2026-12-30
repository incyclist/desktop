const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const zlib = require('node:zlib')
const { unzip } = require('./unzip')

const crc32 = (buf) => zlib.crc32(buf)

/** minimal ZIP writer (stored entries) so that tests can also build hostile archives */
const buildZip = (entries) => {
    const parts = []
    const central = []
    let offset = 0
    for (const e of entries) {
        const name = Buffer.from(e.name)
        const data = Buffer.from(e.data ?? '')
        const crc = crc32(data)
        const local = Buffer.alloc(30)
        local.writeUInt32LE(0x04034b50, 0)
        local.writeUInt16LE(20, 4)
        local.writeUInt32LE(crc, 14)
        local.writeUInt32LE(data.length, 18)
        local.writeUInt32LE(data.length, 22)
        local.writeUInt16LE(name.length, 26)
        parts.push(local, name, data)

        const cd = Buffer.alloc(46)
        cd.writeUInt32LE(0x02014b50, 0)
        cd.writeUInt16LE(0x031e, 4)
        cd.writeUInt16LE(20, 6)
        cd.writeUInt32LE(crc, 16)
        cd.writeUInt32LE(data.length, 20)
        cd.writeUInt32LE(data.length, 24)
        cd.writeUInt16LE(name.length, 28)
        cd.writeUInt32LE(((e.mode ?? 0o100644) << 16) >>> 0, 38)
        cd.writeUInt32LE(offset, 42)
        central.push(cd, name)
        offset += local.length + name.length + data.length
    }
    const cdBuf = Buffer.concat(central)
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50, 0)
    end.writeUInt16LE(entries.length, 8)
    end.writeUInt16LE(entries.length, 10)
    end.writeUInt32LE(cdBuf.length, 12)
    end.writeUInt32LE(offset, 16)
    return Buffer.concat([...parts, cdBuf, end])
}

describe('unzip', () => {
    let dir

    const zipOf = (entries) => {
        const file = path.join(dir, 'in.zip')
        fs.writeFileSync(file, buildZip(entries))
        return file
    }
    const leftovers = () => fs.readdirSync(dir).filter(n => n.includes('.tmp-'))

    beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unzip-test-')) })
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }) })

    test('unpacks files and folders', async () => {
        const file = zipOf([
            { name: 'w/', data: '', mode: 0o040755 },
            { name: 'w/world.json', data: '{"a":1}' },
            { name: 'w/chunks/n0.glb', data: 'glb' }
        ])
        const dest = path.join(dir, 'out')

        const res = await unzip(file, dest)

        expect(res).toEqual({ files: 2, bytes: 10 })
        expect(fs.readFileSync(path.join(dest, 'w/world.json'), 'utf8')).toBe('{"a":1}')
        expect(fs.readFileSync(path.join(dest, 'w/chunks/n0.glb'), 'utf8')).toBe('glb')
        expect(leftovers()).toEqual([])
    })

    test('refuses an entry that leaves the folder (zip-slip); nothing is left behind', async () => {
        const file = zipOf([{ name: 'ok.txt', data: 'x' }, { name: '../evil.txt', data: 'x' }])
        const dest = path.join(dir, 'out')

        await expect(unzip(file, dest)).rejects.toBeDefined()

        expect(fs.existsSync(dest)).toBe(false)
        expect(fs.existsSync(path.join(dir, 'evil.txt'))).toBe(false)
        expect(leftovers()).toEqual([])
    })

    test('refuses absolute paths, backslashes and links', async () => {
        for (const entry of [{ name: '/etc/x', data: 'x' }, { name: 'a\\..\\b', data: 'x' }, { name: 'link', data: 'target', mode: 0o120777 }]) {
            const dest = path.join(dir, 'out')
            await expect(unzip(zipOf([entry]), dest)).rejects.toBeDefined()
            expect(fs.existsSync(dest)).toBe(false)
        }
        expect(leftovers()).toEqual([])
    })

    test('refuses archives that are too large or have too many entries', async () => {
        const file = zipOf([{ name: 'a', data: '12345' }, { name: 'b', data: '12345' }])
        await expect(unzip(file, path.join(dir, 'o1'), { maxBytes: 8 })).rejects.toMatchObject({ code: 'too-large' })
        await expect(unzip(file, path.join(dir, 'o2'), { maxEntries: 1 })).rejects.toMatchObject({ code: 'too-many-entries' })
        expect(leftovers()).toEqual([])
    })

    test('an existing target is not touched unless replace is set', async () => {
        const dest = path.join(dir, 'out')
        fs.mkdirSync(dest)
        fs.writeFileSync(path.join(dest, 'old.txt'), 'old')
        const file = zipOf([{ name: 'new.txt', data: 'new' }])

        await expect(unzip(file, dest)).rejects.toMatchObject({ code: 'exists' })
        expect(fs.existsSync(path.join(dest, 'old.txt'))).toBe(true)

        await unzip(file, dest, { replace: true })
        expect(fs.existsSync(path.join(dest, 'old.txt'))).toBe(false)
        expect(fs.readFileSync(path.join(dest, 'new.txt'), 'utf8')).toBe('new')
    })

    test('a file that is not a ZIP fails cleanly', async () => {
        const file = path.join(dir, 'bad.zip')
        fs.writeFileSync(file, 'not a zip')
        await expect(unzip(file, path.join(dir, 'out'))).rejects.toBeDefined()
        expect(leftovers()).toEqual([])
    })
})
