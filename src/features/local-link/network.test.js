const { selectLanAddresses, isVirtualInterface } = require('./network')

const addr = (iface, address, extra = {}) => ({ interface: iface, address, family: 'IPv4', internal: false, private: true, ...extra })

describe('isVirtualInterface', () => {
    test.each(['docker0', 'br-0ef647108295', 'virbr0', 'virbr1', 'veth1a2b', 'tun0', 'tailscale0', 'wg0', 'utun3',
        'vEthernet (WSL)', 'VMware Network Adapter VMnet8', 'VirtualBox Host-Only Network'])('%s is virtual', (name) => {
        expect(isVirtualInterface(name)).toBe(true)
    })

    test.each(['eth0', 'enx00e04c68350f', 'enp3s0', 'wlan0', 'wlp2s0', 'en0', 'br0', 'Ethernet', 'Wi-Fi'])('%s is a LAN interface', (name) => {
        expect(isVirtualInterface(name)).toBe(false)
    })

    test('an unknown name is not virtual', () => {
        expect(isVirtualInterface(undefined)).toBe(false)
    })
})

describe('selectLanAddresses', () => {
    test('keeps the addresses of the real interfaces only', () => {
        const all = [
            addr('lo', '127.0.0.1', { internal: true }),
            addr('docker0', '172.17.0.1'),
            addr('br-0ef647108295', '172.19.0.1'),
            addr('virbr0', '192.168.122.1'),
            addr('enx00e04c68350f', '192.168.2.211'),
            addr('enx0c3796d7b736', '192.168.2.180'),
        ]
        expect(selectLanAddresses(all).map(a => a.address)).toEqual(['192.168.2.211', '192.168.2.180'])
    })

    test('never throws', () => {
        expect(selectLanAddresses(undefined)).toEqual([])
        expect(selectLanAddresses(null)).toEqual([])
    })
})
