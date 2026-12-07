import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MilonDAppProvider,
  WalletDiscoveryEvent,
  announceWallet,
  createTransportWalletConnector,
  type WalletConnector,
  type WalletTransport,
} from '../src/index.js';

const cleanup: Array<() => void> = [];

afterEach(() => {
  for (const dispose of cleanup.splice(0).reverse()) dispose();
});

function createProvider(wallets?: readonly WalletConnector[]) {
  const provider = new MilonDAppProvider({
    app: { title: 'Discovery Demo' },
    networks: ['devnet'],
    ...(wallets && { wallets }),
  });
  cleanup.push(() => provider.destroy());
  return provider;
}

function wallet(id: string, name: string) {
  const unsubscribe = vi.fn();
  const close = vi.fn();
  const transport = {
    send: vi.fn(),
    subscribe: vi.fn(() => unsubscribe),
    close,
  } satisfies WalletTransport;
  const open = vi.fn(() => transport);
  return {
    connector: createTransportWalletConnector({ id, name, open }),
    open,
    transport,
    unsubscribe,
    close,
  };
}

function publish(connector: WalletConnector) {
  const withdraw = announceWallet(connector);
  cleanup.push(withdraw);
  return withdraw;
}

describe('wallet discovery', () => {
  it('requests and discovers a wallet that was loaded before the SDK', () => {
    const early = wallet('milon.early', 'Early Wallet');
    publish(early.connector);

    const sdk = createProvider();
    expect(sdk.getWallets()).toEqual([{ id: 'milon.early', name: 'Early Wallet' }]);
    expect(early.open).not.toHaveBeenCalled();
    sdk.selectWallet('milon.early');
    expect(early.open).toHaveBeenCalledOnce();
  });

  it('pushes initial, late and withdrawn wallets to subscribers', () => {
    const sdk = createProvider();
    const listener = vi.fn();
    const unsubscribe = sdk.subscribeWallets(listener);
    const first = wallet('milon.first', 'First Wallet');
    const second = wallet('milon.second', 'Second Wallet');
    const withdrawFirst = publish(first.connector);
    const withdrawSecond = publish(second.connector);
    withdrawFirst();
    withdrawFirst();

    expect(listener.mock.calls).toEqual([
      [[]],
      [[{ id: 'milon.first', name: 'First Wallet' }]],
      [
        [
          { id: 'milon.first', name: 'First Wallet' },
          { id: 'milon.second', name: 'Second Wallet' },
        ],
      ],
      [[{ id: 'milon.second', name: 'Second Wallet' }]],
    ]);
    unsubscribe();
    withdrawSecond();
    expect(listener).toHaveBeenCalledTimes(4);
    expect(sdk.getWallets()).toEqual([]);
    expect(first.open).not.toHaveBeenCalled();
    expect(second.open).not.toHaveBeenCalled();
  });

  it('keeps the first registration for an ID and protects preset wallets from announcements', () => {
    const preset = wallet('milon.preset', 'Preset Wallet');
    const first = wallet('milon.first', 'First Wallet');
    const duplicate = wallet('milon.first', 'Duplicate Wallet');
    const presetDuplicate = wallet('milon.preset', 'Other Preset Wallet');
    const sdk = createProvider([preset.connector]);
    publish(first.connector);
    const withdrawDuplicate = publish(duplicate.connector);
    const withdrawPresetDuplicate = publish(presetDuplicate.connector);

    createProvider(); // A second SDK's discovery request repeats each live announcement.
    withdrawDuplicate();
    withdrawPresetDuplicate();

    expect(sdk.getWallets()).toEqual([
      { id: 'milon.preset', name: 'Preset Wallet' },
      { id: 'milon.first', name: 'First Wallet' },
    ]);
    sdk.selectWallet('milon.preset');
    sdk.selectWallet('milon.first');
    expect(preset.open).toHaveBeenCalledOnce();
    expect(first.open).toHaveBeenCalledOnce();
    expect(duplicate.open).not.toHaveBeenCalled();
    expect(presetDuplicate.open).not.toHaveBeenCalled();
  });

  it('ignores malformed announcements, incompatible versions and a copied withdrawal', () => {
    const sdk = createProvider();
    const valid = wallet('milon.valid', 'Valid Wallet');
    const announce = (detail: unknown) => {
      window.dispatchEvent(new CustomEvent(WalletDiscoveryEvent.ANNOUNCE, { detail }));
    };
    announce({ version: 2, wallet: valid.connector });
    announce({ version: 1, wallet: { id: 'milon.invalid', name: 'Invalid' } });
    announce({ version: 1, wallet: { ...valid.connector, id: 'invalid ID' } });
    expect(sdk.getWallets()).toEqual([]);

    publish(valid.connector);
    window.dispatchEvent(
      new CustomEvent(WalletDiscoveryEvent.WITHDRAW, {
        detail: { version: 1, wallet: valid.connector },
      }),
    );
    expect(sdk.getWallets()).toEqual([{ id: 'milon.valid', name: 'Valid Wallet' }]);
  });

  it('ends the active session when its wallet withdraws and stops discovery after destroy', async () => {
    const sdk = createProvider();
    const active = wallet('milon.active', 'Active Wallet');
    const withdraw = publish(active.connector);
    const session = sdk.selectWallet('milon.active');
    const pending = expect(session.request('CONNECT')).rejects.toThrow('Wallet session closed.');

    withdraw();
    await pending;
    expect(active.unsubscribe).toHaveBeenCalledOnce();
    expect(active.close).toHaveBeenCalledOnce();
    expect(() => sdk.selectWallet('milon.active')).toThrow('Unknown wallet connector.');

    const listener = vi.fn();
    sdk.subscribeWallets(listener);
    const removeEventListener = vi.spyOn(window, 'removeEventListener');
    sdk.destroy();
    publish(wallet('milon.late', 'Late Wallet').connector);
    expect(removeEventListener).toHaveBeenCalledWith(
      WalletDiscoveryEvent.ANNOUNCE,
      expect.any(Function),
    );
    expect(removeEventListener).toHaveBeenCalledWith(
      WalletDiscoveryEvent.WITHDRAW,
      expect.any(Function),
    );
    expect(listener).toHaveBeenCalledOnce();
    expect(sdk.getWallets()).toEqual([]);
  });
});
