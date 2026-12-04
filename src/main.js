/* istanbul ignore file */
const { app: electronApp } = require('electron')

// has to happen before app.js is loaded, so that all app data ends up in the right profile
try {
    require('./utils/profile').setupProfile()
}
catch (err) {
    console.error(err.message)
    electronApp.exit(1)
    process.exit(1)
}

const Incyclist = require('./app.js')

function isSquirrelBusy() {
    return require('electron-squirrel-startup')
}

if(isSquirrelBusy())
    process.exit();
else {
    Incyclist.configureCommandLine(); // must run synchronously, before any await, to apply before Chromium's native init

    Incyclist.init().then( ()=>{
        const app = new Incyclist()

        app.checkSingleInstance(); // will terminate if app is already running
        app.start().catch( err => app.logError('start',err))

    }).catch( err => console.error(err))
}


