import type {
  WalletNetworkName,
  WalletNetwork,
  ConnectedAccount,
  PublicKeyInfo,
  WalletSessionInfo,
  SignMessageParams,
  SignTransactionParams,
  WalletRpcMethod,
} from './protocol.js';
import { WalletError } from './wallet-error.js';
import { WALLET_SESSION_METHODS, type WalletSessionRequest, type WalletWireRequest } from './wallet-session.js';

export function validateSessionRequest(args: WalletWireRequest): void {
  const [method, params] = args;
  if (
    (method === 'SIGN_TRANSACTION' || method === 'SIGN_AND_SUBMIT_TRANSACTION') &&
    isRecord(params) && ('instructionIndexes' in params || 'includePayer' in params)
  ) {
    throw new WalletError({ code: 'INVALID_PARAMS', message: 'Expected authBit on the wire.' });
  }
  normalizeSessionRequest(args);
}

export function normalizeSessionRequest(args: WalletSessionRequest): WalletWireRequest {
  const [method, params] = args;
  if (!(WALLET_SESSION_METHODS as readonly string[]).includes(method)) {
    throw new WalletError({ code: 'UNSUPPORTED_METHOD', message: 'Unsupported wallet method.' });
  }
  const invalid = () =>
    new WalletError({ code: 'INVALID_PARAMS', message: 'Invalid request parameters.' });
  if (
    method === 'CONNECT' ||
    method === 'DISCONNECT' ||
    method === 'GET_ACCOUNT' ||
    method === 'GET_PUBLIC_KEYS'
  ) {
    if (args.length !== 1) throw invalid();
    return args as WalletWireRequest;
  }
  if (args.length !== 2 || !params || typeof params !== 'object') throw invalid();
  try {
    switch (method) {
      case 'SWITCH_NETWORK':
        if (Object.keys(params).length !== 1 || !isNetworkName(params.network)) throw invalid();
        return args as WalletWireRequest;
      case 'SIGN_MESSAGE':
        normalizeSignMessage(params);
        return args as WalletWireRequest;
      case 'SIGN_TRANSACTION':
      case 'SIGN_AND_SUBMIT_TRANSACTION': {
        if (!isRecord(params)) throw invalid();
        const { serializedTransactionHex, ...options } = params;
        return [method, {
          serializedTransactionHex: normalizeTransactionHex(serializedTransactionHex),
          ...normalizeSignTransactionOptions(options),
        }];
      }
      default:
        throw new WalletError({ code: 'UNSUPPORTED_METHOD', message: 'Unsupported wallet method.' });
    }
  } catch (error) {
    if (error instanceof TypeError)
      throw new WalletError({ code: 'INVALID_PARAMS', message: error.message });
    throw error;
  }
}

export function normalizeNetworks(value: unknown): WalletNetworkName[] {
  if (!Array.isArray(value) || !value.length || ![...value].every(isNetworkName)) {
    throw new TypeError('Expected a non-empty networks array.');
  }
  return [...new Set(value)] as WalletNetworkName[];
}

export function isWalletNetwork(value: unknown): value is WalletNetwork {
  return (
    isRecord(value) &&
    isNetworkName(value.name) &&
    typeof value.chainId === 'string' &&
    /^(0|[1-9]\d*)$/.test(value.chainId)
  );
}

export function parseWalletSessionInfo(value: unknown): WalletSessionInfo {
  if (
    !isRecord(value) ||
    !isWalletNetwork(value.network) ||
    (value.account !== null && !isConnectedAccount(value.account)) ||
    !isRecord(value.capabilities)
  ) {
    throw new TypeError('Invalid wallet initialization response.');
  }
  const { methods, networks, extensions } = value.capabilities;
  if (
    !Array.isArray(methods) ||
    ![...methods].every((m) => typeof m === 'string' && m.trim().length > 0) ||
    (networks !== undefined &&
      (!Array.isArray(networks) || ![...networks].every(isNetworkName) ||
        !networks.includes(value.network.name))) ||
    (extensions !== undefined &&
      (!Array.isArray(extensions) ||
        ![...extensions].every((ext) => typeof ext === 'string' && ext.trim().length > 0)))
  ) {
    throw new TypeError('Invalid wallet capabilities.');
  }
  const knownMethods = methods.filter((method) => WALLET_SESSION_METHODS.includes(method));
  return {
    network: value.network,
    account: value.account,
    capabilities: {
      methods: knownMethods,
      ...(networks === undefined ? {} : { networks }),
      ...(extensions === undefined ? {} : { extensions: [...new Set(extensions)] }),
    },
  };
}

