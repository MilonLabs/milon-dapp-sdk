import { describe, expect, it } from 'vitest';

import {
  isWalletEventMessage,
  isWalletResponseMessage,
  type WalletEventMessage,
  type WalletResponseMessage,
} from '../src/protocol.js';

const successResponse: WalletResponseMessage = {
  channel: 'milon-wallet',
  version: 1,
  target: 'dapp',
  kind: 'response',
  requestId: 'request-1',
  result: { address: '0x1' },
};

const errorResponse: WalletResponseMessage = {
  channel: 'milon-wallet',
  version: 1,
  target: 'dapp',
  kind: 'response',
  requestId: 'request-2',
  error: {
    code: 'USER_REJECTED',
    message: 'User rejected the request.',
  },
};

const submitFailureResponse: WalletResponseMessage = {
  channel: 'milon-wallet',
  version: 1,
  target: 'dapp',
  kind: 'response',
  requestId: 'request-3',
  error: {
    code: 'SUBMIT_FAILED',
    message: 'Transaction submission failed.',
    details: {
      source: 'jssdk',
      code: 6,
      message: 'Account not found.',
    },
  },
};

const accountChangedEvent: WalletEventMessage = {
  channel: 'milon-wallet',
  version: 1,
  target: 'dapp',
  kind: 'event',
  event: 'ACCOUNT_CHANGED',
  data: { address: '0x1', name: 'Primary' },
};

describe('wallet protocol guards', () => {
  it('accepts result xor error responses', () => {
    expect(isWalletResponseMessage(successResponse)).toBe(true);
    expect(isWalletResponseMessage(errorResponse)).toBe(true);
    expect(isWalletResponseMessage(submitFailureResponse)).toBe(true);
    expect(isWalletResponseMessage({ ...successResponse, error: errorResponse.error })).toBe(false);
  });

  it('rejects malformed responses', () => {
    expect(isWalletResponseMessage({ ...successResponse, channel: 'attacker' })).toBe(false);
    expect(isWalletResponseMessage({ ...successResponse, version: 2 })).toBe(false);
    expect(isWalletResponseMessage({ ...successResponse, kind: 'event' })).toBe(false);
    expect(isWalletResponseMessage({ ...successResponse, requestId: '' })).toBe(false);
    expect(isWalletResponseMessage({ ...successResponse, target: 'wallet' })).toBe(false);
    expect(
      isWalletResponseMessage({
        ...submitFailureResponse,
        error: {
          code: 'FUTURE_ERROR',
          message: 'Error',
          details: { source: 'other' },
        },
      }),
    ).toBe(true);
  });

  it('accepts protocol events and rejects malformed ones', () => {
    expect(isWalletEventMessage(accountChangedEvent)).toBe(true);
    expect(isWalletEventMessage({ ...accountChangedEvent, target: 'wallet' })).toBe(false);
    expect(isWalletEventMessage({ ...accountChangedEvent, event: 'OPEN', data: {} })).toBe(false);
    expect(isWalletEventMessage({ ...accountChangedEvent, event: 'UNKNOWN' })).toBe(false);
    expect(isWalletEventMessage({ ...accountChangedEvent, data: undefined })).toBe(false);
    expect(isWalletEventMessage({ ...accountChangedEvent, data: { address: '0x1' } })).toBe(true);
    expect(
      isWalletEventMessage({
        ...accountChangedEvent,
        event: 'NETWORK_CHANGED',
        data: { network: 'unknown' },
      }),
    ).toBe(false);
    expect(
      isWalletEventMessage({
        ...accountChangedEvent,
        event: 'DISCONNECTED',
        data: { reason: 'account_removed' },
      }),
    ).toBe(false);
  });
});
