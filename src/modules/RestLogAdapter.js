const axios = require ('axios')
const {EventLogger,BaseAdapter} = require('gd-eventlog');
const fs = require('fs')
const os = require('os')
const path = require('path')

class RestLogAdapter extends BaseAdapter {
    static  DEFAULT_SEND_INTERVAL = 10; // 10s - matches mobile's flush interval
    static  MIN_BACKOFF = 10*1000;      // first backoff without Retry-After header
    static  MAX_BACKOFF = 10*60*1000;   // upper limit for backoff (also caps Retry-After)
    static  MAX_MEMORY_EVENTS = 5000;   // oldest events are dropped beyond this limit
    static  FAILED_LOGS_PREFIX = 'failed_logs-';

    constructor(opts={}) {
        super();
        this.logger = opts.logger || new EventLogger('RestLogAdapter');

        this.logger.logEvent({message:'New RestLogAdapter',opts})

        // set defaults
        this.url = undefined;
        this.cacheDir = undefined;
        this.iv = undefined;
        this.inMemoryCache = [];
        this.sendInterval = RestLogAdapter.DEFAULT_SEND_INTERVAL*1000;
        this.sendBusy = false;
        this.headers = undefined;
        this.retryAt = 0;
        this.backoffCount = 0;

        // copy parameters from opts
        this.url = opts.url
        this.headers = opts.headers
        this.cacheDir = opts.cacheDir
        if (opts.keepFailedLogs===false)
            this.discardFailedLogs = true
        if (opts.sendInterval!==undefined)
            this.sendInterval = opts.sendInterval*1000; 
        else 
            this.sendInterval = RestLogAdapter.DEFAULT_SEND_INTERVAL*1000;

        this.iv = this.startWorker( this.sendInterval);    
    
    }

    startWorker(ms) {
        if (ms) {
            return  setInterval( ()=>{ this.send()?.catch( err => console.log(err.message, err.stack)) },ms)
        }
    }

    // this function was only introduced, so we can better mock/spy on it in tests
    static _clear(iv) {
        clearInterval(iv);
    }

    stop() {

        if ( this.iv!==undefined) {
            RestLogAdapter._clear(this.iv);
            this.iv = undefined;
            this.send(true)?.catch( err => console.log(err.message, err.stack));
        }

    }

    async flush() {
        try {
            return await this.send(true);
        }
        catch(err) {
            console.log(err.message, err.stack)
        }
    }

    log(context, event) {
        
        if ( this.url===undefined)
            return;
        if ( context===undefined || event==undefined)
            return;

        try {

            this.inMemoryCache.push( {context,event} )
        }
        catch (err) {
            console.log(err.message, err.stack)
            //this.logger.logEvent({message:'error',error})
        }

    }

    loadFromMemoryCache(events) {
        if ( !events || !Array.isArray(events))
            throw new Error( 'Illegal Arguments: events must be an array')

        let cnt = events.push( ...this.inMemoryCache)
        this.inMemoryCache = this.inMemoryCache.slice(cnt);    
    }


    isBackingOff() {
        return Date.now() < this.retryAt
    }

    static isOverloaded(err) {
        const status = err?.response?.status
        return status===429 || status===503
    }

    static parseRetryAfter(value) {
        if (value===undefined || value===null || value==='')
            return undefined
        const secs = Number(value)
        if (!Number.isNaN(secs))
            return secs>=0 ? secs*1000 : undefined
        const date = Date.parse(value)
        if (Number.isNaN(date))
            return undefined
        return Math.max(0, date-Date.now())
    }

    // collector rejected the request because of load: wait before the next attempt
    startBackoff(err) {
        const fromHeader = RestLogAdapter.parseRetryAfter(err?.response?.headers?.['retry-after'])
        const exp = Math.min( RestLogAdapter.MIN_BACKOFF * 2**this.backoffCount, RestLogAdapter.MAX_BACKOFF)
        const delay = Math.min( fromHeader ?? exp, RestLogAdapter.MAX_BACKOFF)
        this.backoffCount++
        this.retryAt = Date.now()+delay
        this.logger.logEvent( {message:'collector busy, backing off',status:err.response.status,delay})
    }

    resetBackoff() {
        this.backoffCount = 0
        this.retryAt = 0
    }

