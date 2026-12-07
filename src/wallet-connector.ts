import {
  isWalletEventMessage,
  isValidMethodResult,
  normalizeSessionRequest,
  parseWalletSessionInfo,
  type CoreWalletProtocol,
  type WalletInitParams,
  type WalletSessionMethod,
  type WalletMethodResults,
  type WalletRequestMessage,
  type WalletSessionInfo,
} from './protocol.js';
import { WalletError } from './wallet-error.js';
import { WalletRpcClient } from './rpc-client.js';
import type {
  WalletExtensionResult,
  WalletSession,
  WalletSessionRequest,
  WalletSessionEvent,
} from './wallet-session.js';

export interface WalletDescriptor {
  id: string;
  name: string;
  icon?: string;
}

export interface WalletConnector extends WalletDescriptor {
  createSession(init: WalletInitParams): WalletSession;
}

export interface WalletTransport {
  send(message: WalletRequestMessage): void | Promise<void>;
  subscribe(onMessage: (message: unknown) => void, onClose: (error?: Error) => void): () => void;
  close(): void;
}

export function createTransportWalletConnector(
  config: WalletDescriptor & { open(): WalletTransport },
): WalletConnector {
  const { id, name, icon } = config;
  return {
    id,
    name,
    ...(icon ? { icon } : {}),
    createSession(initParams) {
      const transport = config.open();
      const listeners = new Set<(event: WalletSessionEvent) => void>();
      let closed = false;
      let initPromise: Promise<WalletSessionInfo> | undefined;
      let rpc: WalletRpcClient<CoreWalletProtocol>;
      const emit = (event: WalletSessionEvent) => {
        for (const listener of listeners) listener(event);
      };
      const closedError = () =>
        new WalletError({ code: 'SESSION_CLOSED', message: 'Wallet session closed.' });
      function close(reason = 'SESSION_CLOSED') {
        if (closed) return;
        closed = true;
        rpc?.destroy();
        transport.close();
        try {
          emit({ type: 'SESSION_CLOSED', reason });
        } finally {
          listeners.clear();
        }
      }
      try {
        rpc = new WalletRpcClient<CoreWalletProtocol>({
          isEvent: isWalletEventMessage,
          isResult: isValidMethodResult,
          send: (message) => transport.send(message),
          subscribe: (receive, end) => transport.subscribe(receive, end),
          onClose: (error) => close(error.code),
          onEvent(message) {
            switch (message.event) {
              case 'ACCOUNT_CHANGED':
                return emit({ type: message.event, account: message.data });
              case 'NETWORK_CHANGED':
                return emit({ type: message.event, network: message.data.network });
            }
          },
        });
      } catch (error) {
        close();
        throw error;
      }
      const init = () => {
        if (closed) return Promise.reject(closedError());
        initPromise ??= rpc
          .request('INIT', { app: initParams.app })
          .then((info) => {
            if (closed) throw closedError();
            return parseWalletSessionInfo(info);
          })
          .catch((error) => {
            close(error instanceof WalletError ? error.code : 'TRANSPORT_ERROR');
            throw error;
          });
        return initPromise;
      };

      function request<R extends WalletSessionRequest>(
        ...args: R
      ): Promise<
        R[0] extends WalletSessionMethod
          ? WalletMethodResults[R[0]]
          : WalletExtensionResult<R[0]>
      >;
      async function request(
        ...args: WalletSessionRequest
      ): Promise<WalletMethodResults[WalletSessionMethod]> {
        const [method, ...params] = normalizeSessionRequest(args as never);
        const info = await init();
        if (closed) throw closedError();
        if (!info.capabilities.methods.includes(method)) {
          throw new WalletError({
            code: 'UNSUPPORTED_CAPABILITY',
            message: 'Wallet does not support this method.',
          });
        }
        return rpc.request(method, ...params);
      }
      return {
        init,
        request,
        close: () => close(),
        subscribe(listener) {
          if (closed) throw closedError();
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      };
    },
  };
}
