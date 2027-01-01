const AppSettings = require('./AppSettings')
const {getValue,setValue} = require('./AppSettings')

jest.mock('fs')
const fs = require('fs')

const TEST_DATA = {
    "store": {
        "book": [ 
          {
            "category": "reference",
            "author": "Nigel Rees",
            "title": "Sayings of the Century",
            "price": 8.95
          }, {
            "category": "fiction",
            "author": "Evelyn Waugh",
            "title": "Sword of Honour",
            "price": 12.99
          }, {
            "category": "fiction",
            "author": "Herman Melville",
            "title": "Moby Dick",
            "isbn": "0-553-21311-3",
            "price": 8.99
          }, {
             "category": "fiction",
            "author": "J. R. R. Tolkien",
            "title": "The Lord of the Rings",
            "isbn": "0-395-19395-8",
            "price": 22.99
          }
        ],
        "bicycle": {
          "color": "red",
          "price": 19.95
        }
      }
}


describe('AppSettings',()=> {

    describe('constructor',()=> {
        let fn;
        let env = JSON.parse(JSON.stringify(process.env))
        beforeAll( ()=> {
            fn = AppSettings.prototype.loadSettings;
        })

        beforeEach( ()=> {
            AppSettings.prototype.loadSettings = jest.fn();
            process.env = JSON.parse(JSON.stringify(env));
        })

        afterAll( ()=> {
            AppSettings.prototype.loadSettings = fn;
        })

        test('no arguments', ()=> {
            const s = new AppSettings();
            expect(s.logger).toBeDefined();
            expect(s.queue).toMatchObject([])
            expect(s.state).toMatchObject( {saveJSONBusy: false,dirty: false})
            expect(s.loadSettings).toHaveBeenCalled()
            expect(s.environment).toBe('prod')
        } )

        test('props.environment is set',()=> {
            process.env.ENVIRONMENT = 'beta'
            const s = new AppSettings({environment:'alpha'});
            expect(s.environment).toBe('alpha')
        }) 
        test('props.environment is not set, env variable ENVIRONMENRT is set',()=> {
            process.env.ENVIRONMENT = 'beta'
            const s = new AppSettings();
            expect(s.environment).toBe('beta')
        }) 

    })
    describe ('getValue',()=>{

        test('child of array',()=>{
            expect(getValue(TEST_DATA,'store.book.0.author')).toEqual('Nigel Rees')
        })

        test('top level',()=>{
            expect(getValue(TEST_DATA,'store')).toMatchObject( TEST_DATA.store)

        })
        test('first level',()=>{
            expect(getValue(TEST_DATA,'store.bicycle')).toMatchObject({color:'red',price:19.95})

        })

        test('not found',()=>{
            expect(getValue(TEST_DATA,'store.cars')).toBeUndefined()

        })

        test('not found with default',()=>{
            expect(getValue(TEST_DATA,'store.cars',{x:1})).toMatchObject({x:1})

        })

        test('getValue() returns cloned object',()=> {
            const settings = JSON.parse(JSON.stringify(TEST_DATA));
            const value = getValue(settings,'store.book.0')
            value.author = 'John Doe'
            expect(settings.store.book[0].author).toEqual('Nigel Rees')
        })

    })

    describe ('setValue',()=>{

        test('child of array',()=>{
            const settings = JSON.parse(JSON.stringify(TEST_DATA));
            const res = setValue(settings,'store.book.0.author','John Doe')
            expect(res).toEqual('John Doe')
            expect(settings.store.book[0].author).toEqual('John Doe')
            
        })

        test('first level',()=>{
            const settings = JSON.parse(JSON.stringify(TEST_DATA));
            const res = setValue(settings,'store','John Doe')
            expect(res).toEqual('John Doe')
            expect(settings.store).toEqual('John Doe')
        })

        test('empty key',()=>{
            const settings = JSON.parse(JSON.stringify(TEST_DATA));
            expect (()=>setValue(settings,'','John Doe')).toThrow()
        })

        test('undefined key',()=>{
            const settings = JSON.parse(JSON.stringify(TEST_DATA));
            expect (()=>setValue(settings,undefined,'John Doe')).toThrow()
        })

        test(' key not found',()=>{
            const settings = JSON.parse(JSON.stringify(TEST_DATA));
            const res = setValue(settings,'store.cars','John Doe')
            expect(res).toEqual('John Doe')
            expect(settings.store.cars).toEqual('John Doe')
            
        })

        test(' parent key not found',()=>{
            const settings = JSON.parse(JSON.stringify(TEST_DATA));
            const res = setValue(settings,'dealer.cars',{owner:'John Doe'})
            expect(res).toMatchObject({owner:'John Doe'})
            expect(settings.dealer.cars.owner).toEqual('John Doe')
            
        })


        test(' child key not found',()=>{
            const settings = JSON.parse(JSON.stringify(TEST_DATA));
            const res = setValue(settings,'store.motorbike.harley.owner','John Doe')
            expect(res).toEqual('John Doe')
            expect(settings.store.motorbike.harley.owner).toEqual('John Doe')
            
        })

    })

    describe( 'fileSync',()=>{

        let s;
        let fn;

        beforeAll( ()=> {
            fn = AppSettings.prototype.loadSettings;
        })

        afterAll( ()=> {
            AppSettings.prototype.loadSettings = fn;
        })

        beforeEach( ()=> {
            AppSettings.prototype.loadSettings = jest.fn();
            s = new AppSettings();
            s.getSettingsFileName = jest.fn( ()=>'test.json')
        })

        test('succes',async ()=> {
            s.state.dirty = true;
            s.settings = {}
            s.saveJSON = jest.fn( ()=>true)

            await s.fileSync();
            expect( s.saveJSON).toHaveBeenCalled();
            expect( s.state.dirty).toBeFalsy();
        })

        test('saveJSON resolves with false -> remains dirty',async ()=> {
            s.state.dirty = true;
            s.settings = {}
            s.saveJSON = jest.fn( ()=>false)

            await s.fileSync();
            expect( s.saveJSON).toHaveBeenCalled();
            expect( s.state.dirty).toBeTruthy();
            
        })

        test('error in saveJSON -> remains dirty',async ()=> {
            s.state.dirty = true;
            s.settings = {}
            s.saveJSON = jest.fn( ()=>Promise.reject('error'))

            await s.fileSync();
            expect( s.saveJSON).toHaveBeenCalled();
            expect( s.state.dirty).toBeTruthy();
            
        })

        test('settings changed during the save -> remains dirty',async ()=> {
            s.state.dirty = true;
            s.settings = {}
            s.saveJSON = jest.fn( async ()=>{ s.state.dirty = true; return true })

            await s.fileSync();
            expect( s.state.dirty).toBeTruthy();
        })

        test('not dirty -> saveJson not called',async ()=> {
            s.state.dirty = false;
            s.settings = {}
            s.saveJSON = jest.fn( ()=>true)

            await s.fileSync();
            expect( s.saveJSON).not.toHaveBeenCalled();
            expect( s.state.dirty).toBeFalsy();
            
        })

        test('settings not set -> saveJson not set, remains dirty',async ()=> {
            s.state.dirty = true;
            s.settings = undefined
            s.saveJSON = jest.fn( ()=>true)
            
            await s.fileSync();
            expect( s.saveJSON).not.toHaveBeenCalled();
            expect( s.state.dirty).toBeTruthy();
        })

    })

    describe('saving the settings file',()=>{

        let s
        let writeError

        const saveErrors = (message='JSON save error')=> s.logger.logEvent.mock.calls.filter( ([e])=>e.message===message)

        beforeEach( ()=>{
            fs.existsSync.mockReturnValue(true)

            s = new AppSettings()
            s.logger = {logEvent:jest.fn()}
            s.getSettingsFileName = jest.fn( ()=>'settings.json')
            s.settings = {uuid:'1'}
            s.state.dirty = true

            writeError = null
            // as with the real fs, an exception in the callback does not reach the caller of writeFile
            fs.writeFile.mockImplementation( (_name,_data,_opts,done)=>{
                setImmediate( ()=>{ try { done(writeError) } catch { /* unhandled exception */ } })
            })
        })

        afterEach( ()=>{
            fs.existsSync.mockReset()
            fs.unlinkSync.mockReset()
            fs.copyFileSync.mockReset()
            fs.writeFile.mockReset()
        })

        test('temp file cannot be deleted -> further saves still work',async ()=>{
            fs.unlinkSync.mockImplementation( ()=>{ throw new Error('EBUSY: resource busy or locked') })

            await s.saveJSON({uuid:'1'},'settings.json')
            expect(s.state.saveJSONBusy).toBe(false)

            await s.saveJSON({uuid:'1',stats:{launches:1}},'settings.json')
            expect(JSON.parse(fs.writeFile.mock.lastCall[1])).toEqual({uuid:'1',stats:{launches:1}})
        })

        test('write error -> unchanged settings are saved by the next sync',async ()=>{
            writeError = new Error('EPERM: operation not permitted')
            await s.fileSync()
            expect(s.state.dirty).toBe(true)

            writeError = null
            await s.fileSync()
            expect(fs.writeFile).toHaveBeenCalledTimes(2)
            expect(s.state.dirty).toBe(false)
        })

        test('disk full while copying the temp file -> remains dirty',async ()=>{
            fs.copyFileSync.mockImplementation( ()=>{ throw new Error('ENOSPC: no space left on device') })

            await s.fileSync()

            expect(s.state.dirty).toBe(true)
            expect(s.state.saveJSONBusy).toBe(false)
        })

        test('sync while another save is running -> is repeated',async ()=>{
            const first = s.fileSync()
            s.settings = {uuid:'1',stats:{launches:1}}
            s.state.dirty = true
            await s.fileSync()
            await first
            expect(s.state.dirty).toBe(true)

            await s.fileSync()
            expect(JSON.parse(fs.writeFile.mock.lastCall[1])).toEqual({uuid:'1',stats:{launches:1}})
            expect(s.state.dirty).toBe(false)
        })

        test('identical errors are logged once, and again after a successful save',async ()=>{
            writeError = new Error('EPERM: operation not permitted')
            await s.fileSync()
            await s.fileSync()
            expect(saveErrors()).toHaveLength(1)

            writeError = null
            await s.fileSync()

            writeError = new Error('EPERM: operation not permitted')
            s.settings = {uuid:'2'}
            s.state.dirty = true
            await s.fileSync()
            expect(saveErrors()).toHaveLength(2)
        })

        test('temp file cannot be restored -> is also logged once',async ()=>{
            writeError = new Error('ENOSPC: no space left on device')
            // only the copy back fails, not the backup before the save
            fs.copyFileSync.mockImplementation( (from)=>{ if (from.endsWith('.tmp')) throw new Error('EIO: i/o error') })

            await s.fileSync()
            await s.fileSync()

            expect(saveErrors()).toHaveLength(1)
            expect(saveErrors('JSON save Exception')).toHaveLength(1)
        })

        test('settings changed back after a write error -> are written again',async ()=>{
            await s.fileSync()

            writeError = new Error('EPERM: operation not permitted')
            s.settings = {uuid:'2'}
            s.state.dirty = true
            await s.fileSync()

            writeError = null
            s.settings = {uuid:'1'}
            await s.fileSync()

            expect(fs.writeFile).toHaveBeenCalledTimes(3)
            expect(JSON.parse(fs.writeFile.mock.lastCall[1])).toEqual({uuid:'1'})
        })
    })

    describe('getUuidFromFile',()=>{

        test( 'file contains a uuid',()=>{
            const s = new AppSettings();
            s.fs = {
                existsSync: jest.fn( ()=> true),
                readFileSync: jest.fn( ()=> '1234')
            }

            const res = s.getUuidFromFile();
            expect(res).toBe('1234')
        })

        test( 'file does not exist',()=>{
            const s = new AppSettings();
            s.fs = {
                existsSync: jest.fn( ()=> false),
                readFileSync: jest.fn( ()=> '1234')
            }

            const res = s.getUuidFromFile();
            expect(res).toBeUndefined()
        })

        test( 'file is empty',()=>{
            const s = new AppSettings();
            s.fs = {
                existsSync: jest.fn( ()=> true),
                readFileSync: jest.fn( ()=> '')
            }

            const res = s.getUuidFromFile();
            expect(res).toBeUndefined()
        })

        test( 'error while reading',()=>{
            const s = new AppSettings();
            s.fs = {
                existsSync: jest.fn( ()=> true),
                readFileSync: jest.fn( ()=> {throw new Error('test')})
            }

            const res = s.getUuidFromFile();
            expect(res).toBeUndefined()
        })

    })

})

