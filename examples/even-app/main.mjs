import { createEvenBridge } from '../../src/bridge.mjs';
import { createEvenAppTransport } from '../../src/even-app-transport.mjs';
import { showRun, showSky } from '../consumers.mjs';

const element = id => document.getElementById(id);

function report(action) {
  const { state, error } = bridge.getStatus();
  const message = `${action}: ${state}${error ? ` (${error})` : ''}`;
  element('status').textContent = message;
  console.log(message);
}

const bridge = createEvenBridge({
  transport: createEvenAppTransport(),
  onEvent: ({ type }) => report(type),
});

element('connect').onclick = async () => {
  const connected = await bridge.connect();
  report(connected ? 'Connected' : 'Connect unavailable or failed');
};
element('disconnect').onclick = () => {
  bridge.disconnect();
  report('Disconnected');
};
element('sky').onclick = () => {
  const accepted = showSky(bridge, {
    label: '土星', azimuthDeg: 156, altitudeDeg: 35, expiresAt: Date.now() + 2_000,
  });
  report(accepted ? 'Sky sample accepted' : 'Sky sample declined');
};
element('run').onclick = () => {
  const accepted = showRun(bridge, {
    distanceKm: 2.4, paceSecondsPerKm: 315, expiresAt: Date.now() + 2_000,
  });
  report(accepted ? 'Running sample accepted' : 'Running sample declined');
};
window.addEventListener('pagehide', event => {
  if (event.persisted) bridge.disconnect();
  else bridge.stop();
});
report('Display');
