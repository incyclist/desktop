const AutoUpdate = require ('.' )
const axios = require('axios')
const UpdaterFactory = require('./binding/factory')
const EventEmitter = require('events')

const mockExtract = jest.fn( ()=> Promise.resolve({success:true}))
const UpdatehandlerBase = require('./binding/base')
jest.mock('../zip',()=>{
    return {
        ZipData: jest.fn( ()=> ({
            extract: mockExtract
        }))
    }
})


describe( 'AutoUpdate',()=> {
    beforeAll(() => {
        jest.useFakeTimers()
    })

    afterAll(() => {
        jest.useRealTimers()
    })

    afterEach(() => {
        jest.runOnlyPendingTimers()
        jest.clearAllTimers()
    })

    describe('performWebUpdateCheck',()=>{

        let a;
        let version = '1.0';

        beforeEach( ()=>{
            jest.mock('axios')
            const app = {
                settings:{},
                getName: ()=>'Incyclist',
                getVersion: ()=>version,
                verifyDirectory: jest.fn(),
                getAppDirectory: jest.fn(()=>'./test/out') 
            }
            a = new AutoUpdate(app);
        })
        afterEach( ()=>{
            jest.unmock('axios')

        })

        test('success',async ()=>{
            const data = { 
                appVersion: "0.9.4", reactVersion: "0.6", size: 4349536,
                setting: {
                  logRest: { sendInterval: 10}
                }
              }
            axios.get = jest.fn( ()=> Promise.resolve({data}))
            const res = await a.performWebUpdateCheck()
            expect(res.available).toBe(true)
            expect(res.data).toBe(data)
            expect(res.promise).toBeUndefined()

        })

        test('error',async ()=>{
            axios.get = jest.fn( ()=> Promise.reject( new Error('some error')))
            const res = await a.performWebUpdateCheck()
            expect(res.available).toBe(false)
            expect(res.data).toBeUndefined()
            expect(res.promise).toBeUndefined()
            
        })

        test('timeout',async ()=>{
            a.getWebTimeout = jest.fn().mockReturnValue(10)
            const data = { 
                appVersion: "0.9.4", reactVersion: "0.6", size: 4349536,
                setting: {
                  logRest: { sendInterval: 10}
                }
              }

            axios.get = jest.fn( async ()=> { 
                await new Promise ( done=> setTimeout(done,100))
                return Promise.resolve({data})
            })
            const promise = a.performWebUpdateCheck()
            
            // Fast-forward time to trigger timeout
            jest.advanceTimersByTime(10)
            
            const res = await promise
            expect(res.available).toBeUndefined()
            expect(res.timeout).toBe(true)
            expect(res.data).toBeUndefined()
            expect(res.promise).toBeDefined()

            // Fast-forward time to complete the delayed axios call
            jest.advanceTimersByTime(100)
            
            const res1 = await res.promise
            expect(res1.available).toBe(true)
            expect(res1.data).toBe(data)
            expect(res1.promise).toBeUndefined()
        })

    })


    describe('performAppUpdateCheck',()=>{

        let a;
        let version = '1.0';
        let original;

        class MockUpdater extends EventEmitter {

            

        }
        const mock = new MockUpdater() 

        beforeEach( ()=>{            
            original = UpdaterFactory.getBinding
            UpdaterFactory.getBinding = jest.fn( (server,url) => {
                const updater = new UpdatehandlerBase()
                updater.autoUpdater = mock
                
                return updater
            })
            const app = {
                settings:{},
                getName: ()=>'Incyclist',
                getVersion: ()=>version,
                verifyDirectory: jest.fn(),
                getAppDirectory: jest.fn(()=>'./test/out') 
            }

            a = new AutoUpdate(app);

        })
        afterEach( ()=>{
            UpdaterFactory.getBinding = original

        })

        test('success',async ()=>{
            mock.checkForUpdates=jest.fn( ()=> { 
                mock.emit('checking-for-update') 
                mock.emit('update-available') 
                return new Promise (done=>{})
            })          

            
            const res = await a.performAppUpdateCheck()
            expect(res.available).toBe(true)
            expect(res.promise).toBeUndefined()
        })

        test('no updates',async ()=>{
            mock.checkForUpdates=jest.fn( ()=> { 
                mock.emit('checking-for-update') 
                mock.emit('update-not-available') 
                return new Promise (done=>{})
            })          

            
            const res = await a.performAppUpdateCheck()
            expect(res.available).toBe(false)
            expect(res.promise).toBeUndefined()
        })

        test('timeout',async ()=>{
            mock.checkForUpdates=jest.fn( ()=> { 
                setTimeout( ()=>{
                    mock.emit('checking-for-update') 
                    mock.emit('update-available') 
                },10000)
                return new Promise (done=>{})
            })          

            a.getAppTimeout = jest.fn().mockReturnValue(10)
            
            const promise = a.performAppUpdateCheck()
            
            // Fast-forward time to trigger timeout
            jest.advanceTimersByTime(10)
            
            const res = await promise
            expect(res.available).toBe(undefined)
            expect(res.timeout).toBe(true)
            expect(res.promise).toBeDefined()
        })

        test('autoupdate disabled',async ()=>{
            mock.checkForUpdates=jest.fn( ()=> { 
                return null
            })          

            
            const res = await a.performAppUpdateCheck()
            expect(res.available).toBe(false)
            expect(res.promise).toBeUndefined()
        })

    })

    describe('web bundle version',()=>{

        let a;

        beforeEach( ()=>{
            const app = {
                settings:{},
                getName: ()=>'Incyclist',
                getVersion: ()=>'1.0'
            }
            a = new AutoUpdate(app,{logger:{logEvent:jest.fn()}});
            a.processSettingsUpdate = jest.fn()
            a.createTempDir = jest.fn()
            a.downloadWebBundle = jest.fn()
        })

        test.each(['26.11.14','0.6.0','26.1.31-beta.1','26.12.0-test','alpha','beta','debug','latest','snapshot','test'])('accepts %s',(reactVersion)=>{
            expect(a.hasValidWebVersion({reactVersion})).toBe(true)
        })

        test.each([undefined,null,1,'','..','../..','0.6','26.04.1','26.11.14-rc.1','1.0.0+5','nightly','BETA','1.2','1.2.3.4','1.2.3-','1.2.3-beta.','1.2.3-beta.x','1.2.3-beta.1.2','1.2.3-beta-1','1.0/../../x','1.0\\..\\x','1.0?x=1','1.0#x','1.0%2f'])('rejects %s',(reactVersion)=>{
            expect(a.hasValidWebVersion({reactVersion})).toBe(false)
        })

        test.each(['updateWebForCurrentLaunch','updateWebForNextLaunch'])('%s ignores an update with an invalid version',async (method)=>{
            await a[method]({reactVersion:'1.0/../../x', setting:{test:1}})

            expect(a.processSettingsUpdate).not.toHaveBeenCalled()
            expect(a.createTempDir).not.toHaveBeenCalled()
            expect(a.downloadWebBundle).not.toHaveBeenCalled()
        })

    })

    describe('updateAppForCurrentLaunch',()=>{

        let a;
        let version = '1.0';
        let original;
        
        const mock = new EventEmitter() 

        beforeEach( ()=>{            
            original = UpdaterFactory.getBinding
            UpdaterFactory.getBinding = jest.fn( (server,url) => {
                const updater = new UpdatehandlerBase()
                updater.autoUpdater = mock
                
                return updater
            })
            const app = {
                settings:{},
                getName: ()=>'Incyclist',
                getVersion: ()=>version,
                verifyDirectory: jest.fn(),
                getAppDirectory: jest.fn(()=>'./test/out') 
            }
            a = new AutoUpdate(app);
        })
        afterEach( ()=>{
            UpdaterFactory.getBinding = original
        })

        test('success',async ()=>{
            a.emit = jest.fn()
            mock.quitAndInstall = jest.fn( () => { mock.emit('before-quit-for-update')})

            setTimeout( ()=>{
                mock.emit('update-downloaded')          
            },50)          

            
            a.updateAppForCurrentLaunch()

            // Fast-forward time to trigger the update-downloaded event
            jest.advanceTimersByTime(50)

            expect(mock.quitAndInstall).toHaveBeenCalled()
            expect(a.emit).toHaveBeenCalledWith('app-relaunch')
        })

        test('installation fails',()=>{
            const failed = jest.fn()
            const relaunch = jest.fn()
            a.on('app-update-failed',failed)
            a.on('app-relaunch',relaunch)
            mock.quitAndInstall = jest.fn( () => { mock.emit('error',new Error('EACCES: permission denied')) })

            a.updateAppForCurrentLaunch()
            mock.emit('update-downloaded')

            expect(failed).toHaveBeenCalledTimes(1)
            expect(relaunch).not.toHaveBeenCalled()
            expect(a.updateFailed).toBe(true)
        })

        test('download fails',()=>{
            const failed = jest.fn()
            a.on('app-update-failed',failed)
            mock.quitAndInstall = jest.fn()

            a.updateAppForCurrentLaunch()
            mock.emit('error',new Error('net::ERR_CONNECTION_RESET'))
            mock.emit('update-downloaded')

            expect(failed).toHaveBeenCalledTimes(1)
            expect(mock.quitAndInstall).not.toHaveBeenCalled()
        })

        test('fails after the user has skipped the update',()=>{
            const failed = jest.fn()
            a.on('app-update-failed',failed)

            a.updateAppForCurrentLaunch()
            a.skipUpdate()
            mock.emit('error',new Error('some error'))

            expect(failed).not.toHaveBeenCalled()
        })


    })


})