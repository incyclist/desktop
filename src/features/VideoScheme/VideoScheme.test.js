const {getNiceValue} = require('./VideoScheme')
const VideoScheme = require('./VideoScheme')
const Support = require('./ffmpeg')
const os = require('os')
const path = require('path')
const EventEmitter = require('events')

jest.mock('fluent-ffmpeg');
const ffmpegMock = require('fluent-ffmpeg');

describe ( 'VideoScheme', ()=>{

    describe ('constructor',()=>{
        let ffmpeg,org

        beforeEach( ()=> {
            ffmpeg = Support.getInstance();
            org = ffmpeg.init
            ffmpeg.init = jest.fn();
            ffmpeg.ready = jest.fn()
        })
        afterEach( ()=> {
            ffmpeg.init = org;
            
        })
        test('creates instance with logger and empty proc/progress/segments', () => {
            const vs = new VideoScheme();
            expect(vs.proc).toEqual({});
            expect(vs.progress).toEqual({});
            expect(vs.segments).toEqual({});
        });

        test('initFFMeg() sets ffmpegSupport', () => {
            const vs = new VideoScheme();
            vs.initFFMeg();
            expect(vs.ffmpegSupport).toBeDefined();
            expect(ffmpeg.init).toHaveBeenCalled();
        });
    })

    describe('#getNiceValue()', () => {
        let v;
        beforeAll(() => { v = new VideoScheme(); });

        test('default', () => { expect(v.getNiceValue()).toBe(0) });
        test('100%',    () => { expect(v.getNiceValue(100)).toBe(-20) });
        test('0%',      () => { expect(v.getNiceValue(0)).toBe(20) });
        test('200% clamps to 100%', () => { expect(v.getNiceValue(200)).toBe(-20) });
        test('-100% clamps to 0%', () => { expect(v.getNiceValue(-100)).toBe(20) });
    });

    describe('screenshot', () => {        
        let v, cmdMock;

        const sleep = async(ms)=> new Promise( done=>setTimeout(done,ms))

        beforeEach(() => {
            // Build a chainable fluent-ffmpeg mock
            cmdMock = {
                addOutputOptions: jest.fn().mockReturnThis(),
                addOption: jest.fn().mockReturnThis(),
                output: jest.fn().mockReturnThis(),
                on: jest.fn().mockReturnThis(),
                run: jest.fn(),
                
            };
            // Capture 'end' and 'error' callbacks so we can trigger them
            cmdMock.on.mockImplementation((event, cb) => {
                cmdMock._handlers = cmdMock._handlers || {};
                cmdMock._handlers[event] = cb;
                return cmdMock;
            });

            ffmpegMock.mockReturnValue(cmdMock);

            v = new VideoScheme();
            v.ffmpegSupport = { ready: jest.fn().mockResolvedValue(true) };
        });

        test('valid file:// URL resolves with preview path', async () => {
            const promise = v.screenshot('file:///testdata/sample.avi');

            await sleep(0)
            cmdMock._handlers['end'](); // simulate ffmpeg success
            const res = await promise;
            expect(res).toBe('file:///testdata/sample_preview.png');
        });

        test('http URL uses tmpdir as output folder', async () => {
            const promise = v.screenshot('https://example.com/ES_MenorcaDemo.mp4');
            await sleep(0)

            cmdMock._handlers['end']();
            const res = await promise;
            expect(res).toBe('file://' + path.join(os.tmpdir(), 'ES_MenorcaDemo_preview.png'));
        });

        test('outDir option overrides output folder', async () => {
            const outDir = os.tmpdir();
            const promise = v.screenshot('file:///testdata/sample.avi', { outDir });
            await sleep(0)

            cmdMock._handlers['end']();
            const res = await promise;
            expect(res).toBe('file://' + path.join(outDir, 'sample_preview.png'));
        });

        test('ffmpeg error rejects with parsed message', async () => {
            const promise = v.screenshot('file:///testdata/sample.avi');
            await sleep(0)

            cmdMock._handlers['error'](new Error('pipe:0: No such file or directory'));
            await expect(promise).rejects.toThrow('No such file or directory');
        });

        test('invalid data error rejects with correct message', async () => {
            const promise = v.screenshot('file:///testdata/success.zip');
            await sleep(0)

            cmdMock._handlers['error'](new Error('something: Invalid data found when processing input'));
            await expect(promise).rejects.toThrow('Invalid data found when processing input');
        });
    });
    describe('convertToFile', () => {
        let v;

        beforeEach(() => {
            v = new VideoScheme();
            v.ffmpegSupport = { ready: jest.fn().mockResolvedValue(true) };
        });

        test('h264 file uses convertFast path', async () => {
            v.getCodec = jest.fn().mockResolvedValue('h264');
            v.convertFast = jest.fn();
            v.convertSlow = jest.fn();

            const emitter = v.convertToFile('file:///testdata/sample.avi', { outDir: os.tmpdir() });
            // Let the internal convert() promise settle
            await new Promise(r => setImmediate(r));

            expect(v.convertFast).toHaveBeenCalled();
            expect(v.convertSlow).not.toHaveBeenCalled();
        });

        test('non-h264 file uses convertSlow path', async () => {
            v.getCodec = jest.fn().mockResolvedValue('mpeg4');
            v.convertFast = jest.fn();
            v.convertSlow = jest.fn();

            v.convertToFile('file:///testdata/sample.avi', { outDir: os.tmpdir() });
            await new Promise(r => setImmediate(r));

            expect(v.convertSlow).toHaveBeenCalled();
        });

        test('enforceSlow skips getCodec and uses convertSlow', async () => {
            v.getCodec = jest.fn();
            v.convertSlow = jest.fn();

            v.convertToFile('file:///testdata/sample.avi', { enforceSlow: true });
            await new Promise(r => setImmediate(r));

            expect(v.getCodec).not.toHaveBeenCalled();
            expect(v.convertSlow).toHaveBeenCalled();
        });

        test('emitter fires conversion.error when the conversion cannot be started', async () => {
            v.getCodec = jest.fn().mockResolvedValue('mpeg4');
            v.convertSlow = jest.fn().mockRejectedValue(new Error('ffmpeg not available'));

            const err = await new Promise((resolve) => {
                v.convertToFile('file:///testdata/sample.avi', { outDir: os.tmpdir() })
                    .once('conversion.error', resolve)
            });

            expect(err.message).toBe('ffmpeg not available');
        });

        test('emitter fires conversion.done on success', async () => {
            v.getCodec = jest.fn().mockResolvedValue('h264');
            v.convertFast = jest.fn().mockImplementation((emitter) => {
                setImmediate(() => emitter.emit('conversion.done', 'file:///tmp/sample.mp4'));
            });

            const result = await new Promise((resolve, reject) => {
                v.convertToFile('file:///testdata/sample.avi', { outDir: os.tmpdir() })
                    .once('conversion.done', resolve)
                    .once('conversion.error', reject);
            });

            expect(result).toBe('file:///tmp/sample.mp4');
        });
    });
    describe('getCodec',()=>{
        let v, cmdMock;

        beforeEach(() => {
            cmdMock = {
                on: jest.fn().mockReturnThis(),
                native: jest.fn().mockReturnThis(),
                duration: jest.fn().mockReturnThis(),
                noAudio: jest.fn().mockReturnThis(),
                videoCodec: jest.fn().mockReturnThis(),
                format: jest.fn().mockReturnThis(),
                pipe: jest.fn().mockReturnValue({ on: jest.fn() }),
            };
            cmdMock.on.mockImplementation((event, cb) => {
                cmdMock._handlers = cmdMock._handlers || {};
                cmdMock._handlers[event] = cb;
                return cmdMock;
            });
            ffmpegMock.mockReturnValue(cmdMock);

            v = new VideoScheme();
            v.ffmpegSupport = { ready: jest.fn().mockResolvedValue(true) };
            // mock run() to resolve immediately
            v.run = jest.fn().mockResolvedValue({});
        });
        test('file AVI',async ()=>{
            v.run.mockImplementationOnce(async (cmd) => {
                cmd._handlers['codecData']({ video: 'h264 (High)' });
            });
            const res = await v.getCodec('file:///testdata/sample.avi')
            expect(res).toBe('h264')
        })
        test('URL AVI',async ()=>{
            v.run.mockImplementationOnce(async (cmd) => {
                cmd._handlers['codecData']({ video: 'h264 (High)' });
            });
            const res = await v.getCodec('https://www.engr.colostate.edu/me/facil/dynamics/files/drop.avi')
            expect(res).toBe('h264')
        })
                

    })


    describe('audio', () => {
        const fs = require('fs')
        const { PassThrough } = require('stream')
        let v, cmdMock

        beforeEach(() => {
            const chain = ['addOutputOptions','outputOptions','videoCodec','audioCodec','audioBitrate','noAudio','format','on']
            cmdMock = {}
            chain.forEach( fn => { cmdMock[fn] = jest.fn().mockReturnValue(cmdMock) })
            cmdMock.pipe = jest.fn().mockReturnValue({ pipe: jest.fn() })
            ffmpegMock.mockReturnValue(cmdMock)

            v = new VideoScheme()
            v.ffmpegSupport = { ready: jest.fn().mockResolvedValue(true), isSupported: jest.fn().mockReturnValue(true) }
            v.save = jest.fn()
        })

        afterEach(() => {
            jest.restoreAllMocks()
        })

        test('convertSlow keeps audio as AAC', async () => {
            await v.convertSlow(new EventEmitter(), 'file:///testdata/sample.avi', { outDir: os.tmpdir() })

            expect(cmdMock.audioCodec).toHaveBeenCalledWith('aac')
            expect(cmdMock.audioBitrate).toHaveBeenCalledWith('128k')
            expect(cmdMock.noAudio).not.toHaveBeenCalled()
            expect(v.save).toHaveBeenCalled()
        })

        test('convertFast copies video but re-encodes audio as AAC', async () => {
            await v.convertFast(new EventEmitter(), 'file:///testdata/sample.avi', { outDir: os.tmpdir() })

            expect(cmdMock.videoCodec).toHaveBeenCalledWith('copy')
            expect(cmdMock.audioCodec).toHaveBeenCalledWith('aac')
            expect(cmdMock.audioCodec).not.toHaveBeenCalledWith('copy')
            expect(cmdMock.noAudio).not.toHaveBeenCalled()
        })

        describe('convertRequest (streaming)', () => {
            let event

            const startConversion = async (props) => {
                v.convertRequest(event, 'call-1', 'video:///testdata/sample.avi', props)
                await new Promise(r => setImmediate(r))
            }

            beforeEach(() => {
                jest.spyOn(fs, 'existsSync').mockReturnValue(true)
                jest.spyOn(fs, 'createReadStream').mockReturnValue(new PassThrough())
                event = { sender: { send: jest.fn() } }
            })

            test('strips audio by default (renderer MediaSource expects video only)', async () => {
                await startConversion({})

                expect(cmdMock.noAudio).toHaveBeenCalled()
                expect(cmdMock.audioCodec).not.toHaveBeenCalled()
                expect(event.sender.send).toHaveBeenCalledWith('video-convert:response:call-1', { success: true, data: { id: 'call-1' } }, undefined)
            })

            test('reports the MIME type of the stream with the started event', async () => {
                const outPipe = jest.fn()
                cmdMock.pipe = jest.fn().mockReturnValue({ pipe: outPipe })

                await startConversion({ audio: true })

                const mp4frag = outPipe.mock.calls[0][0]
                const mime = 'video/mp4; codecs="avc1.64001F, mp4a.40.2"'
                Object.defineProperty(mp4frag, 'initialization', { value: Buffer.from('init') })
                Object.defineProperty(mp4frag, 'mime', { value: mime })
                mp4frag.emit('initialized')

                expect(event.sender.send).toHaveBeenCalledWith('video-convert:started:call-1', { mime })
            })

            describe('back-pressure', () => {
                // starts a conversion and returns a function that adds a converted segment of the given duration
                const start = async (props = {}) => {
                    const outPipe = jest.fn()
                    cmdMock.pipe = jest.fn().mockReturnValue({ pipe: outPipe })
                    await startConversion(props)
                    const mp4frag = outPipe.mock.calls[0][0]
                    Object.defineProperty(mp4frag, 'initialization', { value: Buffer.from('init') })
                    Object.defineProperty(mp4frag, 'mime', { value: 'video/mp4' })
                    mp4frag.emit('initialized')
                    return (duration) => mp4frag.emit('segment', { segment: Buffer.from('seg'), duration, sequence: 1, timestamp: 0, keyframe: true })
                }
                const gate = () => v.progress['call-1'].gate

                test('holds the input back once 10 minutes of video are waiting for the player', async () => {
                    const add = await start()

                    add(300)
                    expect(gate().isClosed()).toBe(false)
                    add(300)
                    expect(gate().isClosed()).toBe(true)
                })

                test('the limit can be set with maxQueuedSeconds', async () => {
                    const add = await start({ maxQueuedSeconds: 20 })

                    add(10)
                    expect(gate().isClosed()).toBe(false)
                    add(10)
                    expect(gate().isClosed()).toBe(true)
                })

                test('resumes when next() has drained the queue to half the limit', async () => {
                    const add = await start({ maxQueuedSeconds: 20 })
                    add(10); add(10)
                    expect(gate().isClosed()).toBe(true)

                    await v.next('call-1')   // init segment, no duration
                    expect(gate().isClosed()).toBe(true)
                    await v.next('call-1')   // 10 s left = half
                    expect(gate().isClosed()).toBe(false)
                })

                test('next() still answers while the conversion is held back', async () => {
                    const add = await start({ maxQueuedSeconds: 10 })
                    add(10)
                    expect(gate().isClosed()).toBe(true)

                    await expect(v.next('call-1')).resolves.toEqual(expect.any(String))
                    await expect(v.next('call-1')).resolves.toEqual(expect.any(String))
                })

                test('stop() releases a held-back input and closes the file', async () => {
                    const add = await start({ maxQueuedSeconds: 10 })
                    add(10)
                    const g = gate()
                    const inStream = v.progress['call-1'].inStream
                    v.proc['call-1'] = { kill: jest.fn() }

                    v.stop({ sender: { send: jest.fn() } }, 'x', 'call-1')

                    expect(g.isClosed()).toBe(false)
                    expect(inStream.destroyed).toBe(true)
                })

                test('the gate stops reading its source while closed and passes data again when opened', async () => {
                    const { PassThrough } = require('stream')
                    const source = new PassThrough({ highWaterMark: 1 })
                    const g = require('./VideoScheme').createGate()
                    const out = []
                    g.on('data', c => out.push(c.toString()))
                    source.pipe(g)

                    g.close()
                    source.write('a'); source.write('b'); source.write('c')
                    await new Promise(r => setImmediate(r))
                    expect(out).toEqual(['a'])

                    g.open()
                    await new Promise(r => setImmediate(r))
                    expect(out.join('')).toContain('b')
                })
            })

            describe('late "Output stream closed" error', () => {
                const handler = (name) => cmdMock.on.mock.calls.find(c => c[0]===name)[1]
                const sentKeys = () => event.sender.send.mock.calls.map(c => c[0])

                test('after the converted stream ended: sends done, no error', async () => {
                    await startConversion({ progressInterval: 1 })
                    const convertStream = cmdMock.pipe.mock.calls[0][0]
                    const clear = jest.spyOn(global, 'clearInterval')

                    convertStream.emit('end')
                    handler('error')(new Error('Output stream closed'))

                    expect(sentKeys()).toContain('video-convert:done:call-1')
                    expect(sentKeys()).not.toContain('video-convert:error:call-1')
                    expect(clear).toHaveBeenCalled()
                })

                test('done is sent once when the process end event follows', async () => {
                    await startConversion({})
                    const convertStream = cmdMock.pipe.mock.calls[0][0]

                    convertStream.emit('end')
                    handler('error')(new Error('Output stream closed'))
                    handler('end')()

                    expect(sentKeys().filter(k => k==='video-convert:done:call-1')).toHaveLength(1)
                })

                test('before the stream ended: still reported as error', async () => {
                    await startConversion({})

                    handler('error')(new Error('Output stream closed'))

                    expect(sentKeys()).toContain('video-convert:error:call-1')
                    expect(sentKeys()).not.toContain('video-convert:done:call-1')
                })

                test('another error after the stream ended: still reported as error', async () => {
                    await startConversion({})
                    cmdMock.pipe.mock.calls[0][0].emit('end')

                    handler('error')(new Error('ffmpeg exited with code 1'))

                    expect(sentKeys()).toContain('video-convert:error:call-1')
                })
            })

            test('includes AAC audio when requested', async () => {
                await startConversion({ audio: true })

                expect(cmdMock.audioCodec).toHaveBeenCalledWith('aac')
                expect(cmdMock.noAudio).not.toHaveBeenCalled()
            })
        })
    })

})