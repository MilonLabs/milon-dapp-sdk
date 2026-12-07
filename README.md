# Milon DApp SDK v1

`@milonlabs/milon-dapp-sdk` implements the Milon DApp protocol, wallet discovery, and sessions for web wallets, native apps, and other compatible wallets.

## Connect a DApp

This example uses the official web wallet. If the host app already announces its wallet, install only the core SDK. Once the packages are published, install them with pnpm.

```sh
pnpm add @milonlabs/milon-dapp-sdk@1 @milonlabs/milon-wallet-sdk@1
```

```ts
import '@milonlabs/milon-wallet-sdk';
import { MilonDAppProvider } from '@milonlabs/milon-dapp-sdk';

const sdk = new MilonDAppProvider({
  app: { title: 'Example DApp' },
  networks: ['devnet'],
});

const unsubscribe = sdk.subscribeWallets(renderWalletOptions);

async function onWalletSelected(walletId: string) {
  const wallet = sdk.selectWallet(walletId);
  wallet.subscribe(event => {
    if (event.type === 'ACCOUNT_CHANGED') renderAccount(event.account);
    if (event.type === 'SESSION_CLOSED') clearWalletState();
  });
  const { network, capabilities } = await wallet.init();
  renderNetwork(network, capabilities);
  return wallet.request('CONNECT');
}
```

`subscribeWallets` delivers the initial list and subsequent changes. Once the user selects a wallet, use the same session for account queries, signatures, and transaction submissions. Call `wallet.close()` to end the session or `wallet.request('DISCONNECT')` to revoke access. On page unload, call `unsubscribe()` and `sdk.destroy()`.

A null account clears authorization while the session stays open. The supported network list is optional. Read the active chain from `network`.

Network filters are optional. Supply `chainIds` as decimal strings to restrict signing to specific chains. Check `sdk.supportsNetwork(network)` on initialization and on `NETWORK_CHANGED`. A mismatch leaves the session available for a wallet-supported network switch.

This revision keeps v1. Upgrade all peers together. Read the optional account name with an address fallback. Signing returns `serializedTransactionHex`. Submission returns `txHash` and a status. Both success results require on-chain confirmation. `confirmed` reports successful execution of the original transaction. For `proposed`, the hash identifies proposal creation. Query the vote using `accountAddress` and `proposalHash` and track execution separately. Never automatically resend after an uncertain outcome.

## Integrate a wallet

Publish a connector with `announceWallet(connector)`. The `@milonlabs/milon-wallet-sdk` package supplies the web connector. Native apps can use `createTransportWalletConnector({ id, name, open })` to implement `WalletTransport` over their own channel. The wallet opens a session when selected and handles authorization, confirmation, and signing.

Use `@milonlabs/milon-dapp-sdk/protocol` for wire types and validation. The provider encodes SDK signing options as `authBit` before passing requests to connectors. Connectors used directly can call `normalizeSessionRequest` before sending. Adapters can use `@milonlabs/milon-dapp-sdk/rpc` to track requests.

[DApp protocol](./docs/dapp-protocol.md) · [Milon Wallet SDK](https://github.com/MilonLabs/milon-wallet-sdk)

Wallet runtimes can use `import type` from `@milonlabs/milon-dapp-sdk/protocol` to consume the [shared types](./src/protocol.ts). Upgrade web clients, native apps, and wallet runtimes to v1 together.

## Public entry points

| Entry point | Audience | Exports |
| --- | --- | --- |
| `@milonlabs/milon-dapp-sdk` | DApps and wallet integrations | Provider, discovery, connectors, sessions, `WalletSessionEvent`, `WalletError`, and domain types |
| `@milonlabs/milon-dapp-sdk/protocol` | Protocol implementers | Message types, constants, normalization, and validation |
| `@milonlabs/milon-dapp-sdk/rpc` | Transport implementers | `WalletRpcClient` and configuration types |

`WalletSessionMethod` covers core methods available through `session.request()`. `WalletRpcMethod` also includes the `INIT` handshake. Platform adapters can augment `WalletExtensionParams`, `WalletExtensionResults`, and `WalletExtensionEvents` on `@milonlabs/milon-dapp-sdk` to type platform-specific extensions through the same `session.request()` and `session.subscribe()` APIs, and advertise supported extension methods in `capabilities.extensions`. Subscribers receive a `WalletSessionEvent`. The transport carries a `WalletEventMessage`. The SDK emits `SESSION_CLOSED` locally.

Local links resolve protocol types from source. Published packages ship `dist` with TypeScript declarations. SDK export names are independent of v1 wire fields and target values.

## Development

Use the local directory name `milon-dapp-sdk` so the web connector and wallet can resolve their linked dependency.

```sh
git clone https://github.com/MilonLabs/milon-dapp-sdk.git milon-dapp-sdk
cd milon-dapp-sdk
```

```sh
pnpm install
pnpm check
pnpm test
```