export function normalizeSignMessage(value: unknown): SignMessageParams {
  if (
    !isRecord(value) ||
    Object.keys(value).some((k) => !['message', 'nonce', 'purpose'].includes(k))
  ) {
    throw new TypeError('Invalid message parameters.');
  }
  const message = normalizeMessage(value.message);
  const nonce = normalizeNonce(value.nonce);
  if ('nonce' in value && nonce === undefined) throw new TypeError('Invalid nonce.');
  if (value.purpose === 'login' && nonce?.trim()) return { purpose: 'login', message, nonce };
  if (value.purpose !== 'message') throw new TypeError('Invalid message purpose or login nonce.');
  return { purpose: 'message', message, ...(nonce === undefined ? {} : { nonce }) };
}

export function normalizeAuthBit(value: unknown): string {
  if (typeof value !== 'string' || !/^(?:0x[0-9a-f]+|[0-9]+)$/i.test(value)) {
    throw new TypeError('Invalid authBit.');
  }

  let authBit: bigint;
  try {
    authBit = BigInt(value);
  } catch {
    throw new TypeError('Invalid authBit.');
  }
  if (authBit < 0n || authBit > 0xffff_ffff_ffff_ffffn) {
    throw new TypeError('Invalid authBit.');
  }

  return value.startsWith('0x') || value.startsWith('0X')
    ? `0x${value.slice(2).toLowerCase()}`
    : value;
}

export function normalizePublicKeyHex(value: unknown): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new TypeError('Invalid public key hex.');
  }

  const publicKeyHex = value.startsWith('0x') || value.startsWith('0X') ? value.slice(2) : value;
  if (
    publicKeyHex.length === 0 ||
    publicKeyHex.length % 2 !== 0 ||
    !/^[0-9a-f]+$/i.test(publicKeyHex)
  ) {
    throw new TypeError('Invalid public key hex.');
  }
  return publicKeyHex.toLowerCase();
}

export function normalizeSignTransactionOptions(
  value: unknown,
): Omit<SignTransactionParams, 'serializedTransactionHex'> {
  if (value === undefined) {
    return {};
  }
  if (!isRecord(value) || Object.keys(value).some(
    (key) => !['authBit', 'instructionIndexes', 'includePayer', 'publicKeyHex'].includes(key),
  )) {
    throw new TypeError('Invalid transaction signing options.');
  }

  let authBit = value.authBit === undefined ? undefined : normalizeAuthBit(value.authBit);
  const instructionIndexes = value.instructionIndexes;
  if (
    instructionIndexes !== undefined &&
    (!Array.isArray(instructionIndexes) ||
      [...instructionIndexes].some(
        (index) =>
          typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= 62,
      ))
  ) {
    throw new TypeError('Invalid instruction indexes.');
  }

  const includePayer = value.includePayer;
  if (includePayer !== undefined && typeof includePayer !== 'boolean') {
    throw new TypeError('Invalid includePayer.');
  }

  if (authBit === undefined && (instructionIndexes !== undefined || includePayer !== undefined)) {
    let bits = includePayer ? 1n << 63n : 0n;
    for (const index of instructionIndexes ?? []) bits |= 1n << BigInt(index);
    authBit = '0x' + bits.toString(16);
  }
  const publicKeyHex = normalizePublicKeyHex(value.publicKeyHex);
  return {
    ...(authBit === undefined ? {} : { authBit }),
    ...(publicKeyHex === undefined ? {} : { publicKeyHex }),
  };
}

export function normalizeMessage(value: unknown): string {
  if (typeof value !== 'string') {
    throw new TypeError('Invalid message.');
  }

  const byteLength = new TextEncoder().encode(value).byteLength;
  if (byteLength === 0 || byteLength > 4_096) {
    throw new TypeError('Invalid message.');
  }
  return value;
}

