import { describe, expect, it, vi } from 'vitest';
import * as sdk from '../src/index.js';
import type { WalletSession } from '../src/index.js';

describe('MilonDAppProvider', () => {
  it('exports every session event value from WalletSessionEvent', () => {
    expect(sdk.WalletSessionEvent).toEqual({
      ACCOUNT_CHANGED: 'ACCOUNT_CHANGED',
      NETWORK_CHANGED: 'NETWORK_CHANGED',
      SESSION_CLOSED: 'SESSION_CLOSED',
    });
  });

  it('keeps wire validators and the RPC client out of the DApp entry', () => {
    expect(sdk).not.toHaveProperty('validateSessionRequest');
    expect(sdk).not.toHaveProperty('WalletRpcClient');
    expect(sdk).not.toHaveProperty('WALLET_CHANNEL');
  });

  it('encodes authorization before handing a request to a custom connector', async () => {
    const request = vi.fn().mockResolvedValue({ serializedTransactionHex: 'bb' });
    const provider = new sdk.MilonDAppProvider({
      app: { title: 'Demo' },
      wallets: [{
        id: 'custom',
        name: 'Custom',
        createSession: () => ({ init: vi.fn(), request, subscribe: vi.fn(), close: vi.fn() }),
      }],
    });
    await provider.selectWallet('custom').request('SIGN_TRANSACTION', {
      serializedTransactionHex: 'aa', instructionIndexes: [0, 2], includePayer: true,
    });
    expect(request).toHaveBeenCalledWith('SIGN_TRANSACTION', {
      serializedTransactionHex: 'aa', authBit: '0x8000000000000005',
    });
    provider.destroy();
  });

  it('opens a preset wallet on selection and closes its session on replacement', () => {
    const close = vi.fn();
    const createSession = vi.fn((): WalletSession => ({
      init: vi.fn(),
      request: vi.fn(),
      subscribe: vi.fn(),
      close,
    }));
    const provider = new sdk.MilonDAppProvider({
      app: { title: ' Example ' },
      networks: ['devnet', 'devnet'],
      wallets: [{ id: 'app', name: 'App', createSession }],
    });
    expect(provider.getWallets()).toEqual([{ id: 'app', name: 'App' }]);
    expect(createSession).not.toHaveBeenCalled();
    provider.selectWallet('app');
    expect(createSession).toHaveBeenCalledWith({ app: { title: 'Example' } });
    expect(provider.supportsNetwork({ name: 'mainnet', chainId: '1' })).toBe(false);
    provider.selectWallet('app');
    expect(close).toHaveBeenCalledOnce();
    provider.destroy();
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('forwards extension requests and preserves capabilities.extensions', async () => {
    const request = vi.fn().mockResolvedValue({ ok: true });
    const provider = new sdk.MilonDAppProvider({
      app: { title: 'Demo' },
      wallets: [{
        id: 'web',
        name: 'Web',
        createSession: () => ({
          init: vi.fn().mockResolvedValue({
            network: { name: 'devnet', chainId: '10010' },
            account: null,
            capabilities: { methods: ['CONNECT'], extensions: ['OPEN', 'CLOSE'] },
          }),
          request,
          subscribe: vi.fn(),
          close: vi.fn(),
        }),
      }],
    });
    const session = provider.selectWallet('web');
    const info = await session.init();
    expect(info.capabilities.extensions).toEqual(['OPEN', 'CLOSE']);
    await expect(
      (session.request as (method: string) => Promise<unknown>)('OPEN'),
    ).resolves.toEqual({ ok: true });
    expect(request).toHaveBeenCalledWith('OPEN');
    provider.destroy();
  });
});
