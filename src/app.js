const {EventLogger,ConsoleAdapter,FileAdapter}= require('gd-eventlog')
const { app,globalShortcut,ipcMain,crashReporter,Menu,powerSaveBlocker } =  require('electron');
const EventEmitter = require('node:events');
const path = require('node:path')
const axios = require('axios')
const os = require('node:os');
const RestLogAdapter = require('./modules/RestLogAdapter')
const {checkDir,deleteFile,getLogDirectory,gnerateUUID} = require( './utils')
const AutoUpdate = require('./modules/AutoUpdate')
const {initFeaturesApp} = require('./features');
const SecretsFeature = require('./features/secrets/feature');
const AppSettings  = require('./features/AppSettings');
const { restLogFilter, fileLogFilter, resolveLogUrl } = require('./utils/logging');
const { withPathScrubbing } = require('./utils/scrub');
const { getCustomDomain, getServiceUrl } = require('./utils/backend');

const { version,name} = require('../package.json');
const WindowManager = require('./web/manager');
const { getRealCPUArchitecture } = require('./utils/architecture');
const APP_NAME = name;
const APP_VERSION = version;

let unhandled

class IncyclistApp
{

    /**
     * Initializes the unhandled library.
     * This must be called before creating the IncyclistApp instance.
     * 
     * This is a workaround for the "Error [ERR_REQUIRE_ESM]: require() of ES Module" when importing unhandled via require() statement
     * This workaround can be removed, when the app is converted to TypeScript
     * @returns {Promise<void>}
     */
    /**
     * Sets Electron command-line switches that must be applied before Chromium's
     * native browser-process initialization begins.
     *
     * Must be called synchronously, before any `await`, as early as possible in main.js.
     * Calling it after an async gap (e.g. from within the constructor, which used to run only
     * after the async init() dynamic import resolved) is too late.
     *
     * Sandbox setup on Linux is handled elsewhere, not here: a packaged build's AppRun launcher
     * (config/linux64-installer.json's toolsets.appimage) decides whether --no-sandbox is
     * needed before Chromium's native startup even begins, and main.js has a dev-mode-only
     * fallback for `electron ./` runs. Both run before this function ever gets a chance to,
     * which is why a plain appendSwitch('no-sandbox') call here never reliably worked.
     */
    static configureCommandLine() {

        if (process.platform === 'linux') {
            app.commandLine.appendSwitch('enable-experimental-web-platform-features')

            // Electron>39 (Chromium's VAAPI video decoder) crashes the GPU process on many
            // Linux driver setups ("Context was lost" / GPU process exited unexpectedly),
            // which tears down in-flight <video> playback with
            // PIPELINE_ERROR_DISCONNECTED / MEDIA_ERR_DECODE. Falling back to software video
            // decode avoids the crash while leaving GPU-accelerated compositing/rendering on.
            app.commandLine.appendSwitch('disable-features', 'AcceleratedVideoDecodeLinuxGL,VaapiVideoDecoder,VaapiVideoDecodeLinuxGL,VaapiIgnoreDriverChecks')
        }
    }

    static async init() {
        const UnhandledLib = await import('electron-unhandled');
        unhandled = UnhandledLib.default;
    }

    constructor() {
        // initialize minimum required fot single instance check
        // all other initialization can be done in start())

        this.environment  = process.env.ENVIRONMENT ?? "prod";

        app.incyclistApp = this
        if (process.platform==='darwin') {
            Menu.setApplicationMenu(null);
        }


        this.session = gnerateUUID();
        this.settings = {}
        this.powerSaveBlockerID = undefined;
        this.quitHooks = []

        this.windowManager = new WindowManager(this)
        this.initBasicLogging();
    }

    // Features register cleanup here (e.g. stopping ffmpeg conversions) instead of
    // listening for the app's 'before-quit' event, which doesn't fire on every quit
    // path (see quit()'s macOS branch below) and so can't be relied on for cleanup
    // that must always run.
    registerQuitHook(fn) {
        this.quitHooks.push(fn)
    }

    async runQuitHooks() {
        for (const hook of this.quitHooks) {
            try {
                await hook()
            }
            catch(err) {
                this.logger.logEvent({message:'quit hook error',error:err.message,stack:err.stack})
            }
        }
    }

