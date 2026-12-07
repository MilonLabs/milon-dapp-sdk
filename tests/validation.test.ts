import { describe, expect, it } from 'vitest';
import {
  normalizeMessage,
  normalizeSignMessage,
  isValidMethodResult,
  normalizeNonce,
  normalizeTransactionHex,
  normalizeSessionRequest,
  parseWalletSessionInfo,
  validateSessionRequest,
} from '../src/protocol.js';

describe('wallet validation', () => {
  it('requires omitted arguments for account queries', () => {
    expect(() => validateSessionRequest(['GET_ACCOUNT'])).not.toThrow();
    expect(() => validateSessionRequest(['GET_ACCOUNT', {}] as never)).toThrow();
  });
  it('accepts minimal signed transactions and requires a nonempty login nonce', () => {
    expect(isValidMethodResult('SIGN_TRANSACTION', { serializedTransactionHex: 'aa' })).toBe(true);
    expect(isValidMethodResult('SIGN_AND_SUBMIT_TRANSACTION', { txHash: 'abc' })).toBe(false);
    expect(() => normalizeSignMessage({ purpose: 'login', message: 'Hello', nonce: '' })).toThrow();
  });
  it('keeps web methods out of the session and validates optional account names', () => {
    expect(() =>
      validateSessionRequest(['UPDATE_NETWORKS', { networks: ['devnet'] }] as never),
    ).toThrow();
    expect(isValidMethodResult('CONNECT', { address: 'abc' })).toBe(true);
    expect(isValidMethodResult('CONNECT', { address: 'abc', name: 1 })).toBe(false);
    expect(isValidMethodResult('CONNECT', { address: 'abc', label: 'extra' })).toBe(true);
  });
  it('requires on-chain confirmation for direct submission success', () => {
    const accepts = (status: string) =>
      isValidMethodResult('SIGN_AND_SUBMIT_TRANSACTION', { status, txHash: 'abc' });
    expect(accepts('confirmed')).toBe(true);
    expect(accepts('submitted')).toBe(false);
    expect(accepts('confirming')).toBe(false);
    expect(accepts('unknown')).toBe(false);
  });
  it('accepts extra response metadata and rejects conflicting result fields', () => {
    const confirmed = { status: 'confirmed', txHash: 'abc', blockHeight: 3 };
    expect(isValidMethodResult('SIGN_AND_SUBMIT_TRANSACTION', confirmed)).toBe(true);
    expect(isValidMethodResult('SIGN_AND_SUBMIT_TRANSACTION', { ...confirmed, proposalHash: 'ff' })).toBe(false);
    expect(isValidMethodResult('SIGN_TRANSACTION', { serializedTransactionHex: 'aa', label: 'extra' })).toBe(true);
    expect(isValidMethodResult('SIGN_TRANSACTION', { serializedTransactionHex: 'aa', ...confirmed })).toBe(false);
  });
  it('filters future methods and validates an optional network list', () => {
    const snapshot = { network: { name: 'devnet', chainId: '42' }, account: null };
    const parse = (capabilities: unknown) => parseWalletSessionInfo({ ...snapshot, capabilities });
    expect(parse({ methods: ['CONNECT', 'FUTURE'] }).capabilities).toEqual({ methods: ['CONNECT'] });
    expect(() => parse({ methods: [1] })).toThrow();
    expect(() => parse({ methods: [], networks: ['testnet'] })).toThrow();
    expect(() => parse({ methods: [], networks: null })).toThrow();
  });
  it('encodes SDK options once and rejects convenience fields on the wire', () => {
    const tx = { serializedTransactionHex: 'aa' };
    const options = { ...tx, instructionIndexes: [0, 61, 0], includePayer: true };
    expect(normalizeSessionRequest(['SIGN_TRANSACTION', options])).toEqual([
      'SIGN_TRANSACTION', { ...tx, authBit: '0xa000000000000001' },
    ]);
    expect(normalizeSessionRequest(['SIGN_TRANSACTION', tx])).toEqual(['SIGN_TRANSACTION', tx]);
    expect(normalizeSessionRequest(['SIGN_TRANSACTION', { ...tx, includePayer: false }])[1])
      .toEqual({ ...tx, authBit: '0x0' });
    expect(() => validateSessionRequest(['SIGN_TRANSACTION', options])).toThrow();
    expect(() => normalizeSessionRequest(['SIGN_TRANSACTION', { ...tx, extra: true }] as never)).toThrow();
  });
  it('requires the account and 32-byte proposal hash only for a created proposal', () => {
    const valid = {
      status: 'proposed',
      txHash: '123abc',
      accountAddress: '123def',
      proposalHash: 'ab'.repeat(32),
    };
    const accepts = (value: unknown) => isValidMethodResult('SIGN_AND_SUBMIT_TRANSACTION', value);
    expect(accepts(valid)).toBe(true);
    expect(accepts({ ...valid, blockHeight: 3 })).toBe(true);
    expect(accepts({ ...valid, accountAddress: undefined })).toBe(false);
    expect(accepts({ ...valid, accountAddress: '0' })).toBe(false);
    expect(accepts({ ...valid, proposalHash: 'ab' })).toBe(false);
    expect(accepts({ ...valid, proposalHash: '0x' + valid.proposalHash })).toBe(false);
    expect(accepts({ ...valid, status: 'confirmed' })).toBe(false);
  });
  it('normalizes signing inputs at the protocol boundary', () => {
    expect(normalizeMessage('hello')).toBe('hello');
    expect(() => normalizeMessage('')).toThrow('Invalid message.');
    expect(normalizeNonce(undefined)).toBeUndefined();
    expect(normalizeNonce('')).toBe('');
    expect(normalizeNonce('🙂'.repeat(64))).toBe('🙂'.repeat(64));
    expect(() => normalizeNonce('🙂'.repeat(65))).toThrow('Invalid nonce.');
    expect(() => normalizeNonce(123)).toThrow('Invalid nonce.');
    expect(normalizeTransactionHex('0xA0ff')).toBe('a0ff');
    expect(() => normalizeTransactionHex('0x123')).toThrow('Invalid transaction hex.');
  });
});
