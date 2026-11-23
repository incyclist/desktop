const { resolveLogUrl, PROD_LOG_SERVER_URL: PROD, TEST_LOG_SERVER_URL: TEST, restLogFilter, fileLogFilter } = require('./logging');

describe('resolveLogUrl', () => {

    test('regular installation uses production', () => {
        expect(resolveLogUrl(PROD, {}, {})).toBe(PROD);
        expect(resolveLogUrl(PROD, undefined, {})).toBe(PROD);
        expect(resolveLogUrl(PROD, { pageDir: '/some/dir' }, { DEBUG: '' })).toBe(PROD);
    });

    test('custom pageUrl is redirected to test', () => {
        expect(resolveLogUrl(PROD, { pageUrl: 'http://localhost:3000' }, {})).toBe(TEST);
    });

    test('DEBUG environment variable is redirected to test', () => {
        expect(resolveLogUrl(PROD, {}, { DEBUG: '1' })).toBe(TEST);
    });

    test('a configured non-production URL is kept', () => {
        const url = 'https://localhost:5000/api/v1/log';
        expect(resolveLogUrl(url, { pageUrl: 'http://localhost:3000' }, { DEBUG: '1' })).toBe(url);
    });

});

describe('log filters', () => {
    test('per-request local-link lines go to the file only', () => {
        const event = { message: 'local-link media request' }
        expect(fileLogFilter('LocalLinkRequests', event)).toBe(true)
        expect(restLogFilter('LocalLinkRequests', event)).toBe(false)
    })

    test('local-link lifecycle lines are forwarded', () => {
        expect(restLogFilter('LocalLink', { message: 'x' })).toBe(true)
    })

    test('undefined context or event is dropped', () => {
        expect(restLogFilter(undefined, {})).toBe(false)
        expect(fileLogFilter('LocalLink', undefined)).toBe(false)
    })
})

describe('log filters never throw', () => {
    afterEach(() => { jest.restoreAllMocks() })

    test('restLogFilter drops the event and reports to the console if the lookup throws', () => {
        const err = jest.spyOn(console, 'error').mockImplementation(() => {})
        jest.spyOn(Array.prototype, 'includes').mockImplementation(() => { throw new Error('boom') })
        expect(restLogFilter('LocalLink', { message: 'x' })).toBe(false)
        expect(err).toHaveBeenCalledWith(expect.stringContaining('boom'))
    })
})
