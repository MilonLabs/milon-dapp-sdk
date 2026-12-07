import {
  normalizeNetworks,
  normalizeSessionRequest,
  parseWalletSessionInfo,
  type WalletMethodResults,
  type WalletInitParams,
  type WalletNetwork,
  type WalletNetworkName,
  type WalletSessionMethod,
} from './protocol.js';
import { WalletError } from './wallet-error.js';
import type { WalletConnector, WalletDescriptor } from './wallet-connector.js';
import type {
  WalletExtensionResult,
  WalletSession,
  WalletSessionRequest,
} from './wallet-session.js';
import { discoverWallets, type WalletAnnouncement } from './wallet-discovery.js';

export interface MilonDAppProviderConfig {
  app: WalletInitParams['app'];
  networks?: readonly WalletNetworkName[];
  chainIds?: readonly string[];
  wallets?: readonly WalletConnector[];
}

export class MilonDAppProvider {
  readonly #wallets = new Map<
    string,
    {
      connector: WalletConnector;
      announcement?: WalletAnnouncement;
    }
  >();
  readonly #walletListeners = new Set<(wallets: readonly WalletDescriptor[]) => void>();
  readonly #app: WalletInitParams['app'];
  readonly #networks?: WalletNetworkName[];
  readonly #chainIds?: Set<string>;
  readonly #stopDiscovery?: () => void;
  #active: { id: string; session: WalletSession } | null = null;
  #destroyed = false;

  constructor(config: MilonDAppProviderConfig) {
    const title = config.app.title.trim();
    if (!title || title.length > 100) {
      throw new Error('app.title must be between 1 and 100 characters.');
    }
    const { icon } = config.app;
    if (icon !== undefined && (icon.length > 512 || new URL(icon).protocol !== 'https:')) {
      throw new TypeError('Expected an HTTPS app icon.');
    }
    this.#app = { title, ...(icon ? { icon } : {}) };
    if (config.networks !== undefined) this.#networks = normalizeNetworks(config.networks);
    if (config.chainIds !== undefined) {
      if (
        !Array.isArray(config.chainIds) ||
        !config.chainIds.length ||
        ![...config.chainIds].every((id) => typeof id === 'string' && /^(0|[1-9][0-9]*)$/.test(id))
      ) {
        throw new TypeError('Expected a non-empty array of decimal chain IDs.');
      }
      this.#chainIds = new Set(config.chainIds);
    }
    for (const wallet of config.wallets ?? []) {
      if (!wallet.id || !wallet.name || this.#wallets.has(wallet.id)) {
        throw new Error('Wallet connectors must have unique IDs and a name.');
      }
      this.#wallets.set(wallet.id, { connector: wallet });
    }
    if (typeof window !== 'undefined') {
      this.#stopDiscovery = discoverWallets(
        (announcement) => this.#registerAnnouncement(announcement),
        (announcement) => this.#withdrawAnnouncement(announcement),
      );
    }
  }

  getWallets(): WalletDescriptor[] {
    return [...this.#wallets].map(([id, { connector }]) => ({
      id,
      name: connector.name,
      ...(connector.icon ? { icon: connector.icon } : {}),
    }));
  }

  subscribeWallets(listener: (wallets: readonly WalletDescriptor[]) => void): () => void {
    if (this.#destroyed)
      throw new WalletError({ code: 'SESSION_CLOSED', message: 'Provider destroyed.' });
    this.#walletListeners.add(listener);
    listener(this.getWallets());
    return () => this.#walletListeners.delete(listener);
  }

  supportsNetwork(network: WalletNetwork): boolean {
    return (
      (!this.#networks || this.#networks.includes(network.name)) &&
      (!this.#chainIds || this.#chainIds.has(network.chainId))
    );
  }

  selectWallet(id: string): WalletSession {
    if (this.#destroyed)
      throw new WalletError({ code: 'SESSION_CLOSED', message: 'Provider destroyed.' });
    const registration = this.#wallets.get(id);
    if (!registration) throw new Error('Unknown wallet connector.');

    const nextSession = registration.connector.createSession({ app: { ...this.#app } });
    if (this.#wallets.get(id) !== registration) {
      nextSession.close();
      throw new Error('Wallet connector is no longer available.');
    }
    const previous = this.#active;
    this.#active = { id, session: nextSession };
    previous?.session.close();

    // Keep the session usable for network changes even when signing is unavailable.
    let network: WalletNetwork | undefined;
    const filterNetworks = Boolean(this.#networks || this.#chainIds);
    if (filterNetworks) {
      nextSession.subscribe((event) => {
        if (event.type === 'NETWORK_CHANGED') network = event.network;
      });
    }
    const supportsNetwork = (current: WalletNetwork) => this.supportsNetwork(current);
    function request<R extends WalletSessionRequest>(
      ...args: R
    ): Promise<
      R[0] extends WalletSessionMethod
        ? WalletMethodResults[R[0]]
        : WalletExtensionResult<R[0]>
    >;
    async function request(...args: WalletSessionRequest) {
      if (args[0] === 'SWITCH_NETWORK') {
        const before = network;
        const result = await nextSession.request(...args);
        // A newer network event takes precedence over a delayed switch response.
        if (network === before) network = result.network;
        return result;
      }
      if (
        args[0] === 'SIGN_MESSAGE' ||
        args[0] === 'SIGN_TRANSACTION' ||
        args[0] === 'SIGN_AND_SUBMIT_TRANSACTION'
      ) {
        const normalized = normalizeSessionRequest(args);
        if (filterNetworks) {
          const initial = await nextSession.init();
          if (!supportsNetwork(network ?? initial.network)) {
            throw new WalletError({ code: 'NETWORK_MISMATCH', message: 'Unsupported DApp network.' });
          }
        }
        return nextSession.request(...normalized);
      }
      return nextSession.request(...args);
    }
    return {
      init: () => nextSession.init().then(parseWalletSessionInfo),
      subscribe: (listener) => nextSession.subscribe(listener),
      close: () => nextSession.close(),
      request,
    };
  }

  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#stopDiscovery?.();
    this.#walletListeners.clear();
    this.#wallets.clear();
    const active = this.#active;
    this.#active = null;
    active?.session.close();
  }

  #registerAnnouncement(announcement: WalletAnnouncement): void {
    const wallet = announcement.wallet;
    if (this.#destroyed || this.#wallets.has(wallet.id)) return;
    const connector = {
      id: wallet.id,
      name: wallet.name.trim(),
      ...(wallet.icon ? { icon: wallet.icon } : {}),
      createSession: wallet.createSession.bind(wallet),
    };
    this.#wallets.set(connector.id, { connector, announcement });
    this.#notifyWallets();
  }

  #withdrawAnnouncement(announcement: WalletAnnouncement): void {
    const { id } = announcement.wallet;
    if (this.#wallets.get(id)?.announcement !== announcement) return;
    this.#wallets.delete(id);
    const active = this.#active;
    if (active?.id === id) {
      this.#active = null;
      active.session.close();
    }
    this.#notifyWallets();
  }

  #notifyWallets(): void {
    for (const listener of this.#walletListeners) listener(this.getWallets());
  }
}
