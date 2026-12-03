const path = require('node:path')
const { resolveDomain, setCustomDomain, getServiceUrl } = require('./backend')
const { getAppDirectory } = require('./index')

describe('backend', () => {

    afterEach(() => {
        setCustomDomain(undefined)
    })

    describe('resolveDomain', () => {

        test('no argument and no setting means the Incyclist backend', () => {
            expect(resolveDomain(['electron', './'], {})).toBeUndefined()
            expect(resolveDomain([], undefined)).toBeUndefined()
        })

        test('uses the DOMAIN setting', () => {
            expect(resolveDomain([], { DOMAIN: 'Example.org' })).toBe('example.org')
        })

        test('the launch argument wins over the setting', () => {
            expect(resolveDomain(['--backend-domain=dev.local:8443'], { DOMAIN: 'example.org' })).toBe('dev.local:8443')
        })

        test('the launch argument can switch back to the Incyclist backend', () => {
            expect(resolveDomain(['--backend-domain=incyclist.com'], { DOMAIN: 'example.org' })).toBeUndefined()
        })

        test.each(['', 'https://example.org', '../up', 'a/b', 'a..b', 'host:port'])('rejects "%s"', (value) => {
            expect(() => resolveDomain([`--backend-domain=${value}`])).toThrow('invalid backend domain')
        })
    })

    describe('getServiceUrl', () => {
        const SERVICES = ['updates', 'ffmpeg', 'bleServer', 'secrets', 'auth', 'logs']

        test.each(SERVICES)('%s uses the Incyclist backend by default', (service) => {
            expect(getServiceUrl(service, {}, {})).toContain('.incyclist.com')
        })

        test.each(SERVICES)('%s never uses the Incyclist backend with a custom domain', (service) => {
            setCustomDomain('example.org')

            for (const env of [{}, { ENVIRONMENT: 'dev' }]) {
                const url = getServiceUrl(service, undefined, env)
                expect(url).toContain('.example.org')
                expect(url).not.toContain('incyclist')
            }
        })

        test('an explicitly configured URL wins over the custom domain', () => {
            setCustomDomain('example.org')

            expect(getServiceUrl('auth', { oauthUrl: 'http://localhost:3001' }, {})).toBe('http://localhost:3001')
            expect(getServiceUrl('logs', { logRest: { url: 'http://localhost:5000/log' } }, {})).toBe('http://localhost:5000/log')
            expect(getServiceUrl('ffmpeg', { FFMPEG_SERVER_URL: 'http://localhost:4001' }, {})).toBe('http://localhost:4001')
            expect(getServiceUrl('updates', {}, { UPDATE_SERVER_URL: 'http://localhost:4002' })).toBe('http://localhost:4002')
        })

        test('development builds keep their local defaults without a custom domain', () => {
            const env = { ENVIRONMENT: 'dev' }

            expect(getServiceUrl('updates', {}, env)).toBe('http://localhost:4000')
            expect(getServiceUrl('logs', {}, env)).toBe('https://localhost:5000/api/v1/log')
        })
    })

    describe('profile directory', () => {

        test('a custom domain has its own app directory', () => {
            setCustomDomain('dev.local:8443')

            expect(getAppDirectory({ create: false })).toBe(path.join('test', 'out', 'Incyclist', 'profiles', 'dev.local_8443'))
        })
    })
})
