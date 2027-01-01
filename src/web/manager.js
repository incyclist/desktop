const LoadingWindow = require('./pages/loading');
const MainWindow = require('./pages/main');
const OAuthWindow = require('./pages/oauth');

class WindowManager {

    constructor(app) {
        this.mainWindow = undefined;
        this.loadingWindow = undefined;
        this.authWindows = {}
        this.app = app;

    }

    getMainWindow() {
        return this.mainWindow
    }

    setChecking() {
        if ( this.loadingWindow)
            this.loadingWindow.setChecking();
    }

    setLoading() {        
        if ( this.loadingWindow)
            this.loadingWindow.setLoading();
    }

    setUpdating() {         
        if ( this.loadingWindow)
            this.loadingWindow.setUpdating();
    }

    getActiveWindow() {
        if (this.mainWindow!==undefined)
            return this.mainWindow.win;
        if (this.loadingWindow!==undefined)
            return this.loadingWindow.win;
    }

    showLoadingWindow() {
        if (!this.loadingWindow)
            this.loadingWindow = new LoadingWindow(this.app);
        this.loadingWindow.show();

    }

    createMainWindow() {
        // every main window runs a complete app (incl. device connections), so there must never be a second one
        if (this.mainWindow?.win)
            return;

        this.mainWindow = new MainWindow(this.app);        
    }

    isMainWindowMinimized() {
        return Boolean(this.mainWindow?.win?.isMinimized())
    }

    restoreMainWindow() {
        this.app.logger?.logEvent({message:'restore main window', open:Boolean(this.mainWindow?.win),
            ready:Boolean(this.mainWindow?.isReady), minimized:this.isMainWindowMinimized()})

        // not while the page is still loading: the loading screen is shown until then
        if (!this.mainWindow?.win || !this.mainWindow.isReady)
            return;

        const win = this.mainWindow.win
        if (this.isMainWindowMinimized())
            win.restore()
        win.show()
    }

    hasMainWindow() {
        return this.mainWindow!==undefined && this.mainWindow!==null
    }

    showMainWindow() {
        if ( this.loadingWindow!==undefined && this.mainWindow!==undefined) {
            this.loadingWindow.hide();
            this.mainWindow.show()
        }
        this.closeAuthWindow()
    }

    sendMainWindowEvent(key,event) {
        if ( this.mainWindow!==undefined)
            this.mainWindow.send( key,event)
    }

    closeMainWindow() {
        let win = this.mainWindow!==undefined ? this.mainWindow.win : undefined;

        if ( win!==undefined && win.webContents!==undefined) {
            const storage =win.webContents.session;
            if ( storage!==undefined)
                storage.flushStorageData();

            const cookies = win.webContents.session.cookies;
            if ( cookies!==undefined)
                cookies.flushStore( function() {});
        }

    }

    createAuthWindow(provider) {
        let window = this.authWindows[provider]
        if (!window) {
            window = new OAuthWindow(this.app,provider);
            this.authWindows[provider] = window;
        }
    }
    
    showAuthWindow(provider) { 
        let window = this.authWindows[provider]
        if (window) 
            window.show()

    }


    closeAuthWindow(provider) {
        let window = this.authWindows[provider]
        if (window) 
            window.hide()

    }

    focusActive() {
        if (this.getActiveWindow()) {
            const win = this.getActiveWindow();
            if (win.isMinimized()) 
                win.restore()
            win.focus()
        }

    }


}

module.exports = WindowManager