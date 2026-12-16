const wol = require('wake_on_lan')
const { isIPv4 } = require('net')
const { getBroadcastAddressesFromIP, getNetworkInterfacesIPv4 } = require('./subnet-helpers')

const INTERVAL = 3000

// Explicit on/off actions are state-aware. A power key is a toggle, not a
// discrete "on" command. Never repeat it while waiting for TV confirmation.
class PowerController {
	constructor(instance) {
		this.self = instance
		this.pending = null
	}

	cancel() {
		if (this.pending) clearTimeout(this.pending.timer)
		this.pending = null
	}

	state() {
		if (!this.self.remoteReady) return undefined
		const state = this.self.getVariableValue('power_state')
		return typeof state === 'boolean' ? state : undefined
	}

	// Called only from a TV-reported powered event, not from a sent command.
	observe(powered) {
		const request = this.pending
		if (!request) return
		if (powered === (request.kind === 'on')) this.cancel()
	}

	sendKey() {
		if (!this.self.remoteReady || !this.self.tv) return false
		try {
			// Exactly the same command as the individually tested Send Button action.
			this.self.tv.sendKey(this.self.RemoteKeyCode.KEYCODE_POWER, this.self.RemoteDirection.SHORT)
			return true
		} catch (error) {
			this.self.log('warning', 'Unable to send remote power key: ' + (error?.message || error))
			return false
		}
	}

	handle(action) {
		const state = this.state()
		if (action === 'power_toggle' && this.self.remoteReady) {
			// An explicit toggle is intentionally not a discrete state request.
			this.cancel()
			this.sendKey()
			return
		}
		if (action === 'power_off') {
			if (this.pending?.kind === 'off') return
			this.cancel()
			if (state === false) return
			if (state !== true) {
				this.self.log('warning', 'Power state unknown; not sending an OFF toggle. Use the explicit toggle action if needed.')
				return
			}
			const request = { kind: 'off' }
			this.pending = request
			if (!this.sendKey()) { this.cancel(); return }
			if (this.pending === request) request.timer = setTimeout(() => {
				if (this.pending === request) {
					this.cancel()
					this.self.log('warning', 'TV did not confirm power off.')
				}
			}, INTERVAL * 2)
			return
		}
		if (action !== 'power_on' && action !== 'power_toggle') return
		if (this.pending?.kind === 'on') return
		this.cancel()
		if (state === true) return
		const method = this.self.config.powerOnMethod || 'automatic'
		const seconds = Number(this.self.config.retryDuration ?? 6)
		const duration = Number.isFinite(seconds) ? Math.max(0, Math.min(60, seconds)) * 1000 : 6000
		const request = { kind: 'on', method, deadline: Date.now() + Math.max(INTERVAL, duration), sentRemote: false, warnedWake: false, reconnectRequested: false }
		this.pending = request
		this.step(request, true)
	}

	step(request, initial = false) {
		if (this.pending !== request) return
		const state = this.state()
		if (state === true) { this.cancel(); return }
		if (!initial && Date.now() >= request.deadline) {
			this.cancel()
			this.self.log('warning', 'TV power on not confirmed. Check power state, network standby and wake method.')
			return
		}
		let directAttempt = false
		if (request.method !== 'wol' && state === false && !request.sentRemote) {
			// Mark before writing: even a late acknowledgement cannot cause a second toggle.
			request.sentRemote = true
			directAttempt = this.sendKey()
			this.self.log('debug', 'Power on: sending a single remote power key.')
		}
		if (this.pending !== request) return
		// Automatic: allow the remote command time to work before using magic packets.
		// If disconnected (or state is unknown), WOL is safe without a power toggle.
		if (request.method !== 'remote' && !directAttempt) {
			this.wake(request)
			if (!request.reconnectRequested && !this.self.remoteReady && !this.self.tv?.remoteManager &&
				this.self.hasCertificate?.() && !this.self.starting) {
				request.reconnectRequested = true
				void this.self.startRemote()
			}
		}
		if (this.pending !== request) return
		const remaining = Math.max(0, request.deadline - Date.now())
		request.timer = setTimeout(() => this.step(request), Math.min(INTERVAL, remaining))
	}

	wake(request) {
		const mac = String(this.self.config.macAddress || '').trim().replace(/[:.-]/g, '')
		const host = this.self.getHost()
		if (!/^[a-f\d]{12}$/i.test(mac)) {
			if (!request.warnedWake) this.self.log('warning', 'Wake-on-LAN unavailable: enter the TV network MAC address.')
			request.warnedWake = true
			return
		}
		const addresses = isIPv4(host) ? getBroadcastAddressesFromIP(host, getNetworkInterfacesIPv4()) : []
		if (!addresses.length) {
			if (!request.warnedWake) this.self.log('warning', 'Wake-on-LAN unavailable: no matching local IPv4 broadcast network.')
			request.warnedWake = true
			return
		}
		for (const address of addresses) {
			try {
				wol.wake(mac.match(/.{2}/g).join(':'), { address }, error => {
					if (error && this.pending === request) this.self.log('warning', 'Wake-on-LAN send failed: ' + (error.message || error))
				})
			} catch (error) {
				this.self.log('warning', 'Wake-on-LAN send failed: ' + (error.message || error))
			}
		}
	}
}

module.exports = PowerController
