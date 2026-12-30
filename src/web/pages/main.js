const { BrowserWindow,globalShortcut} =  require('electron');
const path = require('path')
const {EventLogger }= require('gd-eventlog');
const { getSourceDir } = require('../../utils');
const NativeUISupport = require('../../features/ui/feature');

class MainWindow {

    constructor( app, opts) {
        const props = opts || {}
        this.app = app;
        this.win = undefined;
        this.loaded = false;
        this.loadError = false;
        this.oldWin  = props.old; 


        //this.pageUrl = 'http://localhost:4000'; 
        this.pageUrl = 'file://'+path.join(getSourceDir() ,'../build/index.html'+"#ride"); 
        if ( this.app.settings.pageDir!==undefined) 
            this.pageUrl = 'file://'+path.join( this.app.settings.pageDir ,'index.html'+"#ride"); 
        if ( this.app.settings.pageUrl!==undefined) {
            if (this.pageUrl.endsWith('/start') || this.pageUrl.startsWith('file:'))
                this.pageUrl = this.app.settings.pageUrl;
            else 
                this.pageUrl = `${this.app.settings.pageUrl}/start`;
        }

        this.iconUrl = path.join(getSourceDir() ,"./public/favicon.ico");
        this.preloadUrl = path.join(getSourceDir() ,"./web/mainPreload.js");
        this.confirmed = false;

        this.logger = new EventLogger('MainWin')
        this.logger.set({'event-type':'lifecycle'})

        this.requestLogger = new EventLogger('Requests')

        this.create();
    }

    setUrl(url) {
        this.url = url;
    }


    create() {
        this.logger.logEvent({message:'create',url:this.pageUrl})

        this.loaded = false;
        this.loadError = false;

        this.win = new BrowserWindow({ 
            show:false,
            title:this.app.getName(),
            icon: this.iconUrl, 
            minWidth:800,
            minHeight:600,
            useContentSize :true,
            allowRunningInsecureContent :true,

            resizable:true,
            webPreferences: {
                webSecurity:false, 
                contextIsolation: false,
                nodeIntegration: true,
                preload: this.preloadUrl
            } 
        })
        this.win.removeMenu();
        if (process.env.DEBUG) {
            this.win.webContents.openDevTools();
                    
        }
        this.win.on('close',this.onClose.bind(this));
        this.win.on('closed',this.onClosed.bind(this));
        //this.win.once('ready-to-show',this.onReady.bind(this));

        this.win.on('session-end', ()=>{console.log('~~~ session-end')})
        this.win.on('unresponsive', ()=>{ console.log('~~~ unresponsive')})
        this.win.on('responsive', ()=>{console.log('~~~ responsive')})

        this.win.webContents.on('did-finish-load', ()=>{
            this.logger.logEvent({message:'did-finish-load'})
            this.onReady();
        })
        this.win.webContents.once ('did-fail-load',(event) => {this.onLoadError(event)});
        this.win.webContents.session.webRequest.onCompleted( (details) => {
            this.requestLogger.log("Loaded: "+ details.url+"["+(details.fromCache? "from cache":"downloaded") +"]");
        })
        this.win.webContents.session.webRequest.onErrorOccurred( (details)=> {
            this.requestLogger.log("Error loading: "+ details.url+":"+details.error);
        })
        this.win.webContents.session.webRequest.onBeforeSendHeaders(
            { urls: ['https://*.tile.openstreetmap.org/*'] },
            (details, callback) => {
                details.requestHeaders['Referer'] = 'https://incyclist.com';
                details.requestHeaders['User-Agent'] = `Incyclist/${this.app.appVersion} (https://github.com/incyclist)`;
                callback({ requestHeaders: details.requestHeaders });
            }
        );
        if ( this.oldWin)
            this.oldWin.win.hide();

        this.win.loadURL(this.pageUrl)        
    }

    reload() {
        this.logger.logEvent({message:'reloading ...'})
        if (!this.win)
            return;

        this.win.webContents.once ('did-fail-load',(event) => {this.onLoadError(event)});
        this.win.webContents.once ('dom-ready',(event) => {
            if (!this.loadError)
                this.onReady()
        });

        this.loaded = false;
        this.loadError = false;
        this.win.loadURL(this.pageUrl)        
    }

    show() {
        this.logger.logEvent({message:'show'})
        if ( this.win==undefined)
            this.create();
        this.win.show();
    }

    hide() {
        this.logger.logEvent({message:'hide'})
        if ( this.win==undefined)
            return;

        this.win.hide();
        this.win.close();

    }

    send(event,args) {
        this.logger.logEvent({message:'send',win:this.win!==undefined,hasWebContents:( this.win!==undefined && this.win.webContents!==undefined) })
        if ( this.win!==undefined && this.win.webContents!==undefined && !this.win.webContents.isDestroyed())
            this.win.webContents.send(event,args)
    }

    onReady() {
        let success = (this.loadError===false);

        if (this.isReady)
            return;

        this.win.maximize();

        this.logger.logEvent({message:'ready',success,win:this.win})
        if ( success) {
            this.loaded = true;
            let win = this.win;
            this.app.onAppLoaded();

            win.removeMenu();
            // Register a 'CommandOrControl+Y' shortcut listener.

            if (process.platform==='darwin') {
                globalShortcut.register('CommandOrControl+Alt+I', () => {
                    win.webContents.openDevTools();
                })
                globalShortcut.register('CommandOrControl+Alt+F', () => {
                    NativeUISupport.getInstance().toggleWindowFullScreen(win);
                })
    
            }
            else {
                globalShortcut.register('CommandOrControl+Shift+Alt+I', () => {
                    win.webContents.openDevTools();
                })    
                globalShortcut.register('CommandOrControl+Alt+F', () => {
                    NativeUISupport.getInstance().toggleWindowFullScreen(win);
                })
            }
            this.isReady = true;
        }
        else {
            this.app.onAppLoadFailed()
        }

    }
    onLoadError(event) {
        this.logger.logEvent({message:"load error :",url:event.sender?.history||this.pageUrl,event});

        setTimeout( ()=>this.reload(),3000 )
        if (!this.loaded)
            this.loadError = true;        
    }
  
    onClosed() {
        this.logger.logEvent({message:'closed'})
        this.win = undefined;

        this.app.onAppQuit();
    }

    onClose(e) {
        // On the first attempt, hold the close and ask the renderer to confirm first
        // (device teardown, "Disconnecting..." UI). confirmClose() re-triggers close()
        // once that's done, with this.confirmed already set - let that second attempt
        // proceed normally instead of looping back here again.
        if (!this.confirmed) {
            e.preventDefault()
            this.send( 'app-event',{component:'app',closing:true })
        }
    }

    /**
     * Chromium slows down a window that is minimised or covered: timers only run once per minute and videos are
     * paused. A ride has to continue at normal speed, but only then, as this costs CPU.
     *
     * Allowing it again while the window is hidden only has an effect once the window is hidden the next time
     */
    setRunInBackground(enabled) {
        if (!this.win || this.win.isDestroyed())
            return
        this.logger.logEvent({message:'run in background', enabled})
        this.win.webContents.setBackgroundThrottling(!enabled)
    }

    confirmClose() {
        this.confirmed = true;
        this.win?.close()
    }

}

module.exports = MainWindow;