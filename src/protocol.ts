import { isRecord, isConnectedAccount, isWalletNetwork } from './validation.js';

export { WALLET_SESSION_METHODS, type WalletWireRequest } from './wallet-session.js';
export {
  validateSessionRequest,
  normalizeSessionRequest,
  normalizeNetworks,
  parseWalletSessionInfo,
  normalizeSignMessage,
  normalizeAuthBit,
  normalizePublicKeyHex,
  normalizeSignTransactionOptions,
  normalizeMessage,
  normalizeNonce,
  normalizeTransactionHex,
  isNetworkName,
  isValidMethodResult,
  isWalletTransactionResult,
} from './validation.js';

export const WALLET_CHANNEL = 'milon-wallet' as const;
export const WALLET_PROTOCOL_VERSION = 1 as const;
export const DAPP_MESSAGE_TARGET = 'dapp' as const;
export const WALLET_MESSAGE_TARGET = 'wallet' as const;

export type WalletNetworkName = 'mainnet' | 'testnet' | 'devnet' | 'custom';
export interface WalletNetwork {
  name: WalletNetworkName;
  chainId: string;
}

export type WalletCurve = 'ed25519' | 'secp256k1' | 'bls12381' | 'fn_dsa512';

export interface WalletInitParams {
  app: {
    title: string;
    icon?: string;
  };
}

export interface ConnectedAccount {
  address: string;
  name?: string;
}

export interface PublicKeyInfo {
  curve: WalletCurve;
  publicKeyHex: string;
}

export type WalletSessionMethod = Exclude<keyof WalletMethodParams, 'INIT'>;

export interface WalletCapabilities {
  methods: WalletSessionMethod[];
  networks?: WalletNetworkName[];
  extensions?: string[];
}

export interface WalletSessionInfo {
  network: WalletNetwork;
  account: ConnectedAccount | null;
  capabilities: WalletCapabilities;
}

export interface DisconnectResult {
  disconnected: true;
}

export interface SwitchNetworkParams {
  network: WalletNetworkName;
}

export interface SwitchNetworkResult {
  network: WalletNetwork;
}

export type SignMessageParams =
  | { purpose: 'message'; message: string; nonce?: string }
  | { purpose: 'login'; message: string; nonce: string };

export interface SignMessageResult {
  address: string;
  curve: WalletCurve;
  publicKeyHex: string;
  signatureHex: string;
  message: string;
  nonce: string;
  fullMessage: string;
}

export interface SignTransactionParams {
  serializedTransactionHex: string;
  authBit?: string;
  publicKeyHex?: string;
}

// Convenience fields are converted to authBit before a request reaches the wallet.
export interface SignTransactionOptions {
  authBit?: string;
  instructionIndexes?: number[];
  includePayer?: boolean;
  publicKeyHex?: string;
}

export interface SignTransactionResult {
  serializedTransactionHex: string;
}

export type SignAndSubmitTransactionParams = SignTransactionParams;

export type SignAndSubmitTransactionResult =
  | { status: 'confirmed'; txHash: string }
  | { status: 'proposed'; txHash: string; accountAddress: string; proposalHash: string };

export interface WalletMethodParams {
  INIT: WalletInitParams;
  GET_ACCOUNT: never;
  GET_PUBLIC_KEYS: never;
  CONNECT: never;
  DISCONNECT: never;
  SWITCH_NETWORK: SwitchNetworkParams;
  SIGN_MESSAGE: SignMessageParams;
  SIGN_TRANSACTION: SignTransactionParams;
  SIGN_AND_SUBMIT_TRANSACTION: SignAndSubmitTransactionParams;
}

export interface WalletMethodResults {
  INIT: WalletSessionInfo;
  GET_ACCOUNT: ConnectedAccount | null;
  GET_PUBLIC_KEYS: PublicKeyInfo[];
  CONNECT: ConnectedAccount;
  DISCONNECT: DisconnectResult;
  SWITCH_NETWORK: SwitchNetworkResult;
  SIGN_MESSAGE: SignMessageResult;
  SIGN_TRANSACTION: SignTransactionResult;
  SIGN_AND_SUBMIT_TRANSACTION: SignAndSubmitTransactionResult;
}

export type WalletRpcMethod = keyof WalletMethodParams;

export type CoreWalletProtocol = {
  params: WalletMethodParams;
  results: WalletMethodResults;
  event: WalletEventMessage;
};

export type WalletEventName = keyof WalletEventData;

export interface WalletEventData {
  ACCOUNT_CHANGED: ConnectedAccount | null;
  NETWORK_CHANGED: {
    network: WalletNetwork;
  };

}