    checkSingleInstance() {

        const gotTheLock = app.requestSingleInstanceLock()

        if (!gotTheLock) {
            this.logger.logEvent( {message:'2nd Instance detected - terminating'})
            app.quit()
        } else {
            this.logger.logEvent( {message:'got the instance lock'})

            app.on('second-instance', () => {
                this.logger.logEvent( {message:'2nd Instance launched '})
                // Someone tried to run a second instance, we should focus our window.
                this.windowManager.focusActive()
            })
        }

    }

    async start() {
        this.state  = {
            ready: false
        }
        this.emitter = new EventEmitter();
        this.initFeatures();
        this.initElectronHandlers()            

        this.settings = AppSettings.getInstance().loadSettings({lazy:true,isInitial:true});
        this.initUser();
        this.initBackendDomain();
        axios.defaults.headers.common = { "X-uuid":this.settings.uuid,"X-arch":os.arch(), "X-platform":os.platform(), "user-agent": `${name}/${version} (${os.platform()};${os.arch()};${os.release()})`};

        this.initRestLogging()

        try {
            const platform = os.platform();
            const binaryArch = os.arch();
            const release = os.release()
            const mem = Math.round(os.totalmem()/1024/1024/1024)+' GB';
            const type = os.type();

            const arch = getRealCPUArchitecture()
            this.logger.logEvent( {message:'os info',platform,arch,type,release,mem, binaryArch})
            

            // the rest of the startup will be triggered once electron fires the ready event, handled by onReady()
            
        }
        catch(err) {
            this.logger.logEvent( {message:'Exception',fn:'app.checkSingleInstance()#os',error:err.message,stack:err.stack})
        }

        
        this.setupCrashReporting()
        

        this.state.ready = true;    
    }

    initElectronHandlers() {

        // This method will be called when Electron has finished
        // initialization and is ready to create browser windows.
        // Some APIs can only be used after this event occurs.
        app.whenReady().then( ()=> this.onReady()).catch( err => this.logError('onReady',err))

        // Quit when all windows are closed.
        app.on('window-all-closed', ()=> this.onWindowAllClosed())
        app.on('activate', (e,hasVisibleWindows) => this.onActive(hasVisibleWindows));

        app.on('before-quit', (e)=> this.onBeforeQuit(e))
        app.on('will-quit', (e) => this.onWillQuit(e))
        app.on('session-created', (session) => this.onSessionCreated(session) )

        ipcMain.on ('app-broadcast',this.onAppBroadcast.bind(this) )
        ipcMain.on ('errorInWindow',(event,source,err)=>this.onCrash(event,source,err) )

    }

    async onReady() {
        while (!this.state.ready) {
            await sleep(100)
        }

        this.logger.logEvent({message:'app event',event:'ready', electron:process.versions.electron})
        // before fetching the secrets: this can take several seconds if the connection is slow or has no internet access
        this.windowManager.showLoadingWindow()
        await SecretsFeature.getInstance().init({ timeout: 5000 })
        initFeaturesApp( {logger:this.logger} )
        this.checkForUpdates()?.catch( err => this.logError('checkForUpdates',err))

    }

    async checkForUpdates() {
        // can only be called once
        if (this.state.updateCheck)
            return;

        this.logger.logEvent( {message:'update check start'})

        const updateChecker = new AutoUpdate(this,{logger:this.logger})

        // Handle callback for user clicking on "Skip Update" in Loading screen
        ipcMain.once ('update-skip',()=> { 
            try {
                updateChecker.skipUpdate(); // inform update checker to skip download
                this.logger.logEvent( {message:'button clicked',button:'Install later',eventSource:'user'})
                this.windowManager.setLoading()
                this.windowManager.createMainWindow()    
            }catch(err) {
                console.log(err)
            }

        })

        this.state.updateCheck = 'active'        
        this.windowManager.setChecking();

        if (process.env.LOADER_DEBUG) {
            this.windowManager.setUpdating()
            const sleep = (ms) => new Promise( done=> setTimeout(done,ms    ))
            await sleep(50000)
        }

        const loadApp = ()=> {
            this.windowManager.setLoading()
            this.windowManager.createMainWindow()
        }

        const checkResult = await updateChecker.checkForUpdates()

        // the update can fail while the web bundle check is still running, i.e. before we get here
        if (checkResult.available && !updateChecker.updateFailed) {
            this.logger.logEvent( {message:'update check done', available:true})
            this.windowManager.setUpdating()
            updateChecker.once('app-relaunch', ()=>{ this.quitSafely()})
            updateChecker.once('app-update-failed', loadApp)
        }
        else {
            this.logger.logEvent( {message:'update check done', available:checkResult.available, isTimeout:checkResult.timeout})
            loadApp()
        }

    }


