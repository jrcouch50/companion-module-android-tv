const { InstanceBase, Regex, runEntrypoint, InstanceStatus } = require('@companion-module/base')
const UpgradeScripts = require('./upgrades')
const UpdateActions = require('./actions')
const UpdateFeedbacks = require('./feedbacks')
const UpdatePresets = require('./presets')
const UpdateVariableDefinitions = require('./variables')

const macfromip = require('macfromip')

class ModuleInstance extends InstanceBase {
	constructor(internal) {
		super(internal)
	}

	async init(config) {
		this.config = { ...config }
		this.generation = 0
		this.updateActions()
		this.updateFeedbacks()
		this.updatePresets()
		this.updateVariableDefinitions()
		await this.init_tv_connection()
	}

	getHost(config = this.config) {
		return (config.bonjour_host || config.host || '').split(':')[0]
	}

	hasCertificate(config = this.config) {
		return Boolean(config.certificate?.key && config.certificate?.cert && config.certBool)
	}

	disposeTvConnection() {
		++this.generation
		this.powerController?.cancel()
		const tv = this.tv
		this.tv = undefined
		this.starting = undefined
		this.waitingForPin = false
		this.remoteReady = false
		this.resetPowerState()
		if (!tv) return
		tv.removeAllListeners()
		// The dependency reconnects after socket close. Disable future starts
		// before destroying sockets so a discarded instance cannot reconnect.
		for (const manager of [tv.pairingManager, tv.remoteManager]) {
			if (!manager) continue
			manager.start = async () => false
			manager.removeAllListeners()
			manager.on('error', () => {})
			manager.client?.destroy()
		}
	}

	async init_tv_connection() {
		this.disposeTvConnection()
		const generation = this.generation
		const host = this.getHost()
		this.updateStatus(InstanceStatus.Disconnected)
		if (!host) return
		try {
			const AndroidTV = await import('androidtv-remote')
			if (generation !== this.generation) return
			this.RemoteKeyCode = AndroidTV.RemoteKeyCode
			this.RemoteDirection = AndroidTV.RemoteDirection
			const tv = new AndroidTV.AndroidRemote(host, {
				pairing_port: 6467, remote_port: 6466,
				name: 'companion-androidtv-remote',
				cert: this.hasCertificate() ? this.config.certificate : {},
			})
			this.tv = tv
			const current = () => this.tv === tv && this.generation === generation
			const ready = () => {
				if (!current()) return
				this.remoteReady = true
				this.observeRemoteSocket(tv)
				this.waitingForPin = false
				this.updateStatus(InstanceStatus.Ok)
				this.persistCredentials(tv, host)
				this.lookupMac(tv, host)
			}
			tv.on('secret', () => {
				if (!current()) return
				this.waitingForPin = true
				this.updateStatus(InstanceStatus.UnknownWarning, 'Enter TV pairing PIN')
				this.log('info', 'TV is requesting a pairing PIN (port 6467)')
			})
			tv.on('ready', ready)
			tv.on('powered', powered => {
				if (!current()) return
				ready()
				console.debug('Powered : ' + powered)
				if (typeof powered === 'boolean') {
					this.setVariableValues({ power_state: powered })
					this.checkFeedbacks('PowerState')
					this.powerController?.observe(powered)
				}
			})
			tv.on('volume', (volume) => {
				if (!current()) return
				this.setVariableValues({
					volume_level: volume.level,
					volume_max: volume.maximum,
					volume_muted: volume.muted
				})
				this.checkFeedbacks()
				// console.debug('Volume : ' + volume.level + '/' + volume.maximum + ' | Muted : ' + volume.muted)
			})
			tv.on('current_app', (current_app) => {
				if (!current()) return
				this.setVariableValues({
					current_app_state: current_app
				})
				// console.debug('Current App : ' + current_app)
				this.checkFeedbacks('CurrentApp')
			})
			tv.on('error', error => {
				if (!current()) return
				this.updateStatus(InstanceStatus.UnknownError, 'Check Log')
				this.log('warning', 'Android TV protocol error: ' + (error?.code || error?.message || String(error)))
			})
			tv.on('unpaired', () => {
				if (!current()) return
				this.remoteReady = false
				this.resetPowerState()
				// ECONNRESET is also emitted for ordinary transport loss.
				// Do not erase the credentials automatically.
				this.updateStatus(InstanceStatus.UnknownWarning, 'Connection lost; retry or re-pair')
				this.log('warning', 'Remote session lost; stored credentials retained. If rejected, clear Paired and pair again.')
			})
			if (this.hasCertificate()) {
				void this.startRemote()
			} else {
				this.updateStatus(InstanceStatus.UnknownWarning, 'Unpaired; press Pair Device')
			}
		} catch (error) {
			if (generation !== this.generation) return
			this.updateStatus(InstanceStatus.ConnectionFailure, 'Unable to initialize TV')
			this.log('error', String(error?.message || error))
		}
	}

