# Milon DApp SDK

`@milonlabs/milon-dapp-sdk` implements the Milon DApp protocol, wallet discovery, and unified sessions for web wallets, native apps, and other compatible wallets.

## Installation

Install the core DApp SDK. Add `@milonlabs/milon-wallet-sdk` to support Milon Web Wallet in browsers (omit it if your host environment already announces its own wallet).

```sh
pnpm add @milonlabs/milon-dapp-sdk @milonlabs/milon-wallet-sdk
```

## Connect a DApp

```ts
import '@milonlabs/milon-wallet-sdk';
import { MilonDAppProvider } from '@milonlabs/milon-dapp-sdk';

const sdk = new MilonDAppProvider({
  app: { title: 'Example DApp' },
  networks: ['devnet'],
});

const unsubscribe = sdk.subscribeWallets(renderWalletOptions);

async function onWalletSelected(walletId: string) {
  const session = sdk.selectWallet(walletId);
  session.subscribe((event) => {
    if (event.type === 'ACCOUNT_CHANGED') renderAccount(event.account);
    if (event.type === 'NETWORK_CHANGED') renderNetwork(event.network);
    if (event.type === 'SESSION_CLOSED') clearWalletState();
  });

  const { network, capabilities } = await session.init();
  renderNetwork(network, capabilities);
  return session.request('CONNECT');
}
```

- `subscribeWallets` delivers the current wallet list and subsequent updates.
- Once a wallet is selected, reuse the returned `session` for account queries, signing, and transaction submission.
- Call `session.request('DISCONNECT')` to revoke authorization, or `session.close()` to end the session without revoking access.
- Call `unsubscribe()` and `sdk.destroy()` on page unload.
- Optional `networks` and `chainIds` (decimal strings) filter signing locally. Check `sdk.supportsNetwork(network)` after initialization and on `NETWORK_CHANGED`.

## Session methods

Call `session.request(method, params?)` on an active session.

| Method | Parameters | Returns | Purpose |
| --- | --- | --- | --- |
| `GET_ACCOUNT` | Omit | `ConnectedAccount \| null` | Read the currently authorized account, or `null` if disconnected. |
| `GET_PUBLIC_KEYS` | Omit | `PublicKeyInfo[]` | Read the connected account's public keys (`{ curve, publicKeyHex }[]`). |
| `CONNECT` | Omit | `ConnectedAccount` | Request account authorization from the user. |
| `DISCONNECT` | Omit | `{ disconnected: true }` | Revoke authorization for the current DApp. |
| `SWITCH_NETWORK` | `{ network }` | `{ network: WalletNetwork }` | Ask the wallet to switch networks (check `capabilities.methods`). |
| `SIGN_MESSAGE` | `SignMessageParams` | `SignMessageResult` | Sign a general message or login challenge. |
| `SIGN_TRANSACTION` | `SignTransactionParams` | `SignTransactionResult` | Sign a serialized transaction without submitting it. |
| `SIGN_AND_SUBMIT_TRANSACTION` | `SignTransactionParams` | `SignAndSubmitTransactionResult` | Sign, submit, and wait for on-chain confirmation or proposal creation. |

## Message signing and login

`SIGN_MESSAGE` requires `purpose` (`'message'` for general signing or `'login'` for authentication). `purpose` controls `nonce` validation and the wallet's confirmation prompt; it is **not** encoded into `fullMessage`.

- `purpose: 'message'`: `nonce` is optional (may be omitted or empty).
- `purpose: 'login'`: `nonce` is required and must be a non-empty, non-whitespace string (issued by your server as a single-use challenge). Include the sign-in intent directly in `message`.

```ts
// General message signing
const signed = await session.request('SIGN_MESSAGE', {
  purpose: 'message',
  message: 'Hello from Example DApp',
});

// Login challenge signing
const loginProof = await session.request('SIGN_MESSAGE', {
  purpose: 'login',
  message: 'Sign in to Example DApp',
  nonce: serverChallengeNonce,
});
```

