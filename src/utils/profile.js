// A custom backend domain gets its own profile, so that settings, tokens, cached secrets,
// downloaded UI bundles and logs are never shared between two backends.

const fs = require('node:fs');
const { app } = require('electron');
const { resolveDomain, setCustomDomain } = require('./backend');
const { checkDir, getAppDirectory } = require('./index');
const AppSettings = require('../features/AppSettings');

function readJson(fileName) {
    try {
        return JSON.parse(fs.readFileSync(fileName, 'utf8'));
    }
    catch {
        return undefined;
    }
}

// Must run before anything reads or writes app data
function setupProfile(argv = process.argv) {
    const fileName = AppSettings.getRootSettingsFileName();
    const rootSettings = readJson(fileName) ?? readJson(`${fileName}.backup`);

    const domain = resolveDomain(argv, rootSettings);
    setCustomDomain(domain);
    if (!domain)
        return;

    const profileDir = getAppDirectory();
    checkDir(profileDir);
    app.setPath('userData', profileDir);
    console.log(`using backend domain ${domain}, profile ${profileDir}`);
}

module.exports = { setupProfile };
