const { EventLogger } = require("gd-eventlog");
const axios = require('axios')
const {ipcMain} =  require('electron');
const {ZipData} = require ('../zip');
const AppSettings = require('../../features/AppSettings');
const path=require('path')
const os = require('os');
const fs = require('fs');
const {rm,rename} = require('fs/promises')
const {sleep} = require('../../utils/sleep')
const EventEmitter = require("events");
const UpdaterFactory = require("./binding/factory");
const { AppInfo, checkDir } = require("../../utils");
const { getServiceUrl } = require("../../utils/backend");


const TIMEOUT_WEB_CHECK = 1500
const TIMEOUT_WEB_DOWNLOAD = 5000
const TIMEOUT_APP_CHECK = 3000

// The web bundle version is sent by the update server and becomes part of a folder name and a URL,
// so only one of these labels or a semantic version is accepted
const WEB_VERSION_LABELS = ['alpha','beta','debug','latest','snapshot','test']
const VERSION_NUMBER = /^(0|[1-9]\d{0,8})$/

const findLabel = (value) => WEB_VERSION_LABELS.find( label => label===value)

// `count` dot separated numbers
const parseNumbers = (value,count) => {
    const parts = value.split('.')
    if (parts.length!==count || !parts.every( part => VERSION_NUMBER.test(part)))
        return
    return parts.map(Number).join('.')
}

// label or label.number
const parsePreRelease = (value) => {
    const [name,...rest] = value.split('.')
    const label = findLabel(name)
    if (!label || rest.length===0)
        return label

    const number = parseNumbers(rest.join('.'),1)
    return number===undefined ? undefined : `${label}.${number}`
}

// Returns the version rebuilt from known labels and numbers, so that no received text is passed on,
// or undefined if the version is not valid. Accepted are the labels and MAJOR.MINOR.PATCH,
// optionally followed by -label or -label.number
const getSafeWebVersion = (version) => {
    if (typeof version!=='string')
        return

    const label = findLabel(version)
    if (label)
        return label

    const [core,...rest] = version.split('-')
    const numbers = parseNumbers(core,3)
    if (numbers===undefined || rest.length===0)
        return numbers

    const preRelease = parsePreRelease(rest.join('-'))
    return preRelease===undefined ? undefined : `${numbers}-${preRelease}`
}


class AutoUpdate extends EventEmitter {

    constructor( app, props={}) {
        super();

        this.logger = props.logger || new EventLogger('AutoUpdate')

        this.app = app;
        this.settings = app.settings;
        this.loadingWindow = props.loadingWindow
        this.skipRequested = false;
        this.updateFailed = false;
        const server = getServiceUrl('updates', this.settings);
        this.autoUpdater = UpdaterFactory.create(server,this.logger)

    }


    async checkForUpdates() {


        const res = await Promise.allSettled( [ this.checkForAppUpdates(), this.checkForWebUpdatesNew()])

        console.log(res)
        return res[0].value


    }

    logError(fn,err) {
        this.logger.logEvent({message:'Error',fn,error:err?.message,stack:err?.stack})
    }

    getAppTimeout() {
        return TIMEOUT_APP_CHECK
    }

    async performAppUpdateCheck() {

        try {
            if (!this.autoUpdater) {
                this.logger.logEvent ({message:'autoupdate functionality not available'})
                return { available:false }
            }

            const promise = new Promise (done=> {
                this.autoUpdater.once('app-check-done', done )
                this.autoUpdater.once('app-check-start', ()=>{} )
                this.autoUpdater.checkForUpdates().then( check => {
                    
                    if (check===null)
                        done({available:false})
    
                }).catch( err => {
                    this.logger.logEvent({message:'app update check failed',error:err.message})
                    done({available:false})
                })
    
            })

            const timeout = sleep(this.getAppTimeout()).then( ()=>{ return { timeout:true, promise} })
        
            const res = await Promise.race( [promise, timeout])                  
            
            return res;

        }
        catch(err) {
            this.logger.logEvent( {message:'Error',fn:'performAppUpdateCheck()',error:err.message,stack:err.stack})
        }

    }

    async checkForAppUpdates() {
        this.logger.logEvent ({message:'check for app updates'})

        const res = await this.performAppUpdateCheck()
        if (res.timeout) {
            this.logger.logEvent ({message:'check for app updates result', result:'timeout'})

            if (res.promise) {
                res.promise.then(final=> {
                    if (final.available) {
                        this.updateAppForNextLaunch()
                    }    
                })
            }
        }
        else {
            this.logger.logEvent ({message:'check for app updates result', available:res.available})
            if (res.available)
                await this.updateAppForCurrentLaunch()
        }
        return res;

    }

