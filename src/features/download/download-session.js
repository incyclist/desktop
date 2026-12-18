const EventEmitter = require('node:events');
const { EventLogger } = require('gd-eventlog');
const http = require('node:http')
const https = require('node:https')
const fs = require('node:fs');
const { ipcSendEvent } = require('../utils');

class DownloadSession extends EventEmitter {
       
    constructor(id,url,fileNameOrStream, props={}){
        super();
        this.id = id;
        this.url = url;
        this.fileName = props.isStream ? undefined: fileNameOrStream
        this.writeStream = props.isStream ? fileNameOrStream: undefined
        this.totalSize = props.size
        this.logger = props.logger || new EventLogger('DownloadSession')
        this.logger.set( {id:this.id, url: this.url})

        this.isStopped = false;
        this.isStopRequested = false
        this.isFailed = false
        this.partFile = undefined
        this.resume = undefined
        this.props=props;
        this.onWriteStreamClosedHandler = this.onWriteStreamClosed.bind(this)
        this.onWriteStreamErrorHandler = this.onWriteStreamError.bind(this)

    }

    onWriteStreamClosed() {
        this.isStopped = true;
        if (this.isStopRequested) {
            this.isStopRequested = false
            this.discardPartFile()
            return
        }
        if (this.isFailed) {
            this.discardPartFile()
            return
        }
        this.finish().catch( err => {
            this.logger.logEvent({message:'error',fn:'finish()',error:err.message, stack:err.stack })
        })
    }
    onWriteStreamError() {
        this.isStopped = true;
        this.fail(new Error('Could not save video - error writing to file' ))
    }

    /**
     * The video is written to a file next to the target (`<file>.part`) and is moved to its name once it is
     * complete: a download that fails or is stopped never changes or removes a file that existed before.
     */
    getPartFile() {
        return this.fileName ? `${this.fileName}.part` : undefined
    }

    async finish() {
        if (this.partFile) {
            try {
                await fs.promises.rename(this.partFile, this.fileName)
            }
            catch(err) {
                this.logger.logEvent({message:'error',fn:'finish()',error:err.message, stack:err.stack })
                this.discardPartFile()
                this.emit('error', new Error('Could not save video - error writing to file' ))
                return
            }
            this.partFile = undefined
            await this.removeFile(this.getMetaFile())
        }
        this.emit('done')
    }

    discardPartFile() {
        const file = this.partFile
        if (!file)
            return
        this.partFile = undefined

        this.removeFile(file).catch( () => {} )
        this.removeFile(this.getMetaFile()).catch( () => {} )
    }

    async removeFile(file) {
        try {
            await fs.promises.unlink(file)
        }
        catch(err) {
            if (err.code!=='ENOENT')
                this.logger.logEvent({message:'error',fn:'removeFile()',error:err.message })
        }
    }

    /**
     * A download that was interrupted without the chance to clean up (e.g. the app was terminated) leaves its part
     * file behind, together with what identifies the version of the video it was loaded from (`<file>.part.json`).
     * The next download of the file continues there, as long as the server still has that version of the video.
     */
    getMetaFile() {
        return this.fileName ? `${this.fileName}.part.json` : undefined
    }

    /** @returns the size of the part file and the validator of the video it was loaded from, if it can be continued */
    async readResume() {
        if (!this.fileName)
            return undefined
        try {
            const [stat, meta] = await Promise.all([
                fs.promises.stat(this.getPartFile()),
                fs.promises.readFile(this.getMetaFile(),'utf8').then(JSON.parse)
            ])
            return stat.size>0 && meta?.validator ? { offset:stat.size, validator:meta.validator } : undefined
        }
        catch {
            return undefined
        }
    }

    /** a weak ETag can not be used to continue a download (RFC 9110, If-Range) */
    getValidator(headers) {
        const etag = headers.etag
        return (etag && !etag.startsWith('W/')) ? etag : headers['last-modified']
    }

    async saveValidator(validator) {
        if (!validator) {
            await this.removeFile(this.getMetaFile())
            return
        }
        await fs.promises.writeFile(this.getMetaFile(), JSON.stringify({validator}))
    }

    /** @returns the start and the total size of a partial response ('bytes 100-999/1000') */
    parseContentRange(headers) {
        const match = /^bytes (\d+)-\d+\/(\d+)$/.exec(headers['content-range'] ?? '')
        return match ? { start:Number(match[1]), total:Number(match[2]) } : undefined
    }

    getResumeHeaders(resume) {
        return resume ? { 'Range':`bytes=${resume.offset}-`, 'If-Range':resume.validator } : {}
    }

    /** the server can not (or does not want to) continue the download where it was interrupted */
    isResumeRefused(res, resume, range) {
        if (!resume)
            return false
        return res.statusCode===416 || (res.statusCode===206 && range?.start!==resume.offset)
    }

    /** forgets what was loaded so far, the video is loaded from its start */
    async restartWithoutResume() {
        this.resume = null
        await Promise.all([this.removeFile(this.getPartFile()), this.removeFile(this.getMetaFile())])
    }

    /** marks the download as failed: the partial file is removed as soon as the stream is closed */
    fail(err) {
        this.isFailed = true
        this.emit('error', err)
        if (this.writeStream)
            this.closeStream()
        else
            this.discardPartFile()
    }



