import type { WalletRpcError } from './protocol.js';

export class WalletError extends Error {
  readonly code: string;
  readonly details: unknown;

  constructor(error: WalletRpcError) {
    super(error.message);
    this.name = 'WalletError';
    this.code = error.code;
    this.details = error.details;
  }
}
