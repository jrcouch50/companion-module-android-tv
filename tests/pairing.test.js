jest.mock('@companion-module/base', () => ({
	InstanceBase: class {},
	Regex: {},
	runEntrypoint: jest.fn(),
	InstanceStatus: { Ok: 'ok', Connecting: 'connecting', Disconnected: 'disconnected', UnknownWarning: 'warning' }
}))
jest.mock('../upgrades', () => [])
jest.mock('../actions', () => jest.fn())
jest.mock('../feedbacks', () => jest.fn())
jest.mock('../presets', () => jest.fn())
jest.mock('../variables', () => jest.fn())
jest.mock('macfromip', () => ({ getMac: jest.fn() }))
const macfromip = require('macfromip')
const ModuleInstance = require('../main')
const { EventEmitter } = require('events')
const make = () => {
	const instance = new ModuleInstance()
	instance.config = { host: '192.0.2.10', certBool: false }
	instance.generation = 0
	instance.log = jest.fn()
	instance.updateStatus = jest.fn()
	instance.saveConfig = jest.fn()
	instance.init_tv_connection = jest.fn()
	instance.tv = Object.assign(new EventEmitter(), {
		getCertificate: () => ({ key: 'mock-key', cert: 'mock-cert' }),
		sendCode: jest.fn(() => true),
		pairingManager: { client: {} }
	})
	return instance
}
test('verified credentials are saved before a failing MAC lookup', async () => {
	const m = make()
	macfromip.getMac.mockImplementationOnce((host, cb) => cb(new Error('unavailable')))
	m.persistCredentials(m.tv, m.getHost())
	expect(m.saveConfig).toHaveBeenCalledWith(expect.objectContaining({ certBool: true, certificate: { key: 'mock-key', cert: 'mock-cert' } }))
	await m.lookupMac(m.tv, m.getHost())
	expect(m.hasCertificate()).toBe(true)
	expect(m.saveConfig).toHaveBeenCalledTimes(1)
})
test('saving credentials again is idempotent', () => {
	const m = make()
	m.persistCredentials(m.tv, m.getHost())
	m.persistCredentials(m.tv, m.getHost())
	expect(m.saveConfig).toHaveBeenCalledTimes(1)
})
test('a stale TV cannot overwrite the current credentials', () => {
	const m = make()
	m.persistCredentials({ getCertificate: () => ({ key: 'old', cert: 'old' }) }, m.getHost())
	expect(m.saveConfig).not.toHaveBeenCalled()
})
test('MAC-only edits preserve established connections', async () => {
	const m = make()
	m.persistCredentials(m.tv, m.getHost())
	await m.configUpdated({ ...m.config, macAddress: '12:34:56:78:9a:bc' })
	expect(m.init_tv_connection).not.toHaveBeenCalled()
	expect(m.hasCertificate()).toBe(true)
})
test('explicit unpair clears credentials and reinitializes', async () => {
	const m = make()
	m.persistCredentials(m.tv, m.getHost())
	await m.configUpdated({ ...m.config, certBool: false })
	expect(m.hasCertificate()).toBe(false)
	expect(m.config.certificate).toEqual({})
	expect(m.init_tv_connection).toHaveBeenCalledTimes(1)
})
test('new host cannot inherit old credentials', async () => {
	const m = make()
	m.persistCredentials(m.tv, m.getHost())
	await m.configUpdated({ ...m.config, host: '192.0.2.20' })
	expect(m.hasCertificate()).toBe(false)
	expect(m.init_tv_connection).toHaveBeenCalledTimes(1)
})
test('PIN requires active pairing and six hexadecimal characters', () => {
	const m = make()
	expect(m.submitPin('ABC123')).toBe(false)
	m.waitingForPin = true
	expect(m.submitPin('1234')).toBe(false)
	expect(m.submitPin(' abc123 ')).toBe(true)
	expect(m.tv.sendCode).toHaveBeenCalledWith('ABC123')
	expect(m.hasCertificate()).toBe(false)
})
test('rejected PIN does not persist certificate', () => {
	const m = make()
	m.waitingForPin = true
	m.tv.sendCode.mockReturnValue(false)
	expect(m.submitPin('ABC123')).toBe(false)
	expect(m.saveConfig).not.toHaveBeenCalled()
})

test('changing the power-on method preserves paired credentials and connection', async () => {
	const m = make()
	m.persistCredentials(m.tv, m.getHost())
	m.powerController = { cancel: jest.fn() }
	await m.configUpdated({ ...m.config, powerOnMethod: 'remote' })
	expect(m.powerController.cancel).toHaveBeenCalledTimes(1)
	expect(m.init_tv_connection).not.toHaveBeenCalled()
	expect(m.hasCertificate()).toBe(true)
})
test('reset power state removes stale ON/OFF feedback', () => {
	const m = make()
	m.setVariableValues = jest.fn()
	m.checkFeedbacks = jest.fn()
	m.resetPowerState()
	expect(m.setVariableValues).toHaveBeenCalledWith({ power_state: 'unknown' })
	expect(m.checkFeedbacks).toHaveBeenCalledWith('PowerState')
})
