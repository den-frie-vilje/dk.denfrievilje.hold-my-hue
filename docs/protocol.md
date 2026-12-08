# The Hue bridge as this app uses it

Everything below was observed on a Hue Bridge Pro (BSB003, API version 1.78.0) on 8 December 2026,
with `tools/bridge.mts`, which records the event stream with arrival times. What other projects do
is in [prior-work.md](prior-work.md).

## Connecting

The app talks to the bridge over CLIP API v2, on the local network, over HTTPS only.

- **Application key.** `POST /api` with `{"devicetype": "<app>#<instance>"}` returns
  `[{"success": {"username": "<key>"}}]` within 30 seconds of the bridge's link button being pressed,
  and `[{"error": {"type": 101}}]` before that. The device type is at most 40 characters. Every
  later request carries the key in a `hue-application-key` header.
- **Certificate.** The Bridge Pro's certificate is signed directly by "Philips Hue root-bridge", one
  of the two roots in `lib/hueRootCertificates.mts`. It names the bridge by its id, 16 hexadecimal
  digits in upper case, and by a `.local` host name made of the id without its middle `FFFE`; it
  carries no IP address. The app connects to the address it found and checks the certificate
  against the id it expects, with TLS's server name set to that id. A connection that names
  another id fails with `ERR_TLS_CERT_ALTNAME_INVALID`. Older bridges (BSB002) were not tried.
- **Reading the id before pairing.** `GET /api/0/config` answers without a key and gives
  `bridgeid`. The app accepts it only when it equals the name in the certificate, which must chain
  to a Hue root.

## The event stream

`GET /eventstream/clip/v2` with `accept: text/event-stream` stays open and sends server-sent
events. Each message has an `id:` line and a `data:` line holding a JSON array of event containers,
each with `creationtime`, `id`, `type` (`update` in everything recorded) and `data`, an array of
partial resources. A button's entry looks like this:

```json
{
  "id": "<button id>",
  "type": "button",
  "owner": { "rid": "<device id>", "rtype": "device" },
  "button": {
    "button_report": { "event": "short_release", "updated": "2026-12-08T17:58:06.956Z" },
    "last_event": "short_release"
  }
}
```

`button_report.updated` is the bridge's own time of the press or release, to the millisecond. The
app uses only differences between two of these times, since its clock and the bridge's are not the
same. The app does not ask for missed events after a reconnect (no `last-event-id`): a press that
arrived late would start a hold nobody is holding.

## Friends of Hue switches

These are the switches the Hue app adds as a "Friends of Hue switch"; Philips also lists them as
Works with Hue switches. Many are battery-free, with an EnOcean PTM 215Z
module inside; others are Zigbee Green Power switches on a coin cell. The switch measured here is
Smartkontakten.dk's "ZigBee batteritryk til FUGA", a four-button switch on a CR2430 cell that the
Hue app adds as a Friends of Hue switch
([datasheet v3.3](https://www.smartkontakten.dk/files/zigbee-batteritryk-datablad.pdf)). The
bridge lists each such switch as a device with `model_id` `FOHSWITCH` and `product_name` "Works
with Hue Switch", and one `button` resource per button.

- **Buttons.** On the four-button switch tested, `metadata.control_id` is 1 for top left, 2 for
  bottom left, 3 for top right and 4 for bottom right.
- **Events.** Each button declares `event_values` `["initial_press", "short_release"]` and a
  `repeat_interval` of 0, and nothing else was ever sent: no `repeat`, `long_press` or
  `long_release`, however long the hold. A hold is therefore something the app works out itself.

### Timing

| Observation                                    | Value                                                                                                     |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| How long a tap holds the button down           | 80 to 200 milliseconds, by `updated`                                                                      |
| Arrival after `updated`, when the bridge idled | 35 to 50 milliseconds                                                                                     |
| Time between two messages                      | About 1 s at the least (0.996 s, the shortest of 288 messages); what happens meanwhile waits for the next |
| A tap's release                                | Arrives about 1 s after its press, in the next message                                                    |
| A double tap, 78 milliseconds between taps     | Both taps arrive in one message, in the order of their `updated`                                          |
| Holds of 2.70, 3.66, 4.85 and 6.66 s           | Press and release arrive normally, the release 35 to 50 milliseconds after it happened                    |
| A hold of 12 s                                 | The press arrives; the release never does                                                                 |

The gap between messages is shared by every device on the bridge, so a press can wait up to a
second when anything else was sent just before it.

### Holding a button for 7 seconds or more

On the switch measured, the release of a 12-second hold never arrived. Its datasheet says nothing
about long holds. The battery-free switches' PTM 215Z module treats a button held for 7 s or more
as the start of commissioning (pairing), not as a press, which would explain the same loss there.

- **What was seen.** After the 12-second hold, a double tap and two taps on different buttons were
  not reported. A tap on the top right a little later was, and the switch worked normally from then
  on, without being paired again. In a later round, a press on the top left reported no release,
  and a tap on the bottom left 15 s later was reported.
- **What EnOcean documents for the related PTM 215ZE** (user manual v1.7, sections 5.1 to 5.6): in
  commissioning mode, short presses of the button that started it change the radio channel, and
  pressing any other button stores the channel and returns the module to normal use. Briefly
  pressing two different buttons one after the other always returns it to normal use. Neither the
  PTM 215Z nor the switch measured here was tested against this.
- **What Zigbee2MQTT documents for the PTM 215Z:** holding a button for 7 s or more selects a radio
  channel per button, and pressing the bottom-left and top-right buttons together confirms it
  ([Zigbee2MQTT, PTM 215Z](https://www.zigbee2mqtt.io/devices/PTM_215Z.html)).

## What follows for the app

- **A hold starts 1.3 s after the press arrives without its release.** That clears the one-second gap
  between messages, so a tap's release always arrives first.
- **A tap is reported when its release arrives,** about a second after the tap, since until then
  it cannot be told from the start of a hold.
- **A hold ends at the release, or 6 s after the press arrived,** whichever comes first, so a
  ramp never waits on a release the switch will not send. A release that arrives after the app
  ended the hold is ignored.
- **Each hold reports how many steps fit between the press and the release by the bridge's times,**
  so a value ramped per step can be put where it stood when the button was let go, even when the
  release arrived a second late.