    async start() {
        try {
            let tsPrev = Date.now();
            let tsPrevProgressEmit = undefined
            let bytes = 0;
            let speed = undefined
            let received = 0;

            
            const client = this.url.startsWith('https://') ? https : http

            if (this.resume===undefined)
                this.resume = (await this.readResume()) ?? null
            const resume = this.resume
            const headers = this.getResumeHeaders(resume)

            const fetch = async (url) => new Promise ( done=> {
                this.request = client.get(url, {headers}, res=> { 
                    done(res) 
                })
            })

            // = client.get(this.url, res=> {
            const res = await fetch(this.url)

            try {

                // the server can not (or does not want to) continue the download: the video is loaded from its start
                const range = res.statusCode===206 ? this.parseContentRange(res.headers) : undefined
                if (this.isResumeRefused(res, resume, range)) {
                    this.logger.logEvent({message:'download can not be continued',statusCode:res.statusCode})
                    res.destroy()
                    await this.restartWithoutResume()
                    return this.start()
                }
                const isContinued = res.statusCode===206 && range!==undefined
                if (isContinued)
                    received = resume.offset
                
                const total = range?.total ?? (res.headers['content-length'] || this.totalSize)


                if (res.statusCode===200 || isContinued) {
                    this.emit('started',this.id)  
                    if (this.props.isStream && this.writeStream) {
                        this.writeStream.off('close',this.onWriteStreamClosedHandler)
                        this.writeStream.off('error',this.onWriteStreamErrorHandler)
                        this.logger.logEvent({message:'using existing write stream'})                    
                    }
                    else {
                        if (this.fileName) {
                            this.partFile = this.getPartFile()
                            if (!isContinued)
                                await this.saveValidator(this.getValidator(res.headers))
                            this.writeStream = fs.createWriteStream(this.partFile, isContinued ? {flags:'a'} : undefined);                        
                            this.logger.logEvent({message:'create write stream', fileName:this.fileName, partFile:this.partFile, continuedAt:isContinued ? received : undefined})                    
                        }
                        else {
                            if (!this.writeStream) {
                                this.logger.logEvent({message:'no write stream exists'})                    
                                this.emit('error',new Error('Failed to create writing stream' ))
                                return
                            }
                        }
                    }

                    this.writeStream.on('close',this.onWriteStreamClosedHandler)
                    this.writeStream.on('error',this.onWriteStreamErrorHandler)

                }
                else if (res.statusCode===301) { 
                    try {
                        const newUrl = res.headers['location']
                        this.url = newUrl
                        return this.start()
                        
                    }
                    catch(err) {
                        console.log(err)
                    }


                }
                else {
                    this.emit('error', new Error('Could not download video' ))
                    this.logger.logEvent({message:'error response from server',statusCode:res.statusCode, statusMessage: res.statusMessage,body:res.body})
                    return;
                }

                if (!this.writeStream) {
                    this.emit('error', new Error('Could not save video' ))
                    return;
                }

                res.on('data',(chunk)=>{

                    if (this.isStopped)
                        return

                    if (this.writeStream) {
                        const buffer = Buffer.from(chunk)
                        process.nextTick( ()=> {
                            this.writeStream.write(buffer)
                        })
                        
                    }

                    received += chunk.length;
                    bytes += chunk.length;

                    let pct;
                    if (total) {
                        pct = (received/total*100).toFixed(0);
                    }

                    const ts = Date.now()
                    if (ts-tsPrev>1000) {
                        const t = (ts-tsPrev)/1000;
                        const MB = bytes/1024/1024;
                        speed = MB/t;
                        tsPrev = ts;
                        bytes = 0;
                        this.speed = speed? `${speed.toFixed(1)} MB/s`:undefined
                    }

                    if ( !tsPrevProgressEmit || ts-tsPrevProgressEmit>200) {
                        this.emit('progress',pct >99 ? 99 : pct, this.speed,received ? `${(received/1024/1024).toFixed(1)} MB` : undefined, received )
                        tsPrevProgressEmit = ts;
                    }

                })

                res.on('abort',()=>{
                    if (!this.isStopped)
                        this.fail(new Error('aborted'))
                })
                res.on('close',()=>{
                    if (!this.isStopped)
                        this.fail(new Error('connection lossed'))
                })
                res.on('timeout',()=>{
                    if (!this.isStopped)
                        this.fail(new Error('connection timeout'))
                })

                res.on('end', async () => {
                    this.isStopped = true;
                    this.closeStream()
                })

            }
            catch(err) {
                console.log(err)
            }

//            }) 

        }
        catch(err) {
            this.logger.logEvent({message:'error',fn:'start()',error:err.message, stack:err.stack })
            this.emit('error',err)
        }

    }

    stop() {
        this.isStopped = true;
        this.isStopRequested = true;
        process.nextTick( () => {
            this.closeStream()
            if (this.request)
                this.request.destroy();
    
        })
    }

    emit(event,...args) {
        if (!this.props.noIPC)
            ipcSendEvent( 'dl-mgr-session-event',this.id,event,...args);
        super.emit(event,...args)
    }

    closeStream() {
        if (!this.writeStream)
            return

        try {
            this.writeStream.end();
            this.writeStream.close();
        }
        catch(err) {
            this.logger.logEvent({message:'error',fn:`start().on('end')`,error:err.message, stack:err.stack })
            this.emit('error',err)
        }

        this.writeStream = null;                 

    }


}

module.exports = DownloadSession