    requeue(events) {
        this.inMemoryCache = events.concat(this.inMemoryCache)
        const excess = this.inMemoryCache.length - RestLogAdapter.MAX_MEMORY_EVENTS
        if (excess>0)
            this.inMemoryCache = this.inMemoryCache.slice(excess)
    }

    writeFailed(events) {
        const fName = path.join( os.tmpdir(), `./${RestLogAdapter.FAILED_LOGS_PREFIX}${Date.now()}`)
        fs.writeFileSync( fName,JSON.stringify(events))
        return fName
    }

    // resends one batch that was stored on disk by an earlier failure
    async replayFailed() {
        if (this.discardFailedLogs || this.isBackingOff())
            return

        let fName
        try {
            const dir = os.tmpdir()
            const name = fs.readdirSync(dir).filter( f => f.startsWith(RestLogAdapter.FAILED_LOGS_PREFIX)).sort()[0]
            if (!name)
                return
            fName = path.join(dir,name)
            const events = JSON.parse( fs.readFileSync(fName,'utf8'))
            if (!Array.isArray(events) || events.length===0) {
                fs.unlinkSync(fName)
                return
            }

            const config = this.headers ? { headers : this.headers} : undefined;
            const res = await axios.post( this.url,{events},config)
            this.resetBackoff()
            if (res.data?.count===events.length)
                fs.unlinkSync(fName)
        }
        catch(err) {
            if (RestLogAdapter.isOverloaded(err))
                this.startBackoff(err)
            else
                this.logger.logEvent( {message:'could not replay failed logs',file:fName,error:err.message})
        }
    }

    send(ignoreBusy=false) {
        return new Promise( (resolve, reject) => {

            let stats = { processed:0, mem:this.inMemoryCache.length, file:0 }

            if (this.url===undefined)
                return reject( new Error('no Url specified')) ;

            if ( this.sendBusy && !ignoreBusy)
                return resolve(stats);

            // honour Retry-After / backoff, unless we are shutting down (then persist instead of sending)
            if ( this.isBackingOff()) {
                if (ignoreBusy && this.iv===undefined && !this.discardFailedLogs && this.inMemoryCache.length>0) {
                    try {
                        const events = []
                        this.loadFromMemoryCache(events)
                        this.writeFailed(events)
                    }
                    catch {}
                }
                return resolve(stats);
            }

            this.sendBusy = true;

            let events  = [];          
            this.loadFromMemoryCache(events);
            this.logger.logEvent( {message:'worker thread sending',events:events.length})

            if( events.length===0) {
                // nothing new: use the slot to replay a batch stored on disk
                this.replayFailed()
                    .catch( () => {})
                    .then( () => { this.sendBusy = false; resolve( stats) })
                return
            }
        
            let config = this.headers ? { headers : this.headers} : undefined;
            
            axios.post( this.url,{events},config)
            .then( res => {
                this.resetBackoff()
                stats.mem = this.inMemoryCache.length;

                let processed = 0;                    
                if (!res.data || !res.data.count) res.data = {count:0}
                processed = stats.processed =  res.data.count ;
                
                if (processed!==events.length) {
                    // trigger resending of events
                    this.inMemoryCache = this.inMemoryCache.concat(events);
                    stats.mem +=  events.length
                }

                this.sendBusy = false;
                return resolve(stats)
            })                   
            .catch (err=> {
                try {
                    if (RestLogAdapter.isOverloaded(err)) {
                        // collector is not broken, just busy: keep the events and retry later
                        this.startBackoff(err)
                        this.requeue(events)
                    }
                    else {
                        const fName = path.join( os.tmpdir(), `./${RestLogAdapter.FAILED_LOGS_PREFIX}${Date.now()}`)

                        if ( err.response !==undefined) {
                            this.logger.logEvent( {message:'could not send',events:fName,status:err.response.status,statusText:err.response.statusText})
                        }
                        else {
                            this.logger.logEvent( {message:'could not send',events:fName,errno:err.errno,code:err.code})
                        }
                        if (!this.discardFailedLogs)
                            fs.writeFileSync( fName,JSON.stringify(events))
                    }
                }
                catch {}

                this.sendBusy = false;
                resolve( { processed:0, mem:this.inMemoryCache.length, file:0 })
            })

        })
    }
    

}

module.exports = RestLogAdapter
