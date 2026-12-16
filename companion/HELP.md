# Google AndroidTV
*Tested with TCL AndroidTV*

> Make sure you pair the device first!

## TV Setup
For this to turn on the tv you need to turn on Networked Standby.
1. Hit the **Settings Cog** Button on your remote.
2. Go to **More Settings**
3. Select **Network & Internet**
4. Scroll down to **Networked Standby** and turn it on. *If this option is not available, Google sign in might be required.

TV Connection
- Ethernet - Can be unreliable when trying to Power ON
- Wifi - Very reliable in testing


## Companion Setup
1. Select the dropdown **Automatic Search** to find compatible Android TVs on your local network.
	1. Select **Manual** and enter the IP address manually if not found. **Device must be turned on and on the same network for Automatic Search to work.**
	2. **This module only supports IPv4 addresses.**
2. Hit the **Save** button.

## Pairing
1. Create a pair action and launch that action.
	- There are Preset buttons to aid with this.
		1. Go to **Buttons**
		2. Select the **Presets** tab
		3. Select **Google:androidtv**
		4. Select **Pairing**
		5. Click and Drag **Pair** and **Send Pin** onto the controller.
		6. Launch the **Pair** button from the controller.
2. When connection is successful it will display a PIN number on the device.
3. Create an **Enter Pin** action and fill in the pin code, run the action.
	1. Select the **Send Pin** button created before from the controller.
	2. Enter the pin displayed on the TV.
	3. Launch the **Send Pin** button from the controller.

Wait for the Companion connection to become OK. The TV may accept the PIN before the remote protocol (TCP 6466) is ready. Companion saves verified credentials before attempting MAC lookup; a missing MAC does not prevent pairing.

## Re-Pairing
1. To un-pair the TV, uncheck the **Paired** checkbox in the Module Configuration and hit save button.
2. Try the Pairing process again with the instructions above.

This module supports:
* Pairing the device
* Power on/off
<!-- * Changing the input -->
* Adjusting volume and mute status
* Launch custom App links just like those custom buttons on remotes or if you want to link directly to a piece of content (Example : "https://www.netflix.com/title.*")
* Feedbacks
* Launching most button commands
  - I included all the button commands but your mileage may vary. I have tested this on a TCL Android Tv and a few of the function buttons did other things.
    - F1 - TCL Channel
    - F2 - TV Settings
    - F3, F6 - TV Input
    - F7 - Apps screen
    - F8 - Media Player
    - F9 - Google Play

## Going to the Input Screen
Your mileage may vary with this solution. To go to the input screen from the home screen, create a button in Companion to launch the following button pushes:
1. KEYCODE_F3 button to bring up the input switcher.
2. KEYCODE_DPAD_CENTER button to select the last used Input.

## Troubleshooting
 * TV won't turn on
   - Make sure that you turned on Networked Standby
   - Automatic mode first uses one remote power key if the TV reports standby and is still connected. No MAC address is required for that path. A MAC address is required for Wake-on-LAN fallback.
   - Set **Power On Method** to Automatic (default), Remote power key only, or Wake-on-LAN only. If needed, increase **Power On Retry Duration** to 30 seconds; only magic packets repeat, not power-toggle keys. Wake-on-LAN requires network standby and a matching local IPv4 broadcast network.
   - I had issues when I turned On Developer Settings.
   - Depending on your tv, there might be other options that you can turn on that don't let the TV turn completely off.
   - Report an issue on Github.
 * This button doesn't work
   - It might not work with your specific model.
   - Unfortunately, the specific input commands didn't work for my TV. You can try setting the input using the F3 button and Down or Up commands.
 * Nothing works anymore
   - Try disabling and re-enabling the module
   - Try unpairing and re-pairing the TV.
		- Uncheck the **Paired** checkbox in the Module Configuration and hit save button to clear saved credentials.


## Experimental 2.2.0 pairing validation

- Test with one powered-on TV first. Use its IPv4 address and make sure TCP 6467 (pairing) and 6466 (remote) are reachable from the Companion computer. Discovery is optional.
- Clear Paired and save if the previous certificate is rejected. Press Pair Device, enter the six-character hexadecimal code using Enter Pin, and wait for OK. Do not press Pair repeatedly.
- Verify volume/navigation, then change a non-host setting and restart Companion. The connection should recover without a new PIN. Turn the TV off and back on and confirm reconnect and Wake-on-LAN (if supported).
- A manual MAC address is only needed for Wake-on-LAN if discovery fails. Do not reset credentials just because the MAC lookup failed.
- Export the connection log if pairing fails. Redact any PIN or credentials before sharing. Include TV model, firmware, Companion version and the failing stage (6467 vs 6466).
- This is a test build; compatibility with individual TCL and Hisense firmware is not yet verified. The original androidtv-remote 1.0.10 library remains in use.


## v2.2.0 power-control validation

- Keep the existing paired connection and existing ON/OFF actions. Select the new **Power On Method** in connection settings; existing settings default to Automatic.
- On a Hisense with network standby enabled, turn the TV off, confirm it remains connected and reports OFF, wait two minutes, then press ON once. The remote power key is sent exactly once, and only reported TV feedback confirms ON.
- Press ON while already on and OFF while already off: neither should toggle the TV. Repeat manual remote off/on and verify feedback follows the TV.
- Test disconnected standby using Wake-on-LAN with the TV's correct Ethernet or Wi-Fi MAC, if supported. Confirm the module reconnects without losing pairing. Do not interpret an unknown power state as OFF.
- If the feedback is unknown, an explicit Power Toggle button is still available on a connected TV; Automatic never sends a speculative toggle. Remote-only requires a confirmed OFF state. These changes do not guarantee wake-up on unsupported firmware or across routed networks.
- Return to Automatic after any manual-method testing. Firmware-specific wake and standby behavior still require real TV testing.
