// The part of Homey's Web API that binding a value to a hold uses: other apps' devices and their
// numeric capabilities, read and set through the `homey:manager:api` permission (homey-api,
// HomeyAPIV3Local.ManagerDevices). homey-api types these loosely, so the shapes used are named here.

/** One capability of a device, as Homey's Web API gives it. */
export interface ApiCapability {
  readonly id: string;
  readonly title: string;
  readonly type: string;
  readonly value?: unknown;
  readonly min?: number;
  readonly max?: number;
  readonly decimals?: number;
  readonly setable?: boolean;
}

/** One device, as Homey's Web API gives it. */
export interface ApiDevice {
  readonly id: string;
  readonly name: string;
  readonly capabilitiesObj?: Readonly<Record<string, ApiCapability>> | null;
}

/** The device manager of Homey's Web API, as far as it is used here. */
export interface DevicesApi {
  getDevices(): Promise<Record<string, ApiDevice>>;
  getDevice(options: { id: string }): Promise<ApiDevice>;
  setCapabilityValue(options: {
    deviceId: string;
    capabilityId: string;
    value: number;
  }): Promise<unknown>;
}

/** A capability a hold can turn up and down, as the Flow card's autocomplete lists it. */
export interface RampChoice {
  /** The device and the capability, as the list shows them. */
  readonly name: string;
  readonly deviceId: string;
  readonly capabilityId: string;
}

/** Every number a device can be set to within a range, matching what was typed, by name. */
export function rampChoices(devices: readonly ApiDevice[], query: string): RampChoice[] {
  const wanted = query.trim().toLowerCase();
  return devices
    .flatMap((device) =>
      Object.values(device.capabilitiesObj ?? {})
        .filter(
          (capability) =>
            capability.type === 'number' &&
            capability.setable === true &&
            typeof capability.min === 'number' &&
            typeof capability.max === 'number',
        )
        .map((capability) => ({
          name: `${device.name}: ${capability.title}`,
          deviceId: device.id,
          capabilityId: capability.id,
        })),
    )
    .filter((choice) => choice.name.toLowerCase().includes(wanted))
    .sort((a, b) => a.name.localeCompare(b.name));
}