    setupCrashReporting() {
        try {
            const submitURL = this.getLoggingUrl().replace('/log','/crash')
            crashReporter.start({ 
                submitURL,
                uploadToServer: true,   
                compress:true                       
            });
            crashReporter.addExtraParameter('uuid',this.settings.uuid)
            crashReporter.addExtraParameter('appVersion',version)

            app.on('before-quit', () => {
                // Dynamically inject a flag right as the app begins graceful shutdown
                crashReporter.addExtraParameter('is_terminating', 'true');
            });

        }
        catch(err) {
            this.logger.logEvent({message:'Error', fn:'setupCrashReporting', error:err.message, stack:err.stack})
        }
    }



    logUnhandledError(err) {
        // shielding with try/catch to avoid loops due to exceptions in log library
        try {
        
            if (!this.logger)
                console.error('+++++++++++++++++++++++++++++++++',err); 
            else     
                this.logger.logEvent( {message: 'unhandled exception', error:err.message, stack: err.stack})
    
        }
        catch { }
    
    }

    onCrash(_event,_source,err) {
        this.logger.logEvent( {message:'crash in main window',event:'error',error:err.message,stack:err.stack})
    }

    initBasicLogging() {
        this.logger = new EventLogger(APP_NAME);
        this.logger.setGlobal({appVersion:version,session:this.session})
        this.appVersion = version;
        this.appName = name;
        this.restLogFilter = restLogFilter;
        this.restAdapter = undefined;

        // Already register console adapter so that we could monitor loadSettings()
        let fileName = path.join(getLogDirectory(),'./logfile.json')
        deleteFile(fileName)

        this.consoleAdapter = new ConsoleAdapter({depth:1})
        const fileAdapter = new FileAdapter({name: fileName,depth:1})
        EventLogger.registerAdapter(this.consoleAdapter,fileLogFilter);
        EventLogger.registerAdapter(fileAdapter,fileLogFilter);   
        this.EventLogger = EventLogger;

        const logUnhandledError = this.logUnhandledError.bind(this)
        unhandled({  logger: logUnhandledError, showDialog: false});             

    }

    getLoggingUrl() {
        return resolveLogUrl(getServiceUrl('logs', this.settings), this.settings);
    }

    // The profile of a custom backend domain records that domain, as the UI reads it from the settings
    initBackendDomain() {
        const domain = getCustomDomain()
        if (!domain)
            return

        AppSettings.getInstance().updateSettings({DOMAIN:domain})
        this.logger.logEvent({message:'using custom backend', domain})
    }

    initRestLogging() {
        this.logger.logEvent({message:'setting up REST logging',config:this.settings.logRest})
        if ( this.settings.logRest===undefined || this.settings.logRest.enabled===undefined || this.settings.logRest.enabled!==false ) {
            try {
                let settings  = {}
                if ( this.settings.logRest!==undefined) 
                    settings = JSON.parse(JSON.stringify((this.settings.logRest)));
                settings.url = this.getLoggingUrl()
                // a custom backend may have no log server, which must not fill up the temp folder
                if (getCustomDomain())
                    settings.keepFailedLogs = false
                // only the REST adapter leaves the user's PC, console and file logs stay local
                this.restAdapter = withPathScrubbing(new RestLogAdapter(settings));
                this.logger.logEvent({message:'REST logging initialized',settings})
                EventLogger.registerAdapter(this.restAdapter, restLogFilter)
            }
            catch(error) {
                this.logger.logEvent({message:'error',error:error.message})

                
            }
        }
        else {
            this.logger.log('REST logging disabled')

        }

    }

    getLogger() {
        return this.logger;
    }
    getRestAdapter() {
        return this.restAdapter;
    }

    setAdapterDepth(adapter, depth) {
        if ( adapter?.props)
            adapter.props.depth = depth;
    }


    initUser() {

        const appSettings = AppSettings.getInstance()

        if ( this.settings.uuid===undefined) {

            let uuid = appSettings.getUuidFromFile();
            let recovered, created
            if (!uuid || uuid==='undefined') {

                uuid = gnerateUUID();
                created = Date.now();
                    
            }
            else {
                recovered = Date.now();
            }

            if (uuid) {
                appSettings.updateSettings({uuid,recovered,created})
                appSettings.writeUuidToFile(uuid);
                this.settings.uuid = uuid;
            }
        }
        else {
            let uuid = appSettings.getUuidFromFile();
            if (!uuid)
                appSettings.writeUuidToFile(this.settings.uuid);
        }
        this.logger.setGlobal({uuid:this.settings.uuid})
    }