export type WalletRpcErrorCode =
  | 'WALLET_BUSY'
  | 'SESSION_CLOSED'
  | 'TRANSPORT_ERROR'
  | 'INVALID_RESPONSE'
  | 'UNSUPPORTED_CAPABILITY'
  | 'INVALID_REQUEST'
  | 'INVALID_PARAMS'
  | 'UNSUPPORTED_METHOD'
  | 'UNSUPPORTED_VERSION'
  | 'NOT_INITIALIZED'
  | 'DUPLICATE_REQUEST'
  | 'UNSUPPORTED_NETWORK'
  | 'NOT_CONNECTED'
  | 'ACCOUNT_NOT_FOUND'
  | 'WALLET_LOCKED'
  | 'USER_REJECTED'
  | 'INVALID_MESSAGE'
  | 'INVALID_TRANSACTION'
  | 'TRANSACTION_NETWORK_MISMATCH'
  | 'SIGNING_NOT_AVAILABLE'
  | 'SIMULATION_FAILED'
  | 'SUBMIT_FAILED'
  | 'INTERNAL_ERROR'
  | 'NETWORK_MISMATCH'
  | 'SUBMISSION_UNKNOWN';

export interface WalletRpcError {
  code: string;
  message: string;
  details?: unknown;
}

export type WalletRequestArgs<Params, Method extends keyof Params> = Method extends keyof Params
  ? [Params[Method]] extends [never]
    ? []
    : [params: Params[Method]]
  : never;

export type WalletRequestMessageFor<
  Params,
  Method extends keyof Params & string = keyof Params & string,
> = {
  [Name in Method]: {
    channel: typeof WALLET_CHANNEL;
    version: typeof WALLET_PROTOCOL_VERSION;
    target: typeof WALLET_MESSAGE_TARGET;
    kind: 'request';
    requestId: string;
    method: Name;
  } & ([Params[Name]] extends [never] ? { params?: never } : { params: Params[Name] });
}[Method];

export type WalletRequestMessage<Method extends WalletRpcMethod = WalletRpcMethod> =
  WalletRequestMessageFor<WalletMethodParams, Method>;

export type WalletResponseMessage =
  | {
      channel: typeof WALLET_CHANNEL;
      version: typeof WALLET_PROTOCOL_VERSION;
      target: typeof DAPP_MESSAGE_TARGET;
      kind: 'response';
      requestId: string;
      result: unknown;
      error?: never;
    }
  | {
      channel: typeof WALLET_CHANNEL;
      version: typeof WALLET_PROTOCOL_VERSION;
      target: typeof DAPP_MESSAGE_TARGET;
      kind: 'response';
      requestId: string;
      result?: never;
      error: WalletRpcError;
    };

export interface WalletEventEnvelope {
  channel: typeof WALLET_CHANNEL;
  version: typeof WALLET_PROTOCOL_VERSION;
  target: typeof DAPP_MESSAGE_TARGET;
  kind: 'event';
  event: string;
  data: unknown;
}

export type WalletEventMessageFor<
  Events,
  Name extends keyof Events & string = keyof Events & string,
> = {
  [Event in Name]: WalletEventEnvelope & { event: Event; data: Events[Event] };
}[Name];

export type WalletEventMessage<Name extends WalletEventName = WalletEventName> =
  WalletEventMessageFor<WalletEventData, Name>;

export function isWalletEventEnvelope(value: unknown): value is WalletEventEnvelope {
  return (
    isProtocolEnvelope(value, 'event', DAPP_MESSAGE_TARGET) &&
    typeof value.event === 'string' &&
    'data' in value
  );
}

export function isWalletResponseEnvelope(
  value: unknown,
): value is Record<string, unknown> & { requestId: string } {
  return isProtocolEnvelope(value, 'response', DAPP_MESSAGE_TARGET) && hasNonEmptyRequestId(value);
}

export function isWalletResponseMessage(value: unknown): value is WalletResponseMessage {
  if (!isWalletResponseEnvelope(value)) {
    return false;
  }

  const hasResult = 'result' in value;
  const hasError = 'error' in value;
  return hasResult !== hasError && (!hasError || isWalletRpcError(value.error));
}

export function isWalletEventMessage(value: unknown): value is WalletEventMessage {
  if (!isWalletEventEnvelope(value)) return false;

  switch (value.event) {
    case 'ACCOUNT_CHANGED':
      return value.data === null || isConnectedAccount(value.data);
    case 'NETWORK_CHANGED':
      return isRecord(value.data) && isWalletNetwork(value.data.network);
    default:
      return false;
  }
}

function isWalletRpcError(value: unknown): value is WalletRpcError {
  return (
    isRecord(value) &&
    typeof value.code === 'string' &&
    value.code.length > 0 &&
    typeof value.message === 'string'
  );
}

function isProtocolEnvelope(
  value: unknown,
  kind: 'response' | 'event',
  target: typeof DAPP_MESSAGE_TARGET,
): value is Record<string, unknown> {
  return (
    isRecord(value) &&
    value.channel === WALLET_CHANNEL &&
    value.version === WALLET_PROTOCOL_VERSION &&
    value.target === target &&
    value.kind === kind
  );
}

function hasNonEmptyRequestId(value: Record<string, unknown>): boolean {
  return (
    typeof value.requestId === 'string' &&
    value.requestId.length > 0 &&
    value.requestId.length <= 128
  );
}