export function normalizeNonce(value: unknown): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new TypeError('Invalid nonce.');
  }

  const byteLength = new TextEncoder().encode(value).byteLength;
  if (byteLength > 256) {
    throw new TypeError('Invalid nonce.');
  }
  return value;
}

export function normalizeTransactionHex(value: unknown): string {
  if (typeof value !== 'string') {
    throw new TypeError('Invalid transaction hex.');
  }

  const normalizedValue = value.startsWith('0x') || value.startsWith('0X') ? value.slice(2) : value;
  if (
    normalizedValue.length === 0 ||
    normalizedValue.length % 2 !== 0 ||
    !/^[0-9a-fA-F]+$/.test(normalizedValue)
  ) {
    throw new TypeError('Invalid transaction hex.');
  }
  return normalizedValue.toLowerCase();
}

export function isValidMethodResult(method: WalletRpcMethod, value: unknown): boolean {
  switch (method) {
    case 'GET_ACCOUNT':
      return value === null || isConnectedAccount(value);
    case 'CONNECT':
      return isConnectedAccount(value);
    case 'GET_PUBLIC_KEYS':
      return Array.isArray(value) && [...value].every(isPublicKeyInfo);
    case 'DISCONNECT':
      return isRecord(value) && value.disconnected === true;
    case 'SWITCH_NETWORK':
      return isRecord(value) && isWalletNetwork(value.network);
    case 'SIGN_MESSAGE':
      return (
        isPublicKeyInfo(value) &&
        typeof value.address === 'string' &&
        typeof value.signatureHex === 'string' &&
        /^(?:[\da-f]{2})+$/i.test(value.signatureHex) &&
        typeof value.message === 'string' &&
        typeof value.nonce === 'string' &&
        typeof value.fullMessage === 'string'
      );
    case 'INIT':
      try {
        parseWalletSessionInfo(value);
        return true;
      } catch {
        return false;
      }
    case 'SIGN_TRANSACTION':
    case 'SIGN_AND_SUBMIT_TRANSACTION':
      return isWalletTransactionResult(method, value);
  }
}

function isPublicKeyInfo(value: unknown): value is Record<string, unknown> & PublicKeyInfo {
  return (
    isRecord(value) &&
    (value.curve === 'ed25519' ||
      value.curve === 'secp256k1' ||
      value.curve === 'bls12381' ||
      value.curve === 'fn_dsa512') &&
    typeof value.publicKeyHex === 'string' &&
    /^(?:[\da-f]{2})+$/i.test(value.publicKeyHex)
  );
}

export function isWalletTransactionResult(
  method: 'SIGN_TRANSACTION' | 'SIGN_AND_SUBMIT_TRANSACTION',
  value: unknown,
): boolean {
  if (!isRecord(value)) return false;

  if (method === 'SIGN_TRANSACTION') {
    return (
      !('status' in value || 'txHash' in value || 'accountAddress' in value || 'proposalHash' in value) &&
      typeof value.serializedTransactionHex === 'string' &&
      /^(?:[\da-f]{2})+$/i.test(value.serializedTransactionHex)
    );
  }
  if ('serializedTransactionHex' in value || !isBase58(value.txHash)) return false;
  if (value.status === 'proposed') {
    return (
      isBase58(value.accountAddress) &&
      typeof value.proposalHash === 'string' &&
      /^[\da-f]{64}$/i.test(value.proposalHash)
    );
  }
  return value.status === 'confirmed' && !('accountAddress' in value || 'proposalHash' in value);
}

function isBase58(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9A-HJ-NP-Za-km-z]+$/.test(value);
}

export function isConnectedAccount(value: unknown): value is ConnectedAccount {
  return (
    isRecord(value) &&
    typeof value.address === 'string' &&
    value.address.trim().length > 0 &&
    (!('name' in value) || typeof value.name === 'string')
  );
}

export function isNetworkName(value: unknown): value is WalletNetworkName {
  return value === 'mainnet' || value === 'testnet' || value === 'devnet' || value === 'custom';
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
