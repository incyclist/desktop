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

    describe('continue an interrupted download', () => {

        // a body with a pattern, so that a wrongly assembled file can be told from the right one
        const VIDEO = Buffer.from(Array.from({ length: 2 * 1024 * 1024 }, (_v, i) => i % 251))
        const OFFSET = 700 * 1024
        let requests

        /** a server that supports ranges; `etag` is what it knows the video by */
        const rangeServer = (etag = '"v1"', { ignoreRange = false, status } = {}) => {
            handler = (req, res) => {
                requests.push({ range: req.headers.range, ifRange: req.headers['if-range'] })
                const match = /^bytes=(\d+)-$/.exec(req.headers.range ?? '')
                if (status === 416) { res.writeHead(416); res.end(); return }
                if (!ignoreRange && match && req.headers['if-range'] === etag) {
                    const start = Number(match[1])
                    res.writeHead(206, { etag, 'content-length': VIDEO.length - start, 'content-range': `bytes ${start}-${VIDEO.length - 1}/${VIDEO.length}` })
                    res.end(VIDEO.subarray(start))
                    return
                }
                res.writeHead(200, { etag, 'content-length': VIDEO.length })
                res.end(VIDEO)
            }
        }

        /** what the app leaves behind if it is terminated: the part file and the version it was loaded from */
        const leftOver = (file, validator = '"v1"') => {
            fs.writeFileSync(`${file}.part`, VIDEO.subarray(0, OFFSET))
            if (validator)
                fs.writeFileSync(`${file}.part.json`, JSON.stringify({ validator }))
        }

        beforeEach(() => { requests = [] })

        test('loads only the missing part and moves the complete video to its name', async () => {
            const file = path.join(dir, 'video.mp4')
            leftOver(file)
            rangeServer()

            const { result } = start(file)

            expect(await result).toBe('done')
            expect(requests).toEqual([{ range: `bytes=${OFFSET}-`, ifRange: '"v1"' }])
            expect(fs.readFileSync(file).equals(VIDEO)).toBe(true)
            expect(fs.readdirSync(dir)).toEqual(['video.mp4'])
        })

        test('reports the progress of the whole video', async () => {
            const file = path.join(dir, 'video.mp4')
            leftOver(file)
            rangeServer()
            const session = new DownloadSession('1', url, file, { noIPC: true, logger })
            const received = []
            session.on('progress', (_pct, _speed, _text, bytes) => received.push(bytes))
            const done = new Promise(resolve => session.on('done', resolve))

            session.start()
            await done

            expect(Math.min(...received)).toBeGreaterThan(OFFSET)
            expect(Math.max(...received)).toBeLessThanOrEqual(VIDEO.length)
        })

        test('loads the video from its start if it changed on the server', async () => {
            const file = path.join(dir, 'video.mp4')
            leftOver(file, '"old"')
            rangeServer('"new"')

            const { result } = start(file)

            expect(await result).toBe('done')
            expect(fs.readFileSync(file).equals(VIDEO)).toBe(true)
        })

        test('loads the video from its start if the server ignores the range', async () => {
            const file = path.join(dir, 'video.mp4')
            leftOver(file)
            rangeServer('"v1"', { ignoreRange: true })

            const { result } = start(file)

            expect(await result).toBe('done')
            expect(fs.readFileSync(file).equals(VIDEO)).toBe(true)
        })

        test('loads the video from its start if the range is not satisfiable', async () => {
            const file = path.join(dir, 'video.mp4')
            leftOver(file)
            rangeServer('"v1"', { status: 416 })
            let calls = 0
            const first = handler
            handler = (req, res) => { calls++; if (calls === 1) return first(req, res); rangeServer(); handler(req, res) }

            const { result } = start(file)

            expect(await result).toBe('done')
            expect(requests).toHaveLength(2)
            expect(requests[1].range).toBeUndefined()
            expect(fs.readFileSync(file).equals(VIDEO)).toBe(true)
        })

        test('does not continue a part file that has no record of its version', async () => {
            const file = path.join(dir, 'video.mp4')
            leftOver(file, null)
            rangeServer()

            const { result } = start(file)

            expect(await result).toBe('done')
            expect(requests[0].range).toBeUndefined()
            expect(fs.readFileSync(file).equals(VIDEO)).toBe(true)
        })

        test('a download that is stopped by the user does not leave anything to continue', async () => {
            const file = path.join(dir, 'video.mp4')
            handler = (_req, res) => { res.writeHead(200, { etag: '"v1"', 'content-length': VIDEO.length }); res.write(VIDEO.subarray(0, 1024)) }

            const { session } = start(file)
            await wait(150)
            session.stop()
            await wait(150)

            expect(fs.readdirSync(dir)).toEqual([])
        })

        test('a download that failed does not leave anything to continue', async () => {
            const file = path.join(dir, 'video.mp4')
            handler = (_req, res) => { res.writeHead(200, { etag: '"v1"', 'content-length': VIDEO.length }); res.write(VIDEO.subarray(0, 1024)); setTimeout(() => res.destroy(), 50) }

            const { result } = start(file)

            await result
            await wait(100)
            expect(fs.readdirSync(dir)).toEqual([])
        })
    })
})
