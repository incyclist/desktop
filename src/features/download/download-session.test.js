const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const DownloadSession = require('./download-session')

const logger = { set: jest.fn(), logEvent: jest.fn() }
const BODY = Buffer.alloc(2 * 1024 * 1024, 'a')
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms))

describe('DownloadSession', () => {

    let dir, server, url, handler

    beforeEach(async () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-session-'))
        handler = (_req, res) => { res.writeHead(200, { 'content-length': BODY.length }); res.end(BODY) }
        server = http.createServer((req, res) => handler(req, res))
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
        url = `http://127.0.0.1:${server.address().port}/video.mp4`
    })

    afterEach(async () => {
        server.closeAllConnections()
        await new Promise(resolve => server.close(resolve))
        fs.rmSync(dir, { recursive: true, force: true })
    })

    const start = (file) => {
        const session = new DownloadSession('1', url, file, { noIPC: true, logger })
        const result = new Promise(resolve => {
            session.on('done', () => resolve('done'))
            session.on('error', (err) => resolve(`error: ${err.message}`))
        })
        session.start()
        return { session, result }
    }

    // the server sends a part of the video and then drops the connection
    const dropConnection = () => {
        handler = (_req, res) => { res.writeHead(200, { 'content-length': BODY.length }); res.write(BODY.subarray(0, 1024)); setTimeout(() => res.destroy(), 50) }
    }

    test('a complete download is moved to its name, no part file is left', async () => {
        const file = path.join(dir, 'video.mp4')

        const { result } = start(file)

        expect(await result).toBe('done')
        expect(fs.statSync(file).size).toBe(BODY.length)
        expect(fs.existsSync(`${file}.part`)).toBe(false)
    })

    test('a complete download replaces a file that existed before', async () => {
        const file = path.join(dir, 'video.mp4')
        fs.writeFileSync(file, 'old')

        const { result } = start(file)

        expect(await result).toBe('done')
        expect(fs.statSync(file).size).toBe(BODY.length)
    })

    test('a failed download keeps the file that existed before and removes the part file', async () => {
        const file = path.join(dir, 'video.mp4')
        fs.writeFileSync(file, 'complete video')
        dropConnection()

        const { result } = start(file)

        expect(await result).toBe('error: connection lossed')
        await wait(100)
        expect(fs.readFileSync(file, 'utf8')).toBe('complete video')
        expect(fs.existsSync(`${file}.part`)).toBe(false)
    })

    test('a failed download leaves no file behind if there was none', async () => {
        const file = path.join(dir, 'video.mp4')
        dropConnection()

        const { result } = start(file)

        await result
        await wait(100)
        expect(fs.readdirSync(dir)).toEqual([])
    })

    test('a stopped download keeps the file that existed before and removes the part file', async () => {
        const file = path.join(dir, 'video.mp4')
        fs.writeFileSync(file, 'complete video')
        handler = (_req, res) => { res.writeHead(200, { 'content-length': BODY.length }); res.write(BODY.subarray(0, 1024)) }

        const { session } = start(file)
        await wait(150)
        session.stop()
        await wait(150)

        expect(fs.readFileSync(file, 'utf8')).toBe('complete video')
        expect(fs.existsSync(`${file}.part`)).toBe(false)
    })
})