    emit(event,...args) {
        this.emitter.emit(event,...args)
    }

    verifyDirectory(p) {
        this.logger.logEvent({message:'verifyDirectory',path:p})
        if (p===undefined || p=='')
            return false;
    
        p = p.replace('/','');
        p = p.replace('\\','');
    
        let dir =  path.join(app.getPath('appData'),'/'+this.getName()+'/'+p);
    
        return checkDir(dir)
    }  


    onActive(hasVisibleWindows) {
        this.logger.logEvent({message:'app event',event:'active',hasVisibleWindows})

        // The dock icon was clicked while the window is minimised or hidden: macOS does not bring it back itself.
        // Never create a window here: macOS also sends this event (several times) while the app is starting, and
        // closing the main window quits the app.
        // hasVisibleWindows can be true although the main window is minimised (e.g. separate developer tools window)
        if (!hasVisibleWindows || this.windowManager.isMainWindowMinimized())
            this.windowManager.restoreMainWindow()
    
    }

    onWindowAllClosed() {
        // On macOS it is common for applications and their menu bar
        // to stay active until the user quits explicitly with Cmd + Q
        this.logger.logEvent({message:'app event',event:'window-all-closed'})

        if (this.windowManager.hasMainWindow()){
            this.windowManager.closeMainWindow()
            this.enableScreensaver();

        }

        // Route through our own quit() rather than calling app.quit() directly, so
        // this shares the same re-entrancy guard and watchdog as every other quit path.
        this.quitSafely();
    }


    disableScreensaver() {
        if ( powerSaveBlocker==undefined)
            return;
        this.logger.log("disabling screensaver");
        this.powerSaveBlockerID = powerSaveBlocker.start('prevent-display-sleep')  
    }

    enableScreensaver() {
        if ( powerSaveBlocker!=undefined  &&  this.powerSaveBlockerID!=undefined) {
            this.logger.log("re-enabling screensaver");

        if (powerSaveBlocker.isStarted( this.powerSaveBlockerID))
            powerSaveBlocker.stop( this.powerSaveBlockerID)    
        }
    }

    async onBeforeQuit(e) {

        this.logger.logEvent({message:'app event',event:'before-quit'})
        this.willQuit = true;

        // If our own quit() already started (e.g. via the in-app Quit button), this
        // before-quit is the one we triggered ourselves - let it proceed uninterrupted.
        if (this.state.isQuitting)
            return;

        // Otherwise this is an OS-level quit request (Cmd+Q, Dock "Quit") that bypassed
        // our own teardown - prevent it, flush, then re-trigger via quit().
        e.preventDefault();
        try {
            await this.restAdapter?.flush();
        } catch  {}
        this.quitSafely();

    }

    onWillQuit(e) {

        this.logger.logEvent({message:'app event',event:'will-quit'})

        // Do not preventDefault()/requit here: by the time will-quit fires, our own
        // quit() has already run its flush/cleanup (either directly, or via
        // onBeforeQuit re-triggering it), so this is Electron's native quit sequence
        // completing - let it terminate the app normally.
    }

    logError(fn,err) {
        this.logger.logEvent({message:'Error',fn,error:err?.message,stack:err?.stack})
    }

    // for callers that cannot await quit()
    quitSafely() {
        this.quit()?.catch( err => this.logError('quit',err))
    }

