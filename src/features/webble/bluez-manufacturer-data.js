/**
 * Reads the manufacturer data of a BLE device from BlueZ.
 *
 * Chromium's Web Bluetooth does not hand out the advertisement of a device on Linux (no watchAdvertisements()),
 * but BlueZ, which Chromium talks to, keeps it as property `ManufacturerData` of `org.bluez.Device1`. That property
 * is readable on the system bus by every user, without any setup. A pure JavaScript D-Bus client is used, so nothing
 * has to be built natively and nothing has to be installed on the user's system.
 *
 * Every failure results in `null`: the devices library then works without manufacturer data, as before.
 */
const DEFAULT_TIMEOUT = 2000

const BLUEZ = 'org.bluez'
const DEVICE_INTERFACE = 'org.bluez.Device1'

class BluezManufacturerData {

    /**
     * @param {object} [props]
     * @param {Function} [props.createBus]  returns a D-Bus connection (tests inject a fake)
     * @param {Function} [props.log]        receives structured log entries
     * @param {number} [props.timeout]      ms to wait for BlueZ
     * @param {string} [props.platform]
     */
    constructor(props = {}) {
        this.createBus = props.createBus ?? (() => require('@homebridge/dbus-native').systemBus())
        this.log = props.log ?? (() => {})
        this.timeout = props.timeout ?? DEFAULT_TIMEOUT
        this.platform = props.platform ?? process.platform
        this.failureLogged = false
    }

    /**
     * @param {string} mac  address of the device, as Chromium reports it
     * @returns {Promise<Buffer|null>} company id (2 bytes, little endian) followed by the data, null if not available
     */
    async get(mac) {
        if (this.platform !== 'linux' || typeof mac !== 'string' || mac === '')
            return null

        let bus
        try {
            bus = this.createBus()
            bus.connection?.on?.('error', () => {})

            const objects = await this._getManagedObjects(bus)
            const device = this._findDevice(objects, mac)
            const data = this._parseManufacturerData(device?.ManufacturerData)

            this.failureLogged = false
            return data
        }
        catch (err) {
            // once per series of failures: a system without BlueZ on the bus would otherwise fill the log
            if (!this.failureLogged) {
                this.failureLogged = true
                this.log({ message: 'reading manufacturer data failed', error: err?.message })
            }
            return null
        }
        finally {
            try { bus?.connection?.end() } catch { /* already closed */ }
        }
    }

    _getManagedObjects(bus) {
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('timeout')), this.timeout)
            timer.unref?.()

            bus.invoke({
                destination: BLUEZ,
                path: '/',
                interface: 'org.freedesktop.DBus.ObjectManager',
                member: 'GetManagedObjects',
            }, (err, result) => {
                clearTimeout(timer)
                if (err)
                    reject(err instanceof Error ? err : new Error(String(err)))
                else
                    resolve(result)
            })
        })
    }

    /**
     * The reply is nested arrays: [[path, [[interface, [[property, [signature, [value]]]]]]]]
     * @returns {object|undefined} the properties of the device, by name
     */
    _findDevice(objects, mac) {
        const wanted = mac.toUpperCase()

        for (const [, interfaces] of objects ?? []) {
            const entry = interfaces?.find(([name]) => name === DEVICE_INTERFACE)
            if (!entry)
                continue

            const properties = Object.fromEntries(entry[1].map(([name, variant]) => [name, variant?.[1]?.[0]]))
            if (String(properties.Address).toUpperCase() === wanted)
                return properties
        }
    }

    /**
     * The property is a dictionary company id -> bytes. A device which announces several companies is rare; the first
     * entry is used.
     */
    _parseManufacturerData(property) {
        const entry = Array.isArray(property) ? property[0] : undefined
        if (!entry)
            return null

        const [companyId, variant] = entry
        const bytes = variant?.[1]?.[0]
        if (!Number.isInteger(companyId) || !(Array.isArray(bytes) || Buffer.isBuffer(bytes)))
            return null

        const header = Buffer.alloc(2)
        header.writeUInt16LE(companyId)
        return Buffer.concat([header, Buffer.from(bytes)])
    }
}

module.exports = BluezManufacturerData
