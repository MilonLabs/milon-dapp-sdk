import type {
  SignTransactionOptions,
  WalletEventData,
  WalletSessionMethod,
  WalletMethodParams,
  WalletMethodResults,
  WalletRequestArgs,
  WalletSessionInfo,
} from './protocol.js';

export const WALLET_SESSION_METHODS = [
  'GET_ACCOUNT',
  'GET_PUBLIC_KEYS',
  'CONNECT',
  'DISCONNECT',
  'SWITCH_NETWORK',
  'SIGN_MESSAGE',
  'SIGN_TRANSACTION',
  'SIGN_AND_SUBMIT_TRANSACTION',
] as const satisfies readonly WalletSessionMethod[];

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface WalletExtensionEvents {}

export type WalletExtensionEvent = {
  [K in keyof WalletExtensionEvents]: { type: K } & WalletExtensionEvents[K];
}[keyof WalletExtensionEvents];

export type WalletSessionEvent =
  | { type: 'ACCOUNT_CHANGED'; account: WalletEventData['ACCOUNT_CHANGED'] }
  | { type: 'NETWORK_CHANGED'; network: WalletEventData['NETWORK_CHANGED']['network'] }
  | { type: 'SESSION_CLOSED'; reason: string }
  | WalletExtensionEvent;

export const WalletSessionEvent = {
  ACCOUNT_CHANGED: 'ACCOUNT_CHANGED',
  NETWORK_CHANGED: 'NETWORK_CHANGED',
  SESSION_CLOSED: 'SESSION_CLOSED',
} as const;

type SessionParams = WalletMethodParams & {
  SIGN_TRANSACTION: SignTransactionOptions;
  SIGN_AND_SUBMIT_TRANSACTION: SignTransactionOptions;
};

type RequestFor<Params extends WalletMethodParams> = {
  [M in WalletSessionMethod]: [method: M, ...args: WalletRequestArgs<Params, M>];
}[WalletSessionMethod];

// Platform-specific connectors (e.g. web wallet, native webview) can augment these interfaces.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface WalletExtensionParams {}
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface WalletExtensionResults {}

export type WalletExtensionArgs<Method extends string> = Method extends keyof WalletExtensionParams
  ? [WalletExtensionParams[Method]] extends [never]
    ? []
    : [params: WalletExtensionParams[Method]]
  : [params?: unknown];

export type WalletExtensionResult<Method extends string> =
  Method extends keyof WalletExtensionResults ? WalletExtensionResults[Method] : unknown;

export type WalletExtensionRequest = {
  [M in keyof WalletExtensionParams & string]: [method: M, ...args: WalletExtensionArgs<M>];
}[keyof WalletExtensionParams & string];

export type WalletSessionRequest = RequestFor<SessionParams> | WalletExtensionRequest;
export type WalletWireRequest = RequestFor<WalletMethodParams>;

export interface WalletSession {
  init(): Promise<WalletSessionInfo>;
  request<Request extends WalletSessionRequest>(
    ...request: Request
  ): Promise<
    Request[0] extends WalletSessionMethod
      ? WalletMethodResults[Request[0]]
      : WalletExtensionResult<Request[0]>
  >;
  subscribe(listener: (event: WalletSessionEvent) => void): () => void;
  close(): void;
}
