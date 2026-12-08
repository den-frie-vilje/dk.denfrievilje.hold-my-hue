# Decisions

## The name is Hold my Hue (2026-12-08)

The app was first to be called "Friends of Hue", after the programme its switches are sold under.
That name is Signify's registered mark (US registration 5357080). It was then Button Hold for Hue,
which keeps to Signify's Hue developer terms, clause (xi): a compatible app may include "Hue" in its
name only "in combination with other purely descriptive words", without making a unitary mark of
it. Hold my Hue, after "hold my beer", says what the app is for with a smile, and it is not purely
descriptive, so the clause lets Signify object to it. The name was chosen knowing that; should
Signify object, the app goes back to Button Hold for Hue. The same clause rules out Hue branding
in the app's icon and images.

## The switches are called Friends of Hue switches (2026-12-08)

The Hue app adds these switches as a "Friends of Hue switch", Philips' own pages say so, and the
boxes carry the Friends of Hue logo, so that is the name the driver and the texts use. The bridge's
API calls the same device a "Works with Hue Switch", and Philips' site files it under "Works with
Hue"; that name appears in the prose as well, so either search finds the app. Using the mark to say
what the app works with is not using it as the app's name, which stays Hold my Hue.

## It is published in the Homey App Store (2026-12-08)

Homey's guideline 2.1.3 asks for support for a brand to go into that brand's existing app. The
Philips Hue app by Athom has no public source to contribute to, and its users report that it adds
Friends of Hue switches as Hue Taps, with a press card only. The submission says so.

## It talks to the bridge directly, not through Hue's Matter bridge (2026-12-08)

Both routes deliver a release about a second after it happens, since Matter forwards the same bridge
events. The direct route needs one press of the link button, gives the bridge's own time of each
press and release, and needs no special permission. Through Matter the app could read the switches
only from another app's devices, through Homey's Web API, which guideline 1.15 reserves for apps
whose main purpose needs it.

## A hold drives Flows two ways, and the second can be removed (2026-12-08)

- **Flow cards** for a press, the start of a hold, each step of a hold and its end. A Flow pairs the
  step with Homey's own relative cards, such as setting a speaker's volume relative to its current
  value. This needs no permission.
- **Binding a device's value to a hold,** an action that ramps another device's capability, such as
  a speaker's volume, while the button is held, and puts it where it stood at the release. This
  needs the `homey:manager:api` permission, which guideline 1.15 and Homey's permissions page say is
  reviewed closely and refused without a clear need. It is built as a separate slice that can be
  taken out if the App Store refuses it.

## The bridge's certificate is checked against Hue's roots (2026-12-08)

The app pins the Hue root certificates and checks that the certificate names the bridge id it
expects, so it never turns certificate checks off. This was tried on a Bridge Pro only; whether
older bridges (BSB002) serve a certificate that passes is still to be found out, and the fallback
for one that does not is still to be decided.

## Holds are timed on Homey's clock, with the bridge's times for the end (2026-12-08)

The bridge sends only presses and releases, at most one message a second. A hold starts 1.3 s
after a press arrives without its release, takes a step at an interval set per switch, and ends at the
release or 6 s after the press, before the 7 s at which the switch stops reporting the release.
Missed events are not asked for after a reconnect. The measurements behind this are in
[docs/protocol.md](docs/protocol.md).

## The source is public, under GPL-3.0 (2026-12-08)

The repository is public on GitHub under the GNU General Public License, version 3 or later, as
the sibling app Samsung TV Local is.
