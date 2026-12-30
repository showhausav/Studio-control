# Studio Control on the Dell

Open **Map devices**. You can save one section at a time. Unassigned fields
can stay empty. The app stores selections in its private /data/mappings.json.
Installing or saving a mapping issues no equipment commands.

| Section | Select |
|---|---|
| Security | Alarmo panel, entrance contact, second contact and motion sensor. |
| Lighting | The mood lights plug's actual switch. |
| Climate | H110 IR climate entity, studio temperature and humidity, fridge, freezer and outside temperature or a weather entity configured for your local area. |
| Meters | Select each of Aircon, Network + Desk, Production PC and Audio. Set power, voltage, daily and monthly energy, and optional current, power factor and switch. |

Use the climate entity for normal aircon control. Leave the aircon supply switch
unmapped unless specifically approved for the appliance. Verify the Network +
Desk switch belongs in that slot only. It requires two confirmations and can
disconnect you. Never use it to test remote access. Production PC contributes
to Network + Desk already, so totals exclude the PC submeter. Daily and monthly
figures require matching Home Assistant energy sensors for each period.
The app does not create these sensors. Current without a measured value is
calculated using available voltage and power factor or marked as an estimate.

## Verify before relying on the alarm

1. Confirm the unit is disarmed. Open and close a door and compare both views.
2. Switch the mood lights when safe. Compare readings with Home Assistant.
3. Check a climate change at the physical unit. IR feedback may be assumed.
4. Check the restored Alarmo PIN requirements, arming rules, siren and existing
   automations while on site. The dashboard sends commands to Alarmo. Alarmo
   validates the PIN according to its own configuration. No PIN is saved here.
5. Close and reopen the panel. Verify saved mappings and monitor for 48 hours.

## Sensor health

Snapshots reach the panel about every two seconds. The link to Core is checked
roughly every ten seconds, and its state list is re-read about once a minute.
These checks do not force Tapo to poll. A silent Core connection triggers a
reconnect. An offline panel disables controls. The trend samples the current
session roughly every 15 seconds when all three main wattage readings exist.
Sensor health flags unavailable devices and warns if two or more available
power meters all have timestamps older than ten minutes. Timestamps reflect
Home Assistant reports or updates. A quiet sensor alone does not prove failure.
The warning is in-app only. No restart or alarm action is triggered.

## Permissions

Supervisor provides the app with administrator-level Core API access.
The panel uses Home Assistant ingress, with no host port or separate login.
Use trusted administrator accounts only. Access to the app allows device
mapping and controls. No HA token or Mac pairing key is needed from you.

## V8 configuration

The top-level Settings button below the lighting controls opens Studio Control settings. Changes to mappings, alert preferences and scenes are shared. Display settings live in the current browser.

### System sensors

In Home Assistant, open Settings → Devices & services → Add integration. Enable the entities you want on each device. Under Studio Control → Settings → System sensors select their matching entities.

* [System Monitor](https://www.home-assistant.io/integrations/systemmonitor/) supplies Dell processor, memory, disk usage and last boot sensors. Choose the data disk.
* Add [UniFi Network](https://www.home-assistant.io/integrations/unifi/) with a dedicated local account. Use available gateway, AP and switch states, client count and throughput sensors. For missing reachability or latency use [Ping](https://www.home-assistant.io/integrations/ping/) against a known device on your own LAN. Use an external connectivity sensor for Internet status. A responding gateway alone does not prove WAN connectivity.
* For the studio PC choose a Ping binary sensor or its UniFi tracker. CPU, RAM, temperature, storage and boot time require a separate PC telemetry source already reporting to HA, such as an MQTT monitoring agent. Reachability alone does not measure these. Do not enter Windows credentials here.
* Enable Wake on LAN in the studio PC firmware and wired adapter, leave standby power connected, then add [Wake on LAN](https://www.home-assistant.io/integrations/wake_on_lan/) in Home Assistant using that PC's Ethernet MAC. Test its button locally first. Map only that button to Wake. A press sends a request and enforces a 30-second cooldown. Confirm with the separate status sensor. Across VLANs magic packets may require network configuration.
* Map the installed app's update entity for update status. Without one check Home Assistant Settings → Updates directly.

### Security and alerts

Use the Home Assistant Companion app with your remote HTTPS URL. On iPhone hold the Home Assistant app icon and choose Require Face ID if available. Use the Shortcuts Open Page action for the new app. Launch it with the phone locked and verify authentication. A Safari shortcut has a separate session. Face ID applies to the companion app on that phone only.

Under Tariff & alerts set entry and exit seconds to match Alarmo. Leave zero if delays vary by mode. Countdown times use state changes and the phone clock and are approximate. The panel displays Alarmo open sensors where supplied or warns about mapped contacts. Alarmo decides whether arming is permitted. Activity contains up to 250 recent observed changes on disk and shows 50 in Event log. It cannot reconstruct events missed while disconnected.

Find the iPhone's notify.mobile_app_… action under Home Assistant Developer Tools → Actions. Enter that action name under Tariff & alerts. Enable notifications and Critical Alerts in iOS. Test delivery under supervision. Alarm triggers request critical sound, demand warnings use standard push. Delivery depends on connectivity, the companion notification service, the bridge and iOS permissions. Keep independent Alarmo notifications and siren rules active.

To opt into recovery, map a Tapo power sensor that belongs to the correct integration entry. This may interrupt all devices in the entry. Avoid entries serving alarm sensors. Only enable after checking the mapping. The app requests homeassistant.reload_config_entry after that sensor is explicitly unavailable for five continuous minutes while disarmed and Core is responding. At most one attempt per hour, even across restarts. An old but unchanged value only raises a warning. Check the event log and verify live values afterwards. No OS restart is attempted.

### Power and scenes

Use [Utility Meter helpers](https://www.home-assistant.io/integrations/utility_meter/) with cumulative energy inputs and daily, weekly, monthly and yearly cycles for each feed. Map each separate helper to its matching period. New helpers can have incomplete first periods. Missing meters produce blank totals. Enter dollars per kWh and supply per day from the bill. Zero rate hides estimates. Costs use a single flat rate. The forecast includes today's partial usage and can be inaccurate early in the month. Day boundaries use Brisbane time. The peak is sampled power, not a utility demand charge. Demand alerts need three recent main power reports, a positive threshold and a notification action. They fire on a crossing with a 15 minute cooldown.

Use Edit scenes to choose lights, audio, thermostat, temperature, fan and optional arm mode. Studio Open requests lights and audio on, 16 °C cooling and high fan. Close turns those three off. Away adds an arm-away PIN prompt after shutdown. Night leaves climate unchanged by default, turns lights and audio off and prompts to arm home. Review Working and Presentation before use. The scenes never disarm. Keep the page open. Partial changes remain if a later step fails or the PIN is cancelled. Verify physical state, especially IR devices. Review existing automations for conflicting commands.

Display lets you move and hide cards and choose theme or wall mode. Full screen depends on browser and iframe permission. Pull down from the top to reconnect when idle. Portable JSON includes entity names and settings. On import, re-enable notifications and recovery manually after checking all mappings.