    onAppUpdateDownloaded() {
        this.logger.logEvent( {message:'download app update finished'})

        if (this.skipRequested)        
            return;

        this.logger.logEvent( {message:'installing update'})
        this.autoUpdater.quitAndInstall()
        
    }

    skipUpdate() {
        this.skipRequested = true;
    }



    onAppUpdateFailed(err) {
        this.logger.logEvent( {message:'app update error',error:err?.message})

        // if the user has skipped the update, the app is already being loaded
        const skipped = this.skipRequested
        this.skipUpdate()
        this.updateFailed = true

        if (!skipped)
            this.emit('app-update-failed')
    }

    updateAppForNextLaunch() {
        this.logger.logEvent ({message:'download app update for next launch' })

        if (this.autoUpdater) {
            this.skipUpdate()
            this.autoUpdater.once('app-downloaded', ()=>{this.onAppUpdateDownloaded()})            
        }
    }

    updateAppForCurrentLaunch() {
        this.logger.logEvent ({message:'download app update' })
        if (this.autoUpdater) {
            this.autoUpdater.once('app-downloaded', ()=>{this.onAppUpdateDownloaded()})
            this.autoUpdater.once('app-quit-required', ()=>{ this.emit('app-relaunch')})
            this.autoUpdater.once('app-error', (err)=>{ this.onAppUpdateFailed(err) })
        }

    }


    getWebTimeout() {
        return TIMEOUT_WEB_CHECK
    }


    async performWebUpdateCheck() {
        if ( this.settings.pageUrl!==undefined )  
            return { available:false }

        let updateServerUrl = getServiceUrl('updates', this.settings);
        let url = `${updateServerUrl}/api/v1/apps/${this.app.getName()}/${this.app.getVersion()}?uuid=${this.settings.uuid}`
        this.logger.logEvent({message:'react update request',url});



        const promise = axios.get(url)
                            .then( (response) => {      
                                this.logger.logEvent({message:'react update response',data:response.data})

                                return {available:true, data:response.data } 
                            })
                            .catch(err => {
                                let message = 'react update response: error';
                                if ( err.response !==undefined) {
                                    this.logger.logEvent( {message,status:err.response.status,statusText:err.response.statusText})
                                }
                                else {
                                    this.logger.logEvent( {message,errno:err.errno,code:err.code,errmsg:err.message})
                                }
                                return {available:false}
                            })
        const timeout = sleep(this.getWebTimeout()).then( ()=>{ return { timeout:true, promise} })
        
        return Promise.race( [promise, timeout])            
    }

    async checkForWebUpdatesNew() {
        const res = await this.performWebUpdateCheck()
        if (res.timeout) {
            if (res.promise) {
                res.promise.then(final=> {
                    if (final.available) {
                        this.updateWebForNextLaunch(final.data)?.catch( err => this.logError('updateWebForNextLaunch',err))
                    }    
                })
            }
        }
        else {
            if (res.available)
                await this.updateWebForCurrentLaunch(res.data)
        }

        return res;
    }

    hasValidWebVersion(data) {
        const version = data?.reactVersion
        if (version===undefined)
            return false

        const valid = getSafeWebVersion(version)!==undefined
        if (!valid)
            this.logger.logEvent({message:'web bundle update ignored',reason:'invalid version',version})
        return valid
    }

    async updateWebForNextLaunch(data, props={}) {
        if ( !this.hasValidWebVersion(data)) {
            return; 
        }


        this.logger.logEvent ({message:'install web bundle for next launch',version:data.reactVersion})

        let success = false;

        try {        
            this.processSettingsUpdate(data)

            const version = data.reactVersion
            
            const tmpPath= props.tmpPath|| this.createTempDir(version)
            const bundle = props.bundle || await this.downloadWebBundle(data)

            await this.unzip(bundle,tmpPath)           
            success = (fs.existsSync(path.join(tmpPath,'index.html')))
            if (success) {
                AppSettings.getInstance().updateSettings({pageDir:tmpPath})
                this.logger.logEvent ({message:'install web bundle for next launch completed',version:data.reactVersion, pageDir:tmpPath})
            }

        }
        catch ( err) {
            try {
                if (fs.existsSync(tmpPath))
                    await rm( tmpPath, { recursive: true, maxRetries:3, force: true })
            }
            catch {}

            this.logger.logEvent ({message:'web bundle install failed',reason:err.message, stack:err.stack})
        }        
    }

