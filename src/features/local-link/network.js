const os = require('node:os')
const { isPrivateAddress } = require('./peer-filter')

// older Node versions report the family as a number
function familyName(family) {
    if (typeof family !== 'number')
        return family
    return family === 4 ? 'IPv4' : 'IPv6'
}

/** Local interface addresses as [{address, family, interface, internal, private}]. */
function listLocalAddresses() {
    try {
        const result = []
        const interfaces = os.networkInterfaces()

        for (const [name, entries] of Object.entries(interfaces)) {
            for (const e of entries ?? []) {
                try {
                    const family = familyName(e.family)
                    result.push({
                        address: e.address, family, interface: name, internal: e.internal,
                        private: isPrivateAddress(e.address)
                    })
                }
                catch { /* skip an unreadable entry */ }
            }
        }
        return result
    }
    catch {
        // os.networkInterfaces() can fail (e.g. uv_interface_addresses): report no addresses
        return []
    }
}

// Interfaces that exist only on this computer (containers, VMs, tunnels). A phone on the Wi-Fi can not
// reach an address on them, and a phone that picks one of them as the address of this computer fails to connect.
const VIRTUAL_PREFIX = /^(?:docker|br-|virbr|veth|vmnet|vboxnet|tun|tap|tailscale|wg|zt|lxc|lxd|cni|flannel|cali|kube|podman|utun|awdl|llw)/i
const VIRTUAL_NAME = /vethernet|vmware|virtualbox|hyper-v|wsl|loopback/i

const isVirtualInterface = (name) => {
    const text = String(name ?? '')
    return VIRTUAL_PREFIX.test(text) || VIRTUAL_NAME.test(text)
}

/** The addresses another computer on the LAN can use to reach this one. */
function selectLanAddresses(addresses) {
    try {
        return (addresses ?? []).filter(a => !a.internal && !isVirtualInterface(a.interface))
    }
    catch {
        return []
    }
}

module.exports = { listLocalAddresses, selectLanAddresses, isVirtualInterface }
