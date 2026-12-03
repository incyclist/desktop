// Which backend the app talks to, and the URL of each backend service.
//
// With a custom domain no URL may fall back to incyclist.com: a service the developer does
// not run has to fail, and the caller has to cope with that.
//
// This module must not require anything from the app, as it is used before the profile is set up.

const DEFAULT_DOMAIN = 'incyclist.com';
const DOMAIN_SWITCH = '--backend-domain=';
const DEV_UPDATE_SERVER_URL = 'http://localhost:4000';
const DEV_LOG_SERVER_URL = 'https://localhost:5000/api/v1/log';

// host name with an optional port, nothing that could act as a path
const DOMAIN_PATTERN = /^[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/;

const isDev = (env) => env.ENVIRONMENT === 'dev';
const devOr = (env, devUrl, url) => isDev(env) ? devUrl : url;
const updateServer = {
    path: (domain) => `https://updates.${domain}`,
    fallback: (env) => devOr(env, DEV_UPDATE_SERVER_URL, `https://updates.${DEFAULT_DOMAIN}`)
};

// override: an explicitly configured URL, which always wins
// path:     the URL derived from a custom domain
// fallback: the URL used without a custom domain
const SERVICES = {
    updates: {
        ...updateServer,
        override: (settings, env) => settings.updateServerUrl || settings.UPDATE_SERVER_URL || env.UPDATE_SERVER_URL
    },
    ffmpeg: {
        ...updateServer,
        override: (settings) => settings.FFMPEG_SERVER_URL
    },
    bleServer: {
        ...updateServer,
        override: (settings) => settings.BLE_SERVER_URL
    },
    secrets: {
        override: (settings, env) => settings.SECRET_SERVER_URL || env.SECRETS_BASE_URL,
        path: (domain) => `https://dlws.${domain}`,
        fallback: () => `https://dlws.${DEFAULT_DOMAIN}`
    },
    auth: {
        override: (settings) => settings.oauthUrl,
        path: (domain) => `https://auth.${domain}`,
        fallback: () => `https://auth.${DEFAULT_DOMAIN}`
    },
    logs: {
        override: (settings) => settings.logRest?.url,
        path: (domain) => `https://analytics.${domain}/api/v1/log`,
        fallback: (env) => devOr(env, DEV_LOG_SERVER_URL, `https://analytics.${DEFAULT_DOMAIN}/api/v1/log`)
    }
};

let customDomain;

// Returns the custom domain, or undefined if the app uses the Incyclist backend.
// An invalid value throws: silently using the Incyclist backend instead would be wrong.
function resolveDomain(argv = [], rootSettings = {}) {
    const arg = argv.find((a) => a.startsWith(DOMAIN_SWITCH));
    const value = arg === undefined ? rootSettings?.DOMAIN : arg.slice(DOMAIN_SWITCH.length);

    if (arg === undefined && (value === undefined || value === null || value === ''))
        return undefined;

    const domain = String(value).trim().toLowerCase();
    if (!DOMAIN_PATTERN.test(domain))
        throw new Error(`invalid backend domain "${value}" - expected a host name such as example.org`);

    return domain === DEFAULT_DOMAIN ? undefined : domain;
}

function setCustomDomain(domain) {
    customDomain = domain;
}

function getCustomDomain() {
    return customDomain;
}

function getServiceUrl(service, settings, env = process.env) {
    const { override, path, fallback } = SERVICES[service];
    const configured = override(settings ?? {}, env);
    if (configured)
        return configured;

    return customDomain ? path(customDomain) : fallback(env);
}

module.exports = { DEFAULT_DOMAIN, resolveDomain, setCustomDomain, getCustomDomain, getServiceUrl };