	persistCredentials(tv, host) {
		if (this.tv !== tv) return
		const certificate = tv.getCertificate()
		if (!certificate?.key || !certificate?.cert) return
		if (this.hasCertificate() && this.config.certificate.key === certificate.key &&
			this.config.certificate.cert === certificate.cert && this.config.host === host) return
		this.config = { ...this.config, host, certificate, certBool: true }
		this.saveConfig({ ...this.config })
		this.log('info', 'Remote protocol verified (6466); pairing credentials saved for ' + host)
	}

	async lookupMac(tv, host) {
		if (this.config.macAddress || this.macLookup === tv) return
		this.macLookup = tv
		try {
			const mac = await new Promise((resolve, reject) => {
				macfromip.getMac(host, (err, data) => err ? reject(err) : resolve(data))
			})
			if (this.tv !== tv || this.config.macAddress || !mac) return
			this.config = { ...this.config, macAddress: mac.trim().toLowerCase() }
			this.saveConfig({ ...this.config })
		} catch (error) {
			if (this.tv === tv) this.log('warning', 'MAC lookup failed; enter it manually for Wake-on-LAN.')
		} finally {
			if (this.macLookup === tv) this.macLookup = undefined
		}
	}

	resetPowerState() {
		this.setVariableValues({ power_state: 'unknown' })
		this.checkFeedbacks('PowerState')
	}

	observeRemoteSocket(tv) {
		const manager = tv.remoteManager
		const socket = manager?.client
		if (!socket || socket === this.observedSocket) return
		this.observedSocket = socket
		socket.once('error', error => {
			if (this.tv !== tv || manager.client !== socket) return
			this.remoteReady = false
			this.resetPowerState()
			this.log('warning', 'Remote transport (6466): ' + (error.code || error.message))
		})
		socket.once('close', () => {
			if (this.tv !== tv || manager.client !== socket) return
			this.remoteReady = false
			this.resetPowerState()
			this.updateStatus(InstanceStatus.Disconnected, 'Remote disconnected; retry or wake TV')
		})
	}

	async startRemote() {
		const tv = this.tv
		if (!tv || this.starting || this.remoteReady) return
		this.updateStatus(InstanceStatus.Connecting, 'Connecting to TV')
		const marker = {}
		this.starting = marker
		let manager
		try {
			// start() creates the pairing manager synchronously before waiting for PIN.
			const operation = tv.start()
			// Observe the original operation even if our timeout fires first.
			let timer
			const deadline = new Promise((_, reject) => {
				timer = setTimeout(() => reject(new Error('Pairing/connection timed out')), this.hasCertificate() ? 20000 : 120000)
			})
			operation.finally(() => {
				clearTimeout(timer)
				if (this.tv !== tv && tv.remoteManager) {
					tv.remoteManager.start = async () => false
					tv.remoteManager.removeAllListeners()
					tv.remoteManager.on('error', () => {})
					tv.remoteManager.client?.destroy()
				}
			}).catch(() => {})
			manager = tv.pairingManager
			if (manager?.client) {
				manager.client.once('error', error => {
					if (this.tv !== tv) return
					this.log('warning', 'Pairing transport (6467): ' + (error.code || error.message))
				})
			}
			const result = await Promise.race([operation, deadline])
			if (this.tv !== tv) {
				// A late-created manager must also be stopped.
				if (tv.remoteManager) {
					tv.remoteManager.start = async () => false
					tv.remoteManager.removeAllListeners()
					tv.remoteManager.on('error', () => {})
					tv.remoteManager.client?.destroy()
				}
				return
			}
			this.waitingForPin = false
			this.observeRemoteSocket(tv)
			if (tv.remoteManager && !tv.remoteManager.listenerCount('error')) {
				tv.remoteManager.on('error', error => {
					if (this.tv === tv) this.log('warning', 'Remote protocol error: ' + (error?.code || error?.message || 'TV error'))
				})
			}
			if (!result && !this.remoteReady) {
				this.updateStatus(InstanceStatus.ConnectionFailure, 'Pairing/remote connection failed; see logs')
				this.log('warning', 'TV connection did not complete; check ports 6467/6466 and TV pairing status.')
			}
		} catch (error) {
			if (this.tv === tv && !this.remoteReady) {
				this.updateStatus(InstanceStatus.ConnectionFailure, 'TV connection failed')
				this.log('error', String(error?.code || error?.message || error))
				if (error?.message === 'Pairing/connection timed out' && !this.hasCertificate()) {
					this.disposeTvConnection()
					// An operation still in flight may create a remote manager later.
					// Its completion handler stops it rather than touching the new instance.
				}
			}
		} finally {
			if (this.starting === marker) {
				this.starting = undefined
				this.waitingForPin = false
			}
		}
	}