    async updateWebForCurrentLaunch(data) {
        if ( !this.hasValidWebVersion(data)) {
            return; 
        }


        let reactPath;
        let success = false;
        const currentReactPath = this.settings.pageDir 

        try {
            this.processSettingsUpdate(data)

            const version = data.reactVersion

            const tmpPath= this.createTempDir(version)
           
            let download = this.downloadWebBundle(data)
            const dlResult = await Promise.race( [
                sleep(TIMEOUT_WEB_DOWNLOAD ).then( ()=> {return {timeout:true,download} }),
                download.then( res => ({bundle:res})).catch(err=> ({error:err}))
                
            ])

            if (dlResult.timeout) {
                download.then(res => {
                    const {bundle} = res;
                    return this.updateWebForNextLaunch(data,{bundle,tmpPath})
                }).catch( err => this.logError('updateWebForNextLaunch',err))
                return;
            }
            else if (dlResult.error) {
                try {
                    if (fs.existsSync(tmpPath))
                        await rm( tmpPath, { recursive: true, maxRetries:3, force: true })
                } catch {}

                reactPath = currentReactPath
                return;
            }
            else {
                await this.unzip(dlResult.bundle,tmpPath)           
                const targetPath = await this.createCleanTargetPath()
                this.logger.logEvent ({message:'rename directory',tmp:tmpPath, dir:targetPath})                        

                if (targetPath) { // we have a clean Directory
                    try {
                        await rename(tmpPath,targetPath)
                        reactPath = targetPath
                    }
                    catch(err) {
                        this.logger.logEvent ({message:'could not rename directory',reason:err.message, stack:err.stack})                        
                        reactPath = tmpPath
                        
                    }
                }
                else {
                    reactPath = tmpPath
                }
    
                success = (fs.existsSync(path.join(reactPath,'index.html')))
    
            }
                    

        }
        catch ( err) {
            this.logger.logEvent ({message:'web bundle install failed',reason:err.message, stack:err.stack})
            success = false;
            return;
        }        

        const pageDir = success ? reactPath : null;       
        this.logger.logEvent( {message:'setting pageDir',pageDir })
        AppSettings.getInstance().updateSettings({pageDir})

        if (currentReactPath && currentReactPath!==pageDir)  {
            try {
                if (fs.existsSync(currentReactPath))
                    await rm( currentReactPath, { recursive: true, maxRetries:3, force: true })
            }
            catch(err) {
                this.logger.logEvent( {message:'could not cleanup old pageDir',reason:err.message })
                
            }
        }


    }

    createTempDir(version) {
        const appDir = AppInfo.getInstance().getAppDirectory()

        try {
            const folder = `incyclist-${getSafeWebVersion(version)}`
            let tmpPath = path.join(appDir,folder)
            if (fs.existsSync(tmpPath))
                tmpPath = path.join(appDir,`${folder}-${Date.now()}`)
            checkDir(tmpPath)
            return tmpPath;
        }
        catch(err) {
            return os.tmpdir()
        }

    }

    async createCleanTargetPath() {
        try {      
            const appDir = AppInfo.getInstance().getAppDirectory()
                
            const reactPath = path.join(appDir,'./react')
            if (fs.existsSync(reactPath))
                await rm( reactPath, { recursive: true, maxRetries:3, force: true })
            return reactPath
        }
        catch(err) {
            return
        }
        

    }

    async downloadWebBundle(data) {
      

        let targetVersion = getSafeWebVersion(data.reactVersion);
        let updateServerUrl = getServiceUrl('updates', this.settings);
        let url = `${updateServerUrl}/download/react/${this.app.getName()}-${targetVersion}.zip`
        this.logger.logEvent({message:'react download request',url})
        
        try {
            const response = await axios.get(url,{headers:this.axiosHeaders, responseType: 'arraybuffer'})            
            this.logger.logEvent({message:'react download response',data:response.data.length,headers:response.headers})
            return response.data
        }
        catch(err) {
            this.logger.logEvent({message:'react download error',error:err.message})           
            throw(err)
        }

    }

    async unzip(bundle,dir) {
        this.logger.logEvent({message:'unzip request',dir})
        try {
            let zip = new ZipData(bundle);
            let status = await zip.extract(dir);
            this.logger.logEvent({message:'unzip done',status,dir})
        }
        catch(err) {
            this.logger.logEvent({message:'unzip failed',error:err.message})
            throw(err)
        }

    }


    processSettingsUpdate(data) {
        if ( data?.setting!==undefined) {
            AppSettings.getInstance().updateSettings(data.setting)
        }


    }

}

module.exports = AutoUpdate