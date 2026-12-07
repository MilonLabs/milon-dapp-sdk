import { WalletError } from './wallet-error.js';
import {
  WALLET_CHANNEL,
  WALLET_PROTOCOL_VERSION,
  WALLET_MESSAGE_TARGET,
  isWalletResponseMessage,
  isWalletResponseEnvelope,
  type WalletEventEnvelope,
  type WalletRequestArgs,
  type WalletRequestMessageFor,
  type WalletResponseMessage,
} from './protocol.js';

export interface WalletRpcProtocol {
  params: object;
  results: object;
  event: WalletEventEnvelope;
}

type RequestMethod<Protocol extends WalletRpcProtocol> = keyof Protocol['params'] &
  keyof Protocol['results'] &
  string;

type RequestMessage<Protocol extends WalletRpcProtocol> = WalletRequestMessageFor<
  Protocol['params'],
  RequestMethod<Protocol>
>;

interface PendingRequest<Protocol extends WalletRpcProtocol> {
  method: RequestMethod<Protocol>;
  resolve(value: unknown): void;
  reject(error: Error): void;
}

function createRequestId(): string {
  const cryptoApi = typeof crypto === 'undefined' ? undefined : crypto;
  if (typeof cryptoApi?.randomUUID === 'function') {
    return cryptoApi.randomUUID();
  }

  return `request-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export interface WalletRpcClientOptions<Protocol extends WalletRpcProtocol> {
  send(message: RequestMessage<Protocol>): void | Promise<void>;
  subscribe(onMessage: (message: unknown) => void, onClose: (error?: Error) => void): () => void;
  isEvent(message: unknown): message is Protocol['event'];
  onEvent?(message: Protocol['event']): void;
  isResult(method: RequestMethod<Protocol>, value: unknown): boolean;
  onClose?(error: WalletError): void;
}

export class WalletRpcClient<Protocol extends WalletRpcProtocol> {
  readonly #pending = new Map<string, PendingRequest<Protocol>>();
  #unsubscribe?: () => void;
  #destroyed = false;

  constructor(private readonly options: WalletRpcClientOptions<Protocol>) {
    const unsubscribe = options.subscribe(
      (message) => this.handleMessage(message),
      (error) =>
        this.#close(
          new WalletError({
            code: 'TRANSPORT_ERROR',
            message: error?.message ?? 'Wallet transport closed.',
          }),
        ),
    );
    if (this.#destroyed) {
      unsubscribe();
    } else {
      this.#unsubscribe = unsubscribe;
    }
  }

  get pendingRequestCount(): number {
    return this.#pending.size;
  }

  request<Method extends RequestMethod<Protocol>>(
    method: Method,
    ...args: WalletRequestArgs<Protocol['params'], Method>
  ): Promise<Protocol['results'][Method]> {
    if (this.#destroyed) {
      return Promise.reject(
        new WalletError({ code: 'SESSION_CLOSED', message: 'Wallet session closed.' }),
      );
    }

    const requestId = createRequestId();
    // The typed argument tuple determines whether this method carries params.
    const message = {
      channel: WALLET_CHANNEL,
      version: WALLET_PROTOCOL_VERSION,
      target: WALLET_MESSAGE_TARGET,
      kind: 'request',
      requestId,
      method,
      ...(args.length === 0 ? {} : { params: args[0] }),
    } as unknown as RequestMessage<Protocol>;

    return new Promise<Protocol['results'][Method]>((resolve, reject) => {
      const pending: PendingRequest<Protocol> = { method, resolve, reject };
      this.#pending.set(requestId, pending);
      void this.#send(requestId, message, pending);
    });
  }

  handleResponse(message: WalletResponseMessage): void {
    const pending = this.#pending.get(message.requestId);
    if (!pending) {
      return;
    }

    this.#pending.delete(message.requestId);
    if ('error' in message) {
      const error = new WalletError(message.error);
      pending.reject(error);
      if (error.code === 'NOT_INITIALIZED' || error.code === 'SESSION_CLOSED') this.#close(error);
      return;
    }
    if (!this.options.isResult(pending.method, message.result)) {
      pending.reject(
        new WalletError({ code: 'INVALID_RESPONSE', message: 'Invalid wallet response.' }),
      );
      return;
    }
    pending.resolve(message.result);
  }

  handleMessage(message: unknown): void {
    if (this.#destroyed) return;
    if (isWalletResponseMessage(message)) {
      this.handleResponse(message);
    } else if (isWalletResponseEnvelope(message)) {
      const pending = this.#pending.get(message.requestId);
      this.#pending.delete(message.requestId);
      pending?.reject(
        new WalletError({ code: 'INVALID_RESPONSE', message: 'Invalid wallet response.' }),
      );
    } else if (this.options.isEvent(message)) {
      this.options.onEvent?.(message);
    }
  }

  rejectAllPending(error: Error): number {
    const pendingEntries = [...this.#pending.entries()];
    this.#pending.clear();
    for (const [, pending] of pendingEntries) {
      pending.reject(error);
    }
    return pendingEntries.length;
  }

  destroy(
    error: Error = new WalletError({ code: 'SESSION_CLOSED', message: 'Wallet session closed.' }),
  ): void {
    if (this.#destroyed) {
      return;
    }

    this.#destroyed = true;
    this.rejectAllPending(error);
    this.#unsubscribe?.();
  }

  async #send(
    requestId: string,
    message: RequestMessage<Protocol>,
    pending: PendingRequest<Protocol>,
  ): Promise<void> {
    try {
      await this.options.send(message);
    } catch (error) {
      if (this.#pending.get(requestId) !== pending) return;
      this.#pending.delete(requestId);
      pending.reject(
        new WalletError({
          code: 'TRANSPORT_ERROR',
          message: error instanceof Error ? error.message : 'Wallet request failed.',
        }),
      );
    }
  }

  #close(error: WalletError): void {
    if (this.#destroyed) return;
    this.destroy(error);
    this.options.onClose?.(error);
  }
}