    async quit() {

        if (this.state.isQuitting)
            return;

        this.logger.logEvent({message:'quitting app'})

        this.state.isQuitting=true;
        // Watchdog: force termination if quit() hasn't finished within 2s. On macOS
        // this sends a real SIGKILL rather than calling app.exit() - a native BLE
        // binding used elsewhere in the app can leave Node's own exit-cleanup routine
        // deadlocked, which app.exit()/app.quit() both run through on their way out.
        // SIGKILL is delivered by the kernel and can't be intercepted or deadlocked by
        // any in-process code - the same thing a manual Dock "Force Quit" sends.
        // Windows/Linux aren't affected, so they keep the app.exit() fallback.
        setTimeout( ()=>{
            if (process.platform==='darwin')
                process.kill(process.pid,'SIGKILL')
            else
                app.exit()
        },2000)

        try {
            if ( process.env.DEBUG) this.logger.logEvent({message:'flushing adapters'})
            if ( this.restAdapter!==undefined)
                await this.restAdapter.flush();

            // Unregister all shortcuts.
            if ( process.env.DEBUG) this.logger.logEvent({message:'unregistering shortuts'})
            globalShortcut.unregisterAll()

            if ( process.env.DEBUG) this.logger.logEvent({message:'re-enabling screensaver'})
            this.enableScreensaver();

            if ( process.env.DEBUG) this.logger.logEvent({message:'running quit hooks'})
            await this.runQuitHooks();

            // On macOS, never call app.quit()/app.exit() here - once Electron's native
            // shutdown sequence begins (with zero windows already open, as is the case
            // here), it runs straight through to Node's own exit-cleanup routine
            // without yielding back to the JS event loop, and that routine can deadlock
            // inside a native BLE binding if a BLE operation was still in flight. Going
            // straight to a real SIGKILL avoids entering that sequence at all - the
            // same thing a manual Dock "Force Quit" already sends. This also means
            // 'before-quit' never fires here, so quit-time cleanup (e.g. VideoScheme's
            // ffmpeg stopAll()) must use registerQuitHook() instead.
            if (process.platform==='darwin') {
                if ( process.env.DEBUG) this.logger.logEvent({message:'SIGKILL (darwin)'})
                process.kill(process.pid,'SIGKILL')
            }
            // else if (process.platform==='linux') {
            //     process.kill(process.pid,'SIGKILL')
            // }
            else {
                if ( process.env.DEBUG) this.logger.logEvent({message:'app.quit'})
                app.quit();
            }

        }
        catch(err) {
            this.logger.logEvent({message:'quit Exception',eror:err.message,stack:err.stack}) 
        }

    }

    onSessionCreated(session) {
        this.logger.logEvent({message:'app event',event:'session-created'})
        this.logger.setGlobal({session:this.session})
    }

    onAppLoaded() {
        this.logger.logEvent({message:'incyclist event',event:'app-loaded',debug:process.env.DEBUG_BUILD});
        this.windowManager.showMainWindow()
    }

    onAppLoadFailed() {
        this.logger.logEvent({message:'incyclist event',event:'app-load-failed'});
    }

    onAppReload() {
        this.logger.logEvent({message:'incyclist event',event:'app-reloaded'});
        this.windowManager.showLoadingWindow()
    }

    onAppQuit() {
        this.logger.logEvent({message:'incyclist event',event:'app-quit'});
        this.quitSafely();
    }

    onAppBroadcast(event,args) {
        this.logger.logEvent({message:'incyclist app event',event,args});
        if ( args!==undefined) {
            this.sendBroadcast(args);
        }
    }

    sendBroadcast(event) {
        this.logger.logEvent({message:'sending Broadcast',event, ready:(this.getMainWindow()!==undefined)});
        this.windowManager.sendMainWindowEvent('app-event',event)
    }

    showAuthWindow(provider) {
        this.windowManager.createAuthWindow(provider)
       
    }

    onOAuthLoaded(provider) {
        this.logger.logEvent({message:'incyclist event',event:'outh-loaded',provider});
        this.windowManager.showAuthWindow(provider)
    }

    onOAuthLoadFailed(provider) {
        this.logger.logEvent({message:'incyclist event',event:'outh-load-failed',provider});
        this.windowManager.closeAuthWindow(provider)
    }

    onOAuthQuit(provider, sendBroadcast=true) {
        this.logger.logEvent({message:'incyclist event',event:'outh-quit',provider});
        this.windowManager.closeAuthWindow(provider)
        if (sendBroadcast)
            this.sendBroadcast({auth_window_closed:true})
    }

    getName() {
        return APP_NAME;
    }

    getVersion() {
        return APP_VERSION
    }

    getSession() {
        return this.session;
    }

    getSettings() {
        return this.settings;
    }



    getWindowManager() {
        return this.windowManager;
    }

    getMainWindow() {
        return this.windowManager.getMainWindow()
    }


    /* 
        whenever we introduce a new feature in the app, the react apps can verify that the feature is supported by the app
        This allows the react app to disable certain functionality if running in an older app whihc does not support a certain feature
     */
    initFeatures() {
        this.features = {
            localFileRender: true,
            getShell: true,
            getPath: true
//            selectDirectory: true,
//            gotoFile: true,
        }
    }
    
    supportsFeature( featureName) {
        return this.features[featureName];
    }
} 


module.exports = IncyclistApp;