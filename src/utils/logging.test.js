const { resolveLogUrl, PROD_LOG_SERVER_URL: PROD, TEST_LOG_SERVER_URL: TEST } = require('./logging');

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
