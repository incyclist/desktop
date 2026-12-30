const {shell,ipcMain,app} = require('electron')
const {defineLogEventMethod, checkDir, getAppDirectory} = require ('../../utils');
const {ipcCall,   ipcHandle, ipcCallNoResponse, ipcHandleNoResponse,ipcRegisterBroadcast} = require ('../utils')
const path = require('path')
const {promises} = require('fs')
const fs = promises
const os = require('os')
const Feature = require('../base');

 
class NativeUISupport extends Feature {

  static _instance;

  static getInstance(props = {}) {
    if (!NativeUISupport._instance)
      NativeUISupport._instance = new NativeUISupport(props)
    return NativeUISupport._instance
  }

  constructor(props = {}) {
    super()
    const {logger}  = props;
    this.logger = defineLogEventMethod(props.logger || console);
    this.shell = shell;
  } 

  setLogger(logger) {
    this.logger = logger
  }

  disableScreensaver() {
    app.incyclistApp.disableScreensaver();
    return true;
  }
  enableScreensaver() {
    app.incyclistApp.enableScreensaver();
    return true;
  }

  // the UI enables this while the rider is riding, see MainWindow.setRunInBackground()
  setRunInBackground(enabled) {
    app.incyclistApp.getMainWindow()?.setRunInBackground(enabled===true)
  }

  toggleFullScreen(){
    try {
      const win = app.incyclistApp.getWindowManager().getActiveWindow()
      if (!win)
        return false

      this.toggleWindowFullScreen(win)
      return true
    }
    catch(err) {
      this.logger.logEvent( {message:'error',fn:'on(ui-toggleFullScreen)',error:err.message||err, stack:err.stack})
      return false;
    }
  }

  // shared by the IPC call and the keyboard shortcut, so both use the same fullscreen mode
  toggleWindowFullScreen(win) {
    if (os.platform() === 'darwin') {
      // macOS: use simple (pre-Lion) fullscreen; leave native fullscreen first if it was entered via the green button
      if (win.isFullScreen()) {
        win.setFullScreen(false)
        return
      }
      win.setSimpleFullScreen(!win.isSimpleFullScreen());
    }
    else  {
      win.setFullScreen(!win.isFullScreen());
    }
  }

  // Open an URL in a Browser
  openExternal(url) {
    try {
        shell.openExternal(url)
    }
    catch ( err) {
        this.logger.logEvent( {message:'openUrl error',error:err.message})
    }
  }

  // Open an URL in a new window within the app
  async openWindow(url) {

      // TODO    

  }

  confirmExit() {
    // confirmClose() closes the window normally (not destroy()), so the renderer's
    // beforeunload still fires and releases native device handles before quitting.
    let mainWindow = app.incyclistApp.getMainWindow();
    mainWindow?.confirmClose()

  }

  showItemInFolder(filename) {
    try {
        shell.showItemInFolder(filename)
    }
    catch ( err) {
        this.logger.logEvent( {message:'showItemInFolder error',error:err.message})
    }
  }
 
  async takeScreenshot(props) {
    const JPEG_QUALITY_DEFAULT = 70; 
    const {fileName = 'screenshot'} = props
        
    let win = app.incyclistApp.getWindowManager().getActiveWindow();
    let img = await win.capturePage();            
    let data = img.toJPEG(JPEG_QUALITY_DEFAULT)
    const appDir = getAppDirectory()
    
    const screenShotDir = path.join(appDir,'./screenshots')
    checkDir(screenShotDir);
    const fullPath = path.join( screenShotDir,`./${fileName}` )
    try {
        await fs.writeFile(fullPath, data)
    }
    catch(err) {
      this.logger.logEvent( {message:'error',fn:'takeScreenshot()',error:err.message||err, stack:errstack})
    }

    return fullPath


  }

  quitRequest() {
    // Route through the same 'app-event'/closing:true handshake used by the window's
    // close (X) button, instead of calling app.incyclistApp.quit() directly. That
    // shortcut skipped the renderer entirely - onAppExit() (MQTT session-end message,
    // device teardown) never ran, and the "Disconnecting..." UI never showed.
    const mainWindow = app.incyclistApp.getMainWindow();
    if (mainWindow) {
      mainWindow.send('app-event', {component:'app', closing:true});
    } else {
      app.incyclistApp.quit();
    }
  }

  sendBroadcast(event) {
    app.incyclistApp.sendBroadcast(event)
  }

  register(props) {


    ipcHandle('ui-disableScreensaver',this.disableScreensaver.bind(this),ipcMain)
    ipcHandle('ui-enableScreensaver',this.enableScreensaver.bind(this),ipcMain)
    ipcHandleNoResponse('ui-setRunInBackground',this.setRunInBackground.bind(this),ipcMain)
    ipcHandle('ui-toggleFullScreen',this.toggleFullScreen.bind(this),ipcMain)
    ipcHandle('ui-quit',this.quitRequest.bind(this),ipcMain)
    ipcHandle('ui-take-screenshot',this.takeScreenshot.bind(this),ipcMain)
    ipcHandle('ui-open-window',this.openWindow.bind(this),ipcMain)
    ipcHandle('ui-confirm-exit',this.confirmExit.bind(this),ipcMain)
    ipcHandleNoResponse('ipc-sendBroadcast', this.sendBroadcast.bind(this),ipcMain)


  }

  registerRenderer( spec, ipcRenderer) {

    spec.showItemInFolder = (fileName) => this.showItemInFolder(fileName);
    spec.openPath = (path) => shell.openPath(path);
    spec.openExternal = (url) => this.openExternal(url);
    spec.beep = shell.beep;
    spec.shell = shell;


    spec.ui={}
    spec.ui.disableScreensaver   = ipcCall('ui-disableScreensaver',ipcRenderer)        
    spec.ui.enableScreensaver    = ipcCall('ui-enableScreensaver',ipcRenderer)        
    spec.ui.setRunInBackground   = ipcCallNoResponse('ui-setRunInBackground',ipcRenderer)
    spec.ui.toggleFullScreen     = ipcCall('ui-toggleFullScreen',ipcRenderer)
    spec.ui.quit                 = ipcCall('ui-quit',ipcRenderer)
    spec.ui.takeScreenshot       = ipcCall('ui-take-screenshot',ipcRenderer)
    spec.ui.openWindow           = ipcCall('ui-open-window',ipcRenderer)
    
    spec.ui.confirmExit         = ipcCall('ui-confirm-exit',ipcRenderer)

    spec.ipc={}
    spec.ipc.sendBroadcast       = ipcCallNoResponse('ipc-sendBroadcast',ipcRenderer)
    ipcRegisterBroadcast(spec.ipc,'app-event',ipcRenderer)

    spec.registerFeatures( [
        'shell.showItemInFolder', 'shell.openPath', 'shell.openExternal', 'shell.beep', 
        'ui.screensaver','ui.toggleFullSccreen', 'ui.toggleFullScreen', 'ui.quit', 'ui.screenshot','ui.confirmExit',
        'ui.runInBackground',
        'ipc.broadcast'
    ] )
  }

}

module.exports = NativeUISupport