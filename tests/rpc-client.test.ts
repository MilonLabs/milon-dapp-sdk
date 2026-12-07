import { describe, expect, it, vi } from 'vitest';

import { WalletError } from '../src/wallet-error.js';
import { WalletRpcClient } from '../src/rpc-client.js';
import {
  isValidMethodResult,
  isWalletEventMessage,
  type CoreWalletProtocol,
  type WalletRequestMessage,
  type WalletResponseMessage,
} from '../src/protocol.js';

function createClient(sent: WalletRequestMessage[]): WalletRpcClient<CoreWalletProtocol> {
  return new WalletRpcClient<CoreWalletProtocol>({
    isEvent: isWalletEventMessage,
    isResult: isValidMethodResult,
    send: (message) => {
      sent.push(message);
    },
    subscribe: () => () => undefined,
  });
}

function responseFor(requestId: string, result: unknown): WalletResponseMessage {
  return {
    channel: 'milon-wallet',
    version: 1,
    target: 'dapp',
    kind: 'response',
    requestId,
    result,
  };
}

describe('WalletRpcClient', () => {
  it('uses crypto.randomUUID when available', async () => {
    const originalCrypto = globalThis.crypto;
    const randomUUID = vi.fn(() => 'native-request-id');
    vi.stubGlobal('crypto', { randomUUID });
    const sent: WalletRequestMessage[] = [];
    const client = createClient(sent);

    const request = client.request('GET_ACCOUNT');

    expect(randomUUID).toHaveBeenCalledOnce();
    expect(sent[0]!.requestId).toBe('native-request-id');
    client.destroy();
    await expect(request).rejects.toThrow('Wallet session closed.');
    vi.stubGlobal('crypto', originalCrypto);
  });

  it('falls back when crypto.randomUUID is unavailable', async () => {
    const originalCrypto = globalThis.crypto;
    vi.stubGlobal('crypto', undefined);
    const sent: WalletRequestMessage[] = [];
    const client = createClient(sent);

    const first = client.request('GET_ACCOUNT');
    const second = client.request('GET_ACCOUNT');

    expect(sent[0]!.requestId).toMatch(/^request-\d+-[a-z0-9]+$/);
    expect(sent[1]!.requestId).toMatch(/^request-\d+-[a-z0-9]+$/);
    expect(sent[0]!.requestId).not.toBe(sent[1]!.requestId);
    client.destroy();
    await expect(first).rejects.toThrow('Wallet session closed.');
    await expect(second).rejects.toThrow('Wallet session closed.');
    vi.stubGlobal('crypto', originalCrypto);
  });

  it('matches concurrent responses by request id', async () => {
    const sent: WalletRequestMessage[] = [];
    const client = createClient(sent);
    const first = client.request('GET_ACCOUNT');
    const second = client.request('GET_ACCOUNT');

    expect(sent[0]!.target).toBe('wallet');
    client.handleResponse(responseFor(sent[1]!.requestId, { address: 'second', name: 'B' }));
    client.handleResponse(responseFor(sent[0]!.requestId, { address: 'first', name: 'A' }));

    await expect(first).resolves.toMatchObject({ address: 'first', name: 'A' });
    await expect(second).resolves.toMatchObject({ address: 'second', name: 'B' });
    expect(client.pendingRequestCount).toBe(0);
    client.destroy();
  });

  it('ends all pending calls without replay when initialization is lost', async () => {
    const sent: WalletRequestMessage[] = [];
    const client = createClient(sent);
    const first = client.request('CONNECT');
    const second = client.request('GET_ACCOUNT');
    const { channel, version, target, kind, requestId } = responseFor(sent[0]!.requestId, null);
    client.handleMessage({
      channel,
      version,
      target,
      kind,
      requestId,
      error: { code: 'NOT_INITIALIZED', message: 'Closed' },
    });
    await expect(first).rejects.toMatchObject({ code: 'NOT_INITIALIZED' });
    await expect(second).rejects.toMatchObject({ code: 'NOT_INITIALIZED' });
    expect(sent).toHaveLength(2);
  });

  it('rejects a correlated malformed response', async () => {
    const sent: WalletRequestMessage[] = [];
    const client = createClient(sent);
    const pending = client.request('GET_ACCOUNT');
    client.handleMessage({ ...responseFor(sent[0]!.requestId, null), error: {} });
    await expect(pending).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    expect(client.pendingRequestCount).toBe(0);
  });

  it('preserves wallet error codes and ignores late responses', async () => {
    const sent: WalletRequestMessage[] = [];
    const client = createClient(sent);
    const request = client.request('GET_ACCOUNT');

    client.handleResponse({
      channel: 'milon-wallet',
      version: 1,
      target: 'dapp',
      kind: 'response',
      requestId: sent[0]!.requestId,
      error: { code: 'USER_REJECTED', message: 'User rejected the request.' },
    });
    await expect(request).rejects.toBeInstanceOf(WalletError);
    client.handleResponse(responseFor(sent[0]!.requestId, { address: 'late' }));
    expect(client.pendingRequestCount).toBe(0);
    client.destroy();
  });

  it.each([
    'FUTURE_ERROR',
    'SIMULATION_FAILED',
    'NETWORK_MISMATCH',
    'DEVELOPER_MODE_REQUIRED',
  ] as const)('settles a pending request when the wallet reports %s', async (code) => {
    const sent: WalletRequestMessage[] = [];
    const client = createClient(sent);
    const request = client.request('SIGN_AND_SUBMIT_TRANSACTION', {
      serializedTransactionHex: '00',
    });

    client.handleMessage({
      channel: 'milon-wallet',
      version: 1,
      target: 'dapp',
      kind: 'response',
      requestId: sent[0]!.requestId,
      error: { code, message: 'Wallet request failed.' },
    });

    await expect(request).rejects.toMatchObject({ name: 'WalletError', code });
    expect(client.pendingRequestCount).toBe(0);
    client.destroy();
  });

  it('rejects all pending requests on destroy', async () => {
    const sent: WalletRequestMessage[] = [];
    const client = createClient(sent);
    const request = client.request('GET_ACCOUNT');

    client.destroy();
    await expect(request).rejects.toThrow('Wallet session closed.');
    expect(client.pendingRequestCount).toBe(0);
  });

  it('rejects every pending request when user closes the wallet', async () => {
    const sent: WalletRequestMessage[] = [];
    const client = createClient(sent);
    const first = client.request('GET_ACCOUNT');
    const second = client.request('GET_ACCOUNT');

    expect(client.rejectAllPending(new Error('User closed wallet.'))).toBe(2);

    await expect(first).rejects.toThrow('User closed wallet.');
    await expect(second).rejects.toThrow('User closed wallet.');
    expect(client.pendingRequestCount).toBe(0);
    client.destroy();
  });
});
