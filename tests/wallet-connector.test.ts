import { describe, expect, it, vi } from 'vitest';
import { MilonDAppProvider, createTransportWalletConnector } from '../src/index.js';

import type { WalletRequestMessage } from '../src/protocol.js';

const envelope = {
  channel: 'milon-wallet',
  version: 1,
  target: 'dapp',
} as const;
const info = {
  network: { name: 'devnet', chainId: '900000001' },
  capabilities: {
    methods: ['CONNECT', 'GET_ACCOUNT', 'SIGN_AND_SUBMIT_TRANSACTION'],
    networks: ['devnet'],
  },
};
const account = { address: '123abc', name: 'Primary' } as const;

function createAppWallet() {
  const sent: WalletRequestMessage[] = [];
  let receive: (message: unknown) => void = () => undefined;
  let disconnect: (error?: Error) => void = () => undefined;
  const unsubscribe = vi.fn();
  const close = vi.fn();
  const open = vi.fn(() => ({
    send(message: WalletRequestMessage) {
      sent.push(message);
    },
    subscribe(onMessage: typeof receive, onClose: typeof disconnect) {
      receive = onMessage;
      disconnect = onClose;
      return unsubscribe;
    },
    close,
  }));
  return {
    connector: createTransportWalletConnector({ id: 'milon-app', name: 'Milon App', open }),
    open,
    sent,
    unsubscribe,
    close,
    disconnect: (error: Error) => disconnect(error),
    emit(message: unknown) {
      receive(message);
    },
    respond(result: unknown) {
      receive({ ...envelope, kind: 'response', requestId: sent.at(-1)!.requestId, result });
    },
  };
}

