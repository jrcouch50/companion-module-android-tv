jest.mock('wake_on_lan', () => ({ wake: jest.fn((mac, options, cb) => cb(null)) }))
jest.mock('../subnet-helpers', () => ({
	getBroadcastAddressesFromIP: jest.fn(() => ['192.0.2.255']),
	getNetworkInterfacesIPv4: jest.fn(() => ({}))
}))
const wol = require('wake_on_lan')
const subnet = require('../subnet-helpers')
const PowerController = require('../power-controller')
const actions = require('../actions')

function make(overrides = {}) {
	let state = false
	const m = {
		config: { host: '192.0.2.10', macAddress: '12:34:56:78:9a:bc', retryDuration: 15 },
		tv: { sendKey: jest.fn(), remoteManager: {} },
		remoteReady: true,
		RemoteKeyCode: { KEYCODE_POWER: 26 },
		RemoteDirection: { SHORT: 3 },
		getVariableValue: jest.fn(() => state),
		getHost: () => '192.0.2.10',
		log: jest.fn(),
		setActionDefinitions: jest.fn(),
		...overrides
	}
	const p = new PowerController(m)
	const report = next => { state = next; p.observe(next) }
	return { m, p, report }
}

beforeEach(() => {
	jest.useFakeTimers()
	jest.clearAllMocks()
	subnet.getBroadcastAddressesFromIP.mockReset().mockReturnValue(['192.0.2.255'])
})
afterEach(() => { jest.clearAllTimers(); jest.useRealTimers() })

test('automatic sends exactly the verified direct KEYCODE_POWER command with no MAC', () => {
	const { m, p, report } = make()
	m.config.macAddress = ''
	p.handle('power_on')
	expect(m.tv.sendKey).toHaveBeenCalledWith(26, 3)
	report(true)
	jest.advanceTimersByTime(60000)
	expect(m.tv.sendKey).toHaveBeenCalledTimes(1)
	expect(wol.wake).not.toHaveBeenCalled()
})

test('automatic falls back to WOL, never repeats the power toggle even if still off', () => {
	const { m, p } = make()
	p.handle('power_on')
	p.handle('power_on')
	expect(wol.wake).not.toHaveBeenCalled()
	jest.advanceTimersByTime(3000)
	expect(wol.wake).toHaveBeenCalledWith('12:34:56:78:9a:bc', { address: '192.0.2.255' }, expect.any(Function))
	jest.advanceTimersByTime(60000)
	expect(m.tv.sendKey).toHaveBeenCalledTimes(1)
	expect(wol.wake).toHaveBeenCalledTimes(4)
	expect(p.pending).toBeNull()
})

test('disconnected automatic wakes by MAC and ignores stale on feedback', () => {
	const { m, p, report } = make({ remoteReady: false })
	report(true)
	p.handle('power_on')
	expect(wol.wake).toHaveBeenCalledTimes(1)
	expect(m.tv.sendKey).not.toHaveBeenCalled()
	m.remoteReady = true
	report(false)
	jest.advanceTimersByTime(3000)
	expect(m.tv.sendKey).toHaveBeenCalledTimes(1)
	report(true)
	jest.advanceTimersByTime(60000)
	expect(wol.wake).toHaveBeenCalledTimes(1)
})

test('already on is idempotent', () => {
	const { m, p, report } = make()
	report(true)
	p.handle('power_on')
	expect(m.tv.sendKey).not.toHaveBeenCalled()
	expect(wol.wake).not.toHaveBeenCalled()
})

test('unknown state never toggles power on or off', () => {
	const { m, p, report } = make()
	report('unknown')
	p.handle('power_on')
	expect(wol.wake).toHaveBeenCalledTimes(1)
	p.handle('power_off')
	expect(m.tv.sendKey).not.toHaveBeenCalled()
	jest.advanceTimersByTime(60000)
	expect(wol.wake).toHaveBeenCalledTimes(1)
})

test('remote-only mode never sends magic packets', () => {
	const { m, p } = make()
	m.config.powerOnMethod = 'remote'
	p.handle('power_on')
	jest.advanceTimersByTime(60000)
	expect(m.tv.sendKey).toHaveBeenCalledTimes(1)
	expect(wol.wake).not.toHaveBeenCalled()
})

test('WOL-only mode never toggles even when connected', () => {
	const { m, p, report } = make()
	m.config.powerOnMethod = 'wol'
	p.handle('power_on')
	expect(wol.wake).toHaveBeenCalledTimes(1)
	report(true)
	jest.advanceTimersByTime(60000)
	expect(m.tv.sendKey).not.toHaveBeenCalled()
	expect(wol.wake).toHaveBeenCalledTimes(1)
})

test('OFF only toggles confirmed on, suppresses duplicates and is idempotent once off', () => {
	const { m, p, report } = make()
	p.handle('power_off')
	expect(m.tv.sendKey).not.toHaveBeenCalled()
	report(true)
	p.handle('power_off')
	p.handle('power_off')
	report(false)
	p.handle('power_off')
	expect(m.tv.sendKey).toHaveBeenCalledTimes(1)
})

test('explicit power toggle stays available when connected', () => {
	const { m, p, report } = make()
	report('unknown')
	p.handle('power_toggle')
	expect(m.tv.sendKey).toHaveBeenCalledWith(26, 3)
})

test('cancellation prevents future packets when TV config/lifecycle changes', () => {
	const { m, p } = make({ remoteReady: false })
	p.handle('power_on')
	p.cancel()
	jest.advanceTimersByTime(60000)
	expect(wol.wake).toHaveBeenCalledTimes(1)
	expect(m.tv.sendKey).not.toHaveBeenCalled()
})

test('automatic remote works without a matching broadcast network', () => {
	const { m, p } = make()
	subnet.getBroadcastAddressesFromIP.mockReturnValueOnce([])
	p.handle('power_on')
	jest.advanceTimersByTime(3000)
	expect(m.tv.sendKey).toHaveBeenCalledTimes(1)
	expect(wol.wake).not.toHaveBeenCalled()
})

test('zero retry duration still sends the first WOL packet and waits for confirmation', () => {
	const { m, p, report } = make({ remoteReady: false })
	m.config.retryDuration = 0
	p.handle('power_on')
	expect(wol.wake).toHaveBeenCalledTimes(1)
	expect(p.pending).not.toBeNull()
	m.remoteReady = true
	report(true)
	jest.advanceTimersByTime(60000)
	expect(p.pending).toBeNull()
	expect(wol.wake).toHaveBeenCalledTimes(1)
})

test('existing Companion action ID and option IDs remain compatible', () => {
	const { m } = make()
	actions(m)
	const defs = m.setActionDefinitions.mock.calls[0][0]
	expect(defs.power.options[0].choices.map(x => x.id)).toEqual(['power_on', 'power_off', 'power_toggle'])
	defs.power.callback({ options: { power: 'power_on' } })
	expect(m.tv.sendKey).toHaveBeenCalledWith(26, 3)
	m.powerController.cancel()
})
