const container = { containerID: 1, containerName: 'hud' };

export function createEvenAppTransport({
  hasHost = () => typeof globalThis.window?.flutter_inappwebview?.callHandler === 'function',
  loadSdk = () => import('@evenrealities/even_hub_sdk'),
  now = () => Date.now(),
} = {}) {
  // Startup belongs to the Plugin page, which outlives a logical display session.
  let startup;

  return {
    isAvailable: hasHost,
    createSession({ signal, onEvent }) {
      let closed = false;
      let sdk;
      let host;
      let unsubscribeInput;
      let unsubscribeStatus;
      const isLive = () => !closed && !signal.aborted;

      function checkLive() {
        if (!isLive()) throw new Error('Even display session closed');
      }

      return {
        async open() {
          checkLive();
          sdk = await loadSdk();
          checkLive();
          host = await sdk.waitForEvenAppBridge();
          checkLive();

          startup ??= (async () => {
            const text = new sdk.TextContainerProperty({
              ...container, xPosition: 0, yPosition: 0, width: 576, height: 288,
              borderWidth: 0, borderColor: 5, paddingLength: 4,
              content: 'Even', isEventCapture: 1,
            });
            const result = await host.createStartUpPageContainer(new sdk.CreateStartUpPageContainer({
              containerTotalNum: 1, textObject: [text],
            }));
            if (result !== 0) throw new Error('Even startup page rejected');
          })();
          await startup;
          checkLive();

          unsubscribeInput = host.onEvenHubEvent(event => {
            if (!isLive() || !event.sysEvent) return;
            const { CLICK_EVENT, DOUBLE_CLICK_EVENT } = sdk.OsEventTypeList;
            // The zero-valued click can be omitted inside an existing envelope.
            const type = event.sysEvent.eventType;
            if (type === undefined || type === CLICK_EVENT) onEvent({ type: 'select' });
            else if (type === DOUBLE_CLICK_EVENT) onEvent({ type: 'back' });
          });
          unsubscribeStatus = host.onDeviceStatusChanged(status => {
            if (isLive() && status.connectType === sdk.DeviceConnectType.Disconnected) {
              onEvent({ type: 'disconnected' });
            }
          });
          // A disconnect delivered synchronously during subscription may have closed us.
          if (!isLive()) {
            unsubscribeStatus();
            checkLive();
          }
        },

        async write({ text, expiresAt }) {
          checkLive();
          if (expiresAt <= now()) return;
          const result = await host.textContainerUpgrade(new sdk.TextContainerUpgrade({
            ...container, content: text,
          }));
          if (result !== true) throw new Error('Even text update rejected');
        },

        close() {
          if (closed) return;
          closed = true;
          try {
            unsubscribeInput?.();
          } finally {
            unsubscribeStatus?.();
          }
        },
      };
    },
  };
}