On the server, verify the signature against the exact UTF-8 bytes of `fullMessage`, validate the encoded origin, network, nonce, and message, and consume the challenge once. See [Message signing](./docs/dapp-protocol.md#message-signing) for the `fullMessage` format and verification steps.

## Transaction signing and submission

Pass the serialized transaction as a non-empty, even-length hex string (optional `0x` prefix). You may optionally pass `authBit`, `instructionIndexes` (`0`–`61`), `includePayer`, or `publicKeyHex`.

```ts
// Sign only
const { serializedTransactionHex } = await session.request('SIGN_TRANSACTION', {
  serializedTransactionHex: txHex,
});

// Sign and submit
const result = await session.request('SIGN_AND_SUBMIT_TRANSACTION', {
  serializedTransactionHex: txHex,
});

if (result.status === 'confirmed') {
  console.log('Confirmed tx:', result.txHash);
} else {
  // Multisig proposal created on-chain; track votes and execution separately.
  console.log('Proposal created:', result.accountAddress, result.proposalHash, result.txHash);
}
```

Both `confirmed` and `proposed` require on-chain confirmation. Never automatically resubmit after an uncertain outcome (`SUBMISSION_UNKNOWN` or channel closure).

## Events

Subscribe to session updates with `session.subscribe(listener)`:

| Event `type` | Payload | Meaning |
| --- | --- | --- |
| `ACCOUNT_CHANGED` | `{ account: ConnectedAccount \| null }` | Active account changed, or authorization was revoked (`null`). Session remains open. |
| `NETWORK_CHANGED` | `{ network: WalletNetwork }` | Active network or `chainId` changed. |
| `SESSION_CLOSED` | `{ reason: string }` | Session ended locally or remotely; select a wallet again to reconnect. |

## Error handling

Protocol and wallet errors are thrown as `WalletError`. Branch on `error.code` (such as `USER_REJECTED`, `NOT_CONNECTED`, `WALLET_LOCKED`, `NETWORK_MISMATCH`, `INVALID_TRANSACTION`, `SUBMIT_FAILED`, `SUBMISSION_UNKNOWN`).

```ts
import { WalletError } from '@milonlabs/milon-dapp-sdk';

try {
  await session.request('CONNECT');
} catch (error) {
  if (error instanceof WalletError && error.code === 'USER_REJECTED') {
    return null;
  }
  throw error;
}
```

## Integrate a wallet

Publish a connector with `announceWallet(connector)`. `@milonlabs/milon-wallet-sdk` provides the web wallet connector. Native apps and browser extensions can use `createTransportWalletConnector({ id, name, open })` to implement `WalletTransport` over their own channel.

- Use `@milonlabs/milon-dapp-sdk/protocol` for wire types, normalization (`normalizeSessionRequest`), and validation.
- Use `@milonlabs/milon-dapp-sdk/rpc` (`WalletRpcClient`) to correlate requests and responses over a transport.
- Platform adapters can augment `WalletExtensionParams`, `WalletExtensionResults`, and `WalletExtensionEvents` on `@milonlabs/milon-dapp-sdk` to type platform-specific extensions through `session.request()` and `session.subscribe()`, and advertise them in `capabilities.extensions`.

[DApp protocol](./docs/dapp-protocol.md) · [Shared TypeScript contract](./src/protocol.ts) · [Milon Wallet SDK](https://github.com/MilonLabs/milon-wallet-sdk)

## Public entry points

| Entry point | Audience | Exports |
| --- | --- | --- |
| `@milonlabs/milon-dapp-sdk` | DApps and wallet integrations | `MilonDAppProvider`, discovery, connectors, sessions, `WalletSessionEvent`, `WalletError`, and domain types |
| `@milonlabs/milon-dapp-sdk/protocol` | Protocol implementers | Message types, constants, normalization, and validation |
| `@milonlabs/milon-dapp-sdk/rpc` | Transport implementers | `WalletRpcClient` and configuration types |

## Development

```sh
git clone https://github.com/MilonLabs/milon-dapp-sdk.git
cd milon-dapp-sdk
pnpm install
pnpm check
pnpm test
pnpm build
```

This package uses the [Apache License 2.0](./LICENSE).
