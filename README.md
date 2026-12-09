# Hold my Hue

A Homey app that lets a Friends of Hue wall switch turn anything up and down, the way it dims your
lights. Hold a button and the music gets louder while you hold it; hold the one below and it gets
quieter. A short press still does what a press does, such as starting or pausing the music.

It works with the switches the Hue app adds as a Friends of Hue switch, which Philips also lists as
Works with Hue, through the Hue Bridge they are paired to, on your own network, and alongside the
Philips Hue app.

## What a switch gets

Each switch gets four Flow triggers. Each has a button argument, so one Flow listens to one button.
The bridge numbers a switch's buttons 1 to 4, and which number sits where depends on the switch's
model, so each switch's settings name its buttons, such as Top left; a button without a name is
Button 1 to 4. To tell them apart, the switch's tile shows the number of the button last used, until
5 seconds after it.

| Trigger                           | Runs                                                                                   | Token                 |
| --------------------------------- | -------------------------------------------------------------------------------------- | --------------------- |
| _Button_ is pressed               | After a short press, about a second after it, once the bridge has reported the release | none                  |
| _Button_ starts being held        | Once, when the button has been held for 1.3 seconds                                    | none                  |
| While _button_ is held down       | When the hold starts, and again at every step while the button is held                 | Step, counting from 1 |
| _Button_ is released after a hold | When a held button is let go, or after 6 seconds                                       | none                  |

The time between steps is a setting on each switch, half a second unless you change it.

## Turning things up and down

A Flow pairs _while button is held down_ with one of Homey's relative cards, which change a value from
where it is:

| When                           | Then                                      |
| ------------------------------ | ----------------------------------------- |
| Top left is pressed            | Play, on the speaker                      |
| While top left is held down    | Set relative volume, +3 %, on the speaker |
| Bottom left is pressed         | Pause, on the speaker                     |
| While bottom left is held down | Set relative volume, −3 %, on the speaker |

_Set relative dim-level_ does the same for a lamp on another system. At half a second between
steps, a hold of the full 6 seconds takes ten steps.

Some values have no relative card, such as a thermostat's target temperature. For those the switch
has an action of its own, _While button is held, change value by change per step_. Start it from a
Flow that runs when the button _starts being held_, and choose the device's value and how much of its
range a step changes it, up or down. The value follows each step and stays where it stood when the
button was let go, by the bridge's own times, even when the release reaches Homey a second late.
The action reads and sets other apps' devices through Homey's Web API, so the app asks for that
permission.

## Setting up

1. In the Philips Hue app, choose to configure the switch in another app, or set the buttons you
   use here to do nothing, so the bridge doesn't also act on them.
2. In Homey, add a device, choose Hold my Hue and then Friends of Hue switch.
3. Press the link button on the Hue Bridge when Homey asks. Homey finds the bridge on the network
   and asks it once a second until the button is pressed; it does this once per bridge.
4. Choose the switches to add.

## What the bridge does not tell

The bridge reports only a press and a release for these switches, never a hold, so the app times
holds itself. It sends at most one message a second, so a tap is reported about a second after it
happens, since until the release arrives a tap cannot be told from the start of a hold. A hold
ends at 6 seconds whether or not the button is still down: a switch held for 7 seconds or more
stops reporting its release. The measurements behind this are in
[docs/protocol.md](docs/protocol.md).

## Development

```
npm install
npm run check       # typecheck, lint, formatting and tests, as before a commit
npm test            # node:test, with presses recorded from a real switch
npx homey app validate --level publish
npx homey app run --remote   # on the Homey selected with `npx homey select`, not in Docker
```

Formatting is Prettier's and linting ESLint's, set up as in Samsung TV Local and Athom's own Homey
CLI. Everything a module exports carries a doc comment in full sentences. The Python tools are
formatted and checked with Ruff (`ruff format tools`, `ruff check tools`).

`lib/HueBridge.mts` is the bridge client: CLIP API v2 over HTTPS, the certificate checked against
Hue's root certificates and the bridge id, and the event stream. `lib/HoldDetector.mts` turns a
switch's presses and releases into taps, holds and their steps, and holds no Homey code; its tests
replay press sequences recorded from a switch. `app.mts` keeps one event stream per bridge, and the
classes under `drivers/switch` connect the detector to Homey's Flow cards.

`node tools/bridge.mts pair <address>`, `buttons` and `record` talk to a real bridge from a
development machine, and `record` logs the event stream with arrival times. `tools/icons.py` draws
both icons in the switch's measured proportions, with Lucide's thermometer and volume icons (ISC,
their notice travels inside the app icon) and the outline of Homey's own four-button controller
icon. `tools/render_switch.py` renders the switch in Blender from its measurements, and
`tools/images.py` makes the store images from those renders, setting one into a room made with
Figma's image model (`art/sources/generated`). `tools/translations.py` exports the texts for
translation and applies them back.

[docs/protocol.md](docs/protocol.md) is the protocol reference and what was measured on a real
bridge, [docs/prior-work.md](docs/prior-work.md) surveys how other platforms handle holds, and
[DECISIONS.md](DECISIONS.md) records the decisions.

## Licence

Released under the GNU General Public License v3.0 or later; see [LICENSE](LICENSE).

Philips Hue, Hue and Friends of Hue are trademarks of Signify, and LK and FUGA are trademarks of
Schneider Electric. This is an independent app, not affiliated with Signify or Schneider Electric,
nor made or endorsed by either, and it reaches the bridge over the local network only. The switch in
its icons and images is redrawn and rendered from its measurements, not taken from their pictures.
The fan and the speaker printed on its keys in the store images are Lauritz Knudsen's own symbols,
Schneider Electric's artwork, and are not covered by this licence ([art/sources/lk](art/sources/lk)).