describe('AppSettings - getAppInfo (IPC handler)',()=> {
    const { ipcMain } = require('electron')

    const getHandler = () => {
        ipcMain.on.mockClear()
        AppSettings.register({})
        const call = ipcMain.on.mock.calls.find( c=>c[0]==='appSettings-getAppInfo')
        return call[1]
    }

    let logSpy
    beforeEach( ()=> { logSpy = jest.spyOn(console,'log').mockImplementation(()=>{}) })
    afterEach( ()=> { logSpy.mockRestore() })

    test('reports the original error and answers with null if the app info is not available yet',()=> {
        // the electron mock has no app.incyclistApp
        const handler = getHandler()
        const event = {}

        handler(event)

        expect(logSpy).toHaveBeenCalledWith('~~~~ ERROR ', expect.any(TypeError))
        expect(event.returnValue).toBeNull()
    })
})

describe('loadJSON error handling',()=>{

    const createSettings = () => {
        const settings = AppSettings.getInstance()
        settings.logger = { log: jest.fn(), logEvent: jest.fn() }
        settings.loadFile = jest.fn().mockReturnValue({json:{a:1}})
        settings.merge = jest.fn( ()=>{ throw new Error('merge failed') })
        return settings
    }

    test('returns the default and logs the original error',()=>{
        const settings = createSettings()
        const defValue = {b:2}

        expect(settings.loadJSON('file.json',defValue)).toBe(defValue)
        expect(settings.logger.logEvent).toHaveBeenCalledWith({message:'JSON load error',error:'merge failed'})
    })

    test('passes the error on if requested',()=>{
        const settings = createSettings()

        const res = settings.loadJSON('file.json',{},{passErrors:true})

        expect(res.jsonError.message).toBe('merge failed')
    })
})

