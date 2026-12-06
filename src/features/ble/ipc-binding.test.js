const IpcBinding = require('./ipc-binding')

describe('NobleIpcBinding — disconnectDevice', () => {

    let binding, api, peripheral

    beforeEach(() => {
        binding = new IpcBinding()
        api = { disconnectDevice: jest.fn().mockResolvedValue(null) }
        binding.setApi(api)
        peripheral = { id: 'p1' }
        binding.connectedDevices = [{ id: 'p1', peripheral }]
        jest.spyOn(console, 'log').mockImplementation(() => {})
    })

    afterEach(() => jest.restoreAllMocks())

    test('asks the BLE stack to disconnect', async () => {
        const callback = jest.fn()
        await binding.disconnectDevice(peripheral, callback)

        expect(api.disconnectDevice).toHaveBeenCalledWith('p1')
        expect(callback).toHaveBeenCalledWith(null)
    })

    test('forgets the device before the disconnect is reported back, so that it is not seen as a lost connection', async () => {
        let knownWhileDisconnecting
        api.disconnectDevice.mockImplementation(async () => { knownWhileDisconnecting = binding.connectedDevices.length })

        await binding.disconnectDevice(peripheral)

        expect(knownWhileDisconnecting).toBe(0)
        expect(binding.connectedDevices).toEqual([])
    })

    test('passes on a failure and does not throw', async () => {
        const err = new Error('boom')
        api.disconnectDevice.mockResolvedValue(err)
        const callback = jest.fn()

        await binding.disconnectDevice(peripheral, callback)

        expect(callback).toHaveBeenCalledWith(err)
    })

    test('does not throw if the request itself fails', async () => {
        api.disconnectDevice.mockRejectedValue(new Error('ipc'))
        const callback = jest.fn()

        await expect(binding.disconnectDevice(peripheral, callback)).resolves.not.toThrow()
        expect(callback).toHaveBeenCalledWith(expect.any(Error))
    })
})
