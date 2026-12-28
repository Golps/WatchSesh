import { readBeforeJoin } from '@watchsesh/shared';
import { browser } from 'wxt/browser';
import { communityHost, hostPattern, pairingUrl } from './host-policy';
import { changeHost, pairingItem } from './host';
import { onMessage } from '../messaging';
import type { Sesh } from '../sesh/sesh';

const bridgeId = 'watchsesh-paired-site';

async function registerBridge(url: URL | null): Promise<void> {
  const current = await browser.scripting.getRegisteredContentScripts({ ids: [bridgeId] });
  const matches = url && hostPattern(url);
  if (current.length && current[0]?.matches?.[0] === matches) return;
  if (current.length) await browser.scripting.unregisterContentScripts({ ids: [bridgeId] });
  if (matches)
    await browser.scripting.registerContentScripts([
      {
        id: bridgeId,
        matches: [matches],
        js: ['content-scripts/watchsesh.js'],
        runAt: 'document_start',
      },
    ]);
}
const permission = (url: URL) => ({ origins: [hostPattern(url)] });

async function restoreBridge(): Promise<void> {
  const selected = await pairingItem.getValue();
  const url = selected && pairingUrl(selected.origin, __PAIR_LOOPBACK__);
  if (url && (await browser.permissions.contains(permission(url)))) {
    await registerBridge(url);
  } else {
    if (selected) await changeHost(() => null);
    await registerBridge(null);
  }
}

export function configurePairing(sesh: Sesh): void {
  // Registering the bridge and selecting its host must finish before another
  // pairing or permission event can restore or remove either one.
  const restored = restoreBridge().catch(() => undefined);
  let changes = restored;
  const serialize = (work: () => Promise<void>) => {
    const next = changes.then(work);
    changes = next.catch(() => undefined);
    return next;
  };
  onMessage('host:pair', async ({ data, sender }) => {
    if (
      sender.id !== browser.runtime.id ||
      sender.url !== browser.runtime.getURL('/popup.html') ||
      (sender.frameId ?? 0) !== 0
    ) {
      throw new Error('Open the extension to connect a host.');
    }
    const url = pairingUrl(data.url, __PAIR_LOOPBACK__);
    if (!url || !(await browser.permissions.contains(permission(url))))
      throw new Error('Allow access to this host to connect.');
    await restored;
    // Revocation must be able to clear a host even if a pairing waits for a
    // pending room admission. Only take the bridge lock after checking idle.
    try {
      await sesh.whenIdleForPairing(() =>
        serialize(async () => {
          const access = () => browser.permissions.contains(permission(url));
          if (!(await access())) throw new Error('Allow access to this host to connect.');
          const response = await readBeforeJoin(url.origin, '/api/instance', access).catch(
            () => null,
          );
          const host =
            response?.ok && communityHost(await response.json().catch(() => null), url.origin);
          if (!host) throw new Error('This address did not answer as a supported WatchSesh host.');
          if (!(await access())) throw new Error('Allow access to this host to connect.');
          const previous = await pairingItem.getValue();
          await registerBridge(url);
          await changeHost(() => host);
          try {
            const tab = await browser.tabs.get(data.tabId).catch(() => null);
            if (tab?.url === url.href) await browser.tabs.reload(data.tabId);
            else await browser.tabs.create({ url: url.href, active: true });
          } catch (error) {
            await changeHost(() => previous);
            throw error;
          }
          if (previous && hostPattern(new URL(previous.origin)) !== hostPattern(url)) {
            const priorAccess = permission(new URL(previous.origin));
            await browser.permissions.remove(priorAccess).catch(() => false);
          }
        }),
      );
    } catch (error) {
      // Restore only the host that is still selected when cleanup runs.
      await serialize(async () => {
        const selected = await pairingItem.getValue();
        if (!selected || hostPattern(new URL(selected.origin)) !== hostPattern(url)) {
          await browser.permissions.remove(permission(url)).catch(() => false);
        }
        await registerBridge(selected ? new URL(selected.origin) : null).catch(() => undefined);
      });
      throw error;
    }
  });
  browser.permissions.onRemoved.addListener(() =>
    serialize(async () => {
      const selected = await pairingItem.getValue();
      if (selected && !(await browser.permissions.contains(permission(new URL(selected.origin))))) {
        await changeHost(() => null);
        await registerBridge(null).catch(() => undefined);
        // Stop any socket and capture that belonged to the revoked host.
        browser.runtime.reload();
      }
    }),
  );
}
