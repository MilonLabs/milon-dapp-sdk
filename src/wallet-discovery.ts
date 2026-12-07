import type { WalletConnector } from './wallet-connector.js';

export const WALLET_DISCOVERY_VERSION = 1 as const;

export const WalletDiscoveryEvent = {
  REQUEST: 'milon:request-wallets',
  ANNOUNCE: 'milon:announce-wallet',
  WITHDRAW: 'milon:withdraw-wallet',
} as const;

export interface WalletAnnouncement {
  readonly version: typeof WALLET_DISCOVERY_VERSION;
  readonly wallet: Readonly<WalletConnector>;
}

function isWalletAnnouncement(detail: unknown): detail is WalletAnnouncement {
  return (
    isRecord(detail) &&
    detail.version === WALLET_DISCOVERY_VERSION &&
    isDiscoverableWallet(detail.wallet)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isDiscoverableWallet(value: unknown): value is WalletConnector {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    /^[a-z0-9][a-z0-9._-]{0,127}$/.test(value.id) &&
    typeof value.name === 'string' &&
    value.name.trim().length > 0 &&
    value.name.trim().length <= 100 &&
    (value.icon === undefined || typeof value.icon === 'string') &&
    typeof value.createSession === 'function'
  );
}

export function announceWallet(connector: WalletConnector): () => void {
  if (!isDiscoverableWallet(connector)) throw new Error('Invalid wallet announcement.');
  const detail: WalletAnnouncement = Object.freeze({
    version: WALLET_DISCOVERY_VERSION,
    wallet: Object.freeze({
      id: connector.id,
      name: connector.name.trim(),
      ...(connector.icon ? { icon: connector.icon } : {}),
      createSession: connector.createSession.bind(connector),
    }),
  });

  const announce = () =>
    window.dispatchEvent(new CustomEvent(WalletDiscoveryEvent.ANNOUNCE, { detail }));
  const onRequest = (event: Event) => {
    const request: unknown = (event as CustomEvent<unknown>).detail;
    if (isRecord(request) && request.version === WALLET_DISCOVERY_VERSION) announce();
  };
  window.addEventListener(WalletDiscoveryEvent.REQUEST, onRequest);
  announce();

  let active = true;
  return () => {
    if (!active) return;
    active = false;
    window.removeEventListener(WalletDiscoveryEvent.REQUEST, onRequest);
    window.dispatchEvent(new CustomEvent(WalletDiscoveryEvent.WITHDRAW, { detail }));
  };
}

export function discoverWallets(
  onAnnounce: (announcement: WalletAnnouncement) => void,
  onWithdraw: (announcement: WalletAnnouncement) => void,
): () => void {
  const onAnnouncement = (event: Event) => {
    const announcement: unknown = (event as CustomEvent<unknown>).detail;
    if (!isWalletAnnouncement(announcement)) return;
    // Keep the original announcement so a withdrawal matches the registration that supplied it.
    if (event.type === WalletDiscoveryEvent.ANNOUNCE) onAnnounce(announcement);
    else onWithdraw(announcement);
  };

  window.addEventListener(WalletDiscoveryEvent.ANNOUNCE, onAnnouncement);
  window.addEventListener(WalletDiscoveryEvent.WITHDRAW, onAnnouncement);
  window.dispatchEvent(
    new CustomEvent(WalletDiscoveryEvent.REQUEST, {
      detail: Object.freeze({ version: WALLET_DISCOVERY_VERSION }),
    }),
  );
  return () => {
    window.removeEventListener(WalletDiscoveryEvent.ANNOUNCE, onAnnouncement);
    window.removeEventListener(WalletDiscoveryEvent.WITHDRAW, onAnnouncement);
  };
}
