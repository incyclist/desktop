// The content security policy of loading.html blocks inline handlers, so they are attached here
document.getElementById('skipBtn').addEventListener('click', () => window.api.skipInstallUpdate())
