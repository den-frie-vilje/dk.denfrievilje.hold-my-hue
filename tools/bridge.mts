// Talks to a real Hue bridge from the development machine, to measure what it sends.
//
//   node tools/bridge.mts pair <host>   ask for an application key; press the link button meanwhile
//   node tools/bridge.mts buttons       list every switch's buttons and the events each one declares
//   node tools/bridge.mts record        log the event stream to .events.jsonl, with arrival times
//
// The address and key are kept in .bridge.json, which git ignores.

import { appendFile, readFile, writeFile } from 'node:fs/promises';

import {
  createApplicationKey,
  getResources,
  LinkButtonNotPressedError,
  listenToEvents,
  readBridgeId,
} from '../lib/HueBridge.mts';
import type { BridgeAddress, Resource } from '../lib/HueBridge.mts';

const STATE = new URL('../.bridge.json', import.meta.url);
const RECORDING = new URL('../.events.jsonl', import.meta.url);

type Saved = BridgeAddress & { readonly applicationKey: string };
const load = async () => JSON.parse(await readFile(STATE, 'utf8')) as Saved;

async function pair(host: string) {
  const bridgeId = await readBridgeId(host);
  console.log(`Bridge ${bridgeId} at ${host}. Press its link button now; asking for two minutes.`);
  const until = Date.now() + 120_000;
  while (Date.now() < until) {
    try {
      const applicationKey = await createApplicationKey(
        { host, bridgeId },
        'button-hold-for-hue#tools',
      );
      await writeFile(STATE, JSON.stringify({ host, bridgeId, applicationKey }, null, 2) + '\n');
      console.log('Paired; the key is in .bridge.json.');
      return;
    } catch (error) {
      if (!(error instanceof LinkButtonNotPressedError)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  throw new Error('The link button was not pressed within two minutes');
}

const nameOf = (devices: Resource[], id: unknown) =>
  (devices.find((device) => device.id === id)?.['metadata'] as { name?: string } | undefined)
    ?.name ?? String(id);

async function buttons() {
  const saved = await load();
  const [devices, buttonList] = await Promise.all([
    getResources(saved, saved.applicationKey, 'device'),
    getResources(saved, saved.applicationKey, 'button'),
  ]);
  for (const device of devices) {
    const own = buttonList.filter(
      (button) => (button['owner'] as { rid: string }).rid === device.id,
    );
    if (own.length === 0) continue;
    console.log(JSON.stringify({ device: device['metadata'], product: device['product_data'] }));
    for (const button of own)
      console.log(
        '   ',
        JSON.stringify({ id: button.id, metadata: button['metadata'], button: button['button'] }),
      );
  }
}

async function record() {
  const saved = await load();
  const devices = await getResources(saved, saved.applicationKey, 'device');
  const buttonList = await getResources(saved, saved.applicationKey, 'button');
  const start = performance.now();
  const log = (entry: object) =>
    appendFile(RECORDING, JSON.stringify({ wall: new Date().toISOString(), ...entry }) + '\n');
  listenToEvents(saved, saved.applicationKey, {
    connected() {
      void log({ connected: true }).then(() => {
        console.log('connected');
      });
    },
    disconnected(error) {
      void log({ disconnected: error.message }).then(() => {
        console.log(error.message);
      });
    },
    events(containers, arrivedAt) {
      const ms = Math.round((arrivedAt - start) * 10) / 10;
      void log({ ms, containers });
      for (const container of containers)
        for (const resource of container.data) {
          if (resource.type !== 'button') continue;
          const known = buttonList.find((button) => button.id === resource.id);
          const owner = (known?.['owner'] as { rid: string } | undefined)?.rid;
          const report = (resource['button'] as { button_report?: object } | undefined)
            ?.button_report;
          console.log(
            ms.toFixed(1).padStart(10),
            nameOf(devices, owner),
            (known?.['metadata'] as { control_id?: number } | undefined)?.control_id,
            JSON.stringify(report ?? resource['button']),
          );
        }
    },
  });
}

const [command, argument] = process.argv.slice(2);
if (command === 'pair' && argument) await pair(argument);
else if (command === 'buttons') await buttons();
else if (command === 'record') await record();
else console.log('node tools/bridge.mts pair <host> | buttons | record');
