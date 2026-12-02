const BluezManufacturerData = require('./bluez-manufacturer-data')

const MAC = 'AA:BB:CC:DD:EE:01'

// what the D-Bus client returns for GetManagedObjects: [[path, [[interface, [[property, [signature, [value]]]]]]]]
const device = (address, manufacturerData) => ['/org/bluez/hci0/dev_x', [
    ['org.bluez.Device1', [
        ['Address', ['s', [address]]],
        ['Name', ['s', ['Zwift Click']]],
        ...(manufacturerData ? [['ManufacturerData', ['a{qv}', [manufacturerData]]]] : []),
    ]],
]]

const zwift = (type) => [[0x094a, ['ay', [[type]]]]]

const makeBus = (reply, error) => {
    const connection = { on: jest.fn(), end: jest.fn() }
    return {
        connection,
        invoke: jest.fn((_msg, callback) => setImmediate(() => callback(error, reply))),
    }
}

describe('BluezManufacturerData', () => {

    const create = (bus, props = {}) => new BluezManufacturerData({ createBus: () => bus, log: jest.fn(), platform: 'linux', ...props })

    test('returns company id (little endian) followed by the data', async () => {
        const reader = create(makeBus([device(MAC, zwift(0x0b))]))

        const data = await reader.get(MAC)

        expect([...data]).toEqual([0x4a, 0x09, 0x0b])
    })

    test('asks BlueZ for all objects in one call', async () => {
        const bus = makeBus([device(MAC, zwift(0x0b))])
        await create(bus).get(MAC)

        expect(bus.invoke).toHaveBeenCalledTimes(1)
        expect(bus.invoke.mock.calls[0][0]).toMatchObject({ destination: 'org.bluez', path: '/', member: 'GetManagedObjects' })
    })

    test('finds the device by address, whatever the case', async () => {
        const reader = create(makeBus([device('AA:BB:CC:DD:EE:02', zwift(0x0a)), device(MAC.toLowerCase(), zwift(0x0b))]))

        expect([...await reader.get(MAC)]).toEqual([0x4a, 0x09, 0x0b])
    })

    test('devices with the same name are told apart by address', async () => {
        const objects = [device(MAC, zwift(0x0b)), device('AA:BB:CC:DD:EE:02', zwift(0x0a))]

        expect([...await create(makeBus(objects)).get('AA:BB:CC:DD:EE:02')]).toEqual([0x4a, 0x09, 0x0a])
    })

    test('a device without manufacturer data gives null', async () => {
        expect(await create(makeBus([device(MAC)])).get(MAC)).toBeNull()
    })

    test('an unknown device gives null', async () => {
        expect(await create(makeBus([device('AA:BB:CC:DD:EE:02', zwift(0x0a))])).get(MAC)).toBeNull()
    })

    test('objects without a device are ignored', async () => {
        const reader = create(makeBus([['/org/bluez/hci0', [['org.bluez.Adapter1', []]]], device(MAC, zwift(0x0b))]))

        expect([...await reader.get(MAC)]).toEqual([0x4a, 0x09, 0x0b])
    })

    test('malformed data gives null', async () => {
        expect(await create(makeBus([device(MAC, [['x', 'y']])])).get(MAC)).toBeNull()
    })

    test('a failing call gives null and is logged once', async () => {
        const log = jest.fn()
        const reader = create(makeBus(undefined, new Error('no such object')), { log })

        expect(await reader.get(MAC)).toBeNull()
        expect(await reader.get(MAC)).toBeNull()
        expect(log).toHaveBeenCalledTimes(1)
    })

    test('a bus which cannot be opened gives null', async () => {
        const reader = new BluezManufacturerData({ createBus: () => { throw new Error('ENOENT') }, log: jest.fn(), platform: 'linux' })

        expect(await reader.get(MAC)).toBeNull()
    })

    test('no answer gives null after the timeout', async () => {
        const bus = makeBus()
        bus.invoke = jest.fn()
        const reader = create(bus, { timeout: 20 })

        expect(await reader.get(MAC)).toBeNull()
    })

    test('the connection is closed in every case', async () => {
        const ok = makeBus([device(MAC, zwift(0x0b))])
        await create(ok).get(MAC)
        const failed = makeBus(undefined, new Error('x'))
        await create(failed).get(MAC)

        expect(ok.connection.end).toHaveBeenCalled()
        expect(failed.connection.end).toHaveBeenCalled()
    })

    test('does nothing on other platforms', async () => {
        const createBus = jest.fn()
        const reader = new BluezManufacturerData({ createBus, platform: 'win32' })

        expect(await reader.get(MAC)).toBeNull()
        expect(createBus).not.toHaveBeenCalled()
    })

    test('does nothing without an address', async () => {
        const createBus = jest.fn()
        const reader = new BluezManufacturerData({ createBus, platform: 'linux' })

        expect(await reader.get(null)).toBeNull()
        expect(createBus).not.toHaveBeenCalled()
    })
})
