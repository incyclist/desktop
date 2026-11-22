const { EventLogger } = require('gd-eventlog');

const LOG_BLACKLIST = ['user', 'auth', 'cacheDir', 'baseDir', 'pageDir', 'appDir'];
EventLogger.setKeyBlackList(LOG_BLACKLIST);

const PROD_LOG_SERVER_URL = 'https://analytics.incyclist.com/api/v1/log';
const TEST_LOG_SERVER_URL = 'https://analytics.test.incyclist.com/api/v1/log';

// A UI served from a custom pageUrl, or an app running with DEBUG set, may be running
// modified code. Its logs and crash reports must not end up in the production data.
function isDevelopmentSetup(settings, env=process.env) {
    return Boolean(settings?.pageUrl) || Boolean(env.DEBUG);
}

// Only the production URL is redirected: any other configured URL is a deliberate choice
function resolveLogUrl(url, settings, env=process.env) {
    if (url === PROD_LOG_SERVER_URL && isDevelopmentSetup(settings, env))
        return TEST_LOG_SERVER_URL;
    return url;
}

exports.PROD_LOG_SERVER_URL = PROD_LOG_SERVER_URL;
exports.TEST_LOG_SERVER_URL = TEST_LOG_SERVER_URL;
exports.resolveLogUrl = resolveLogUrl;

// Per-request and per-connection lines of the local-link transport stay in the local log file:
// they are high-volume and describe individual LAN peers.
const LOCAL_ONLY_CONTEXTS = new Set(['LocalLinkRequests']);

function restLogFilter(context, event) {

    if (LOCAL_ONLY_CONTEXTS.has(context))
        return false;

    let fl = fileLogFilter(context, event);
    return fl;
}
exports.restLogFilter = restLogFilter;
function fileLogFilter(context, event) {

    if (event === undefined || context === undefined)
        return false;

    if (context === 'Requests' || context === 'RestLogAdapter')
        return false;

    return true;
}
exports.fileLogFilter = fileLogFilter;