describe('createTransportWalletConnector', () => {
  it('normalizes native requests and exposes only recognized capabilities', async () => {
    const app = createAppWallet();
    const session = app.connector.createSession({ app: { title: 'Demo' } });
    const init = session.init();
    app.respond({ ...info, account, capabilities: { methods: ['SIGN_TRANSACTION', 'FUTURE'] } });
    expect((await init).capabilities).toEqual({ methods: ['SIGN_TRANSACTION'] });
    const signing = session.request('SIGN_TRANSACTION', {
      serializedTransactionHex: 'aa', instructionIndexes: [1], includePayer: true,
    });
    await vi.waitFor(() => expect(app.sent.at(-1)?.method).toBe('SIGN_TRANSACTION'));
    expect(app.sent.at(-1)?.params).toEqual({ serializedTransactionHex: 'aa', authBit: '0x8000000000000002' });
    app.respond({ serializedTransactionHex: 'bb' });
    await expect(signing).resolves.toEqual({ serializedTransactionHex: 'bb' });
    session.close();
  });

  it('isolates replaced sessions and rejects pending requests when the active channel closes', async () => {
    const first = createAppWallet();
    const next = createAppWallet();
    const sdk = new MilonDAppProvider({
      app: { title: 'Demo' },
      networks: ['devnet'],
      wallets: [first.connector, { ...next.connector, id: 'another-app' }],
    });

    const firstSession = sdk.selectWallet('milon-app');
    const oldConnect = firstSession.request('CONNECT');
    const replaced = expect(oldConnect).rejects.toThrow('Wallet session closed.');
    first.respond({ ...info, account: null });
    await vi.waitFor(() => expect(first.sent.at(-1)?.method).toBe('CONNECT'));

    const secondSession = sdk.selectWallet('another-app');
    await replaced;
    expect(first.close).toHaveBeenCalledOnce();
    expect(first.unsubscribe).toHaveBeenCalledOnce();
    const onEvent = vi.fn();
    secondSession.subscribe(onEvent);
    const accountChanged = { ...envelope, kind: 'event', event: 'ACCOUNT_CHANGED', data: account };
    first.emit(accountChanged);
    next.emit({ ...accountChanged, version: 2 });
    next.emit({ ...accountChanged, event: 'OPEN', data: {} });
    next.emit(accountChanged);
    expect(onEvent).toHaveBeenCalledExactlyOnceWith({ type: 'ACCOUNT_CHANGED', account });

    const pending = secondSession.request('GET_ACCOUNT');
    const disconnected = expect(pending).rejects.toThrow('Bridge disconnected.');
    next.respond({ ...info, account: null });
    await vi.waitFor(() => expect(next.sent.at(-1)?.method).toBe('GET_ACCOUNT'));
    first.emit({
      ...envelope,
      kind: 'response',
      requestId: next.sent.at(-1)!.requestId,
      result: account,
    });
    next.disconnect(new Error('Bridge disconnected.'));
    await disconnected;
    expect(onEvent).toHaveBeenLastCalledWith({ type: 'SESSION_CLOSED', reason: 'TRANSPORT_ERROR' });
    expect(next.unsubscribe).toHaveBeenCalledOnce();
    expect(first.sent.map(({ method }) => method)).toEqual(['INIT', 'CONNECT']);
    sdk.destroy();
  });

  it('shares INIT, checks capabilities and closes exactly once without disconnecting', async () => {
    const app = createAppWallet();
    const sdk = new MilonDAppProvider({
      app: { title: 'Demo' },
      networks: ['devnet'],
      wallets: [app.connector],
    });
    const session = sdk.selectWallet('milon-app');
    const listener = vi.fn();
    session.subscribe(listener);
    const first = session.init();
    const second = session.init();
    app.respond({ ...info, account: null });
    await Promise.all([first, second]);
    await expect(session.request('GET_PUBLIC_KEYS')).rejects.toMatchObject({
      code: 'UNSUPPORTED_CAPABILITY',
    });
    session.close();
    session.close();
    sdk.destroy();
    expect(app.sent.map((message) => message.method)).toEqual(['INIT']);
    expect(listener).toHaveBeenCalledExactlyOnceWith({
      type: 'SESSION_CLOSED',
      reason: 'SESSION_CLOSED',
    });
    await expect(session.init()).rejects.toMatchObject({ code: 'SESSION_CLOSED' });
  });

  it('keeps chain policy local and rechecks the actual chain after events', async () => {
    const app = createAppWallet();
    const sdk = new MilonDAppProvider({
      app: { title: 'Demo' },
      chainIds: ['42'],
      wallets: [app.connector],
    });
    const session = sdk.selectWallet('milon-app');
    const init = session.init();
    expect(app.sent[0]?.params).toEqual({ app: { title: 'Demo' } });
    app.respond({ ...info, account: { address: 'abc' } });
    await init;
    const submit = () =>
      session.request('SIGN_AND_SUBMIT_TRANSACTION', { serializedTransactionHex: 'aa' });
    await expect(submit()).rejects.toMatchObject({ code: 'NETWORK_MISMATCH' });
    expect(app.sent).toHaveLength(1);
    const change = (chainId: string) =>
      app.emit({
        ...envelope,
        kind: 'event',
        event: 'NETWORK_CHANGED',
        data: { network: { name: 'devnet', chainId } },
      });
    change('42');
    const pending = submit();
    await vi.waitFor(() => expect(app.sent.at(-1)?.method).toBe('SIGN_AND_SUBMIT_TRANSACTION'));
    app.respond({ status: 'confirmed', txHash: 'abc' });
    await expect(pending).resolves.toEqual({ status: 'confirmed', txHash: 'abc' });
    change('43');
    await expect(submit()).rejects.toMatchObject({ code: 'NETWORK_MISMATCH' });
    sdk.destroy();
  });

  it('closes when the initial snapshot omits capabilities', async () => {
    const app = createAppWallet();
    const session = app.connector.createSession({ app: { title: 'Demo' } });
    const init = session.init();
    app.respond({ network: info.network, account: null });
    await expect(init).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    expect(app.close).toHaveBeenCalledOnce();
  });

  it('rejects a malformed App wallet account response', async () => {
    const app = createAppWallet();
    const sdk = new MilonDAppProvider({
      app: { title: 'Demo' },
      networks: ['devnet'],
      wallets: [app.connector],
    });
    const session = sdk.selectWallet('milon-app');
    const connecting = session.request('CONNECT');
    const failure = expect(connecting).rejects.toThrow('Invalid wallet response.');
    app.respond({ ...info, account: null });
    await vi.waitFor(() => expect(app.sent.at(-1)?.method).toBe('CONNECT'));
    app.respond({ address: account.address, name: 42 });
    await failure;
    sdk.destroy();
  });
});