	async pairDevice() {
		if (!this.getHost()) {
			this.log('warning', 'Set a TV IP address before pairing.')
			return
		}
		if (this.remoteReady) {
			this.log('info', 'TV already connected; clear Paired in settings to re-pair.')
			return
		}
		if (this.starting) {
			this.log('info', 'Connection already in progress; enter the displayed PIN if prompted.')
			return
		}
		// A failed attempt may leave an unaccepted certificate inside the library.
		// Always create a clean instance before a new unpaired attempt.
		await this.init_tv_connection()
		if (!this.hasCertificate()) void this.startRemote()
	}

	submitPin(value) {
		const pin = String(value ?? '').trim().toUpperCase()
		if (!/^[0-9A-F]{6}$/.test(pin)) {
			this.log('warning', 'Enter the six hexadecimal characters shown on the TV.')
			return false
		}
		if (!this.tv || !this.waitingForPin || !this.tv.pairingManager?.client) {
			this.log('warning', 'No active PIN request; press Pair Device first.')
			return false
		}
		try {
			const sent = this.tv.sendCode(pin)
			this.waitingForPin = false
			if (!sent) {
				this.updateStatus(InstanceStatus.UnknownWarning, 'Incorrect PIN; pair again')
				this.log('warning', 'PIN validation failed; request a new code.')
				return false
			}
			this.updateStatus(InstanceStatus.Connecting, 'PIN submitted; verifying remote')
			this.log('info', 'PIN submitted; waiting for remote protocol verification (6466).')
			return true
		} catch (error) {
			this.log('warning', 'PIN submission failed; request a new code.')
			return false
		}
	}

	async destroy() {
		this.disposeTvConnection()
	}

	async configUpdated(config) {
		const previousMac = this.config.macAddress
		if (config.powerOnMethod !== this.config.powerOnMethod || config.retryDuration !== this.config.retryDuration) this.powerController?.cancel()
		const hostChanged = this.getHost(config) !== this.getHost()
		const clear = !config.certBool && Boolean(this.config.certificate?.key)
		const changedCert = Boolean(config.certBool && (config.certificate?.key !== this.config.certificate?.key || config.certificate?.cert !== this.config.certificate?.cert))
		this.config = { ...config }
		if (!hostChanged && this.config.bonjour_host) this.config.host = this.getHost()
		if (hostChanged || clear) {
			this.config.certificate = {}
			this.config.certBool = false
			if (hostChanged && config.macAddress === previousMac) this.config.macAddress = ''
			this.saveConfig({ ...this.config })
		}
		// A MAC-only or retry-duration edit must not tear down a healthy session.
		if (hostChanged || clear || changedCert || !this.tv) await this.init_tv_connection()
	}

	// Return config fields for web config
	getConfigFields() {
		return [
			{
				type: 'static-text',
				id: 'info',
				label: 'Information',
				width: 12,
				value: `
				This module will connect to most new AndroidTVs. Click on the question mark above and to the right for pairing and helpful instructions.
			`
			},
			{
				type: 'bonjour-device',
				id: 'bonjour_host',
				label: 'Automatic Search',
				width: 6,
			},
			{
				type: 'textinput',
				id: 'host',
				label: 'Target IP',
				width: 6,
				isVisible: (options) => !options['bonjour_host'],
				default: '',
				regex: Regex.IP
			},
			{
				type: 'static-text',
				id: 'host-filler',
				width: 6,
				label: '',
				isVisible: (options) => !!options['bonjour_host'],
				value: '',
			},
			{
				type: 'textinput',
				id: 'macAddress',
				label: 'Target Mac Address (automatically found during pairing)',
				width: 6,
				default: '',
				regex: '/^$|^([0-9a-f]{2}([:.-]{0,1}|$)){6}$/'
			},
			{
				type: 'checkbox',
				label: 'Paired',
				id: 'certBool',
				width: 6,
				default: false,
				tooltip: 'Uncheck and hit save button to clear saved credentials.'
			},
			{
				type: 'dropdown',
				id: 'powerOnMethod',
				label: 'Power On Method',
				width: 6,
				default: 'automatic',
				choices: [
					{ id: 'automatic', label: 'Automatic' },
					{ id: 'remote', label: 'Remote power key only' },
					{ id: 'wol', label: 'Wake-on-LAN only' },
				],
			},
			{
				type: 'number',
				label: 'Power On Retry Duration (in seconds)',
				id: 'retryDuration',
				width: 6,
				default: 6,
				min: 0,
				max: 60,
				tooltip: 'Time allowed for confirmation and Wake-on-LAN retries (0 disables retries).',
				isVisible: (options) => options.powerOnMethod !== 'remote',
			}
		]
	}

	updateActions() {
		UpdateActions(this)
	}

	updateFeedbacks() {
		UpdateFeedbacks(this)
	}

	updatePresets() {
		UpdatePresets(this)
	}

	updateVariableDefinitions() {
		UpdateVariableDefinitions(this)
	}
}

module.exports = ModuleInstance
runEntrypoint(ModuleInstance, UpgradeScripts)

