# Milon DApp protocol v1

The wire protocol and browser wallet discovery use version `1`.

[Shared TypeScript contract](../src/protocol.ts) · [Integration example](../README.md)

## Discovery and selection

Create a `MilonDAppProvider({ app, networks?, chainIds?, wallets? })`. Use `getWallets()` for a snapshot or `subscribeWallets(listener)` for the initial list and subsequent changes. `selectWallet(id)` creates a session and closes the previous one. `destroy()` removes discovery listeners and closes the active session.

## Browser wallet discovery

A wallet-controlled injected script or host bridge calls `announceWallet(connector)` in the DApp page context. The connector exposes only `{ id, name, icon?, createSession }`. Choose a stable, publisher-scoped lowercase ID of 1–128 characters. Start with a letter or digit. Subsequent characters may also include dots, underscores, and hyphens. The trimmed wallet name must contain 1–100 characters.

Dispatch discovery events on the current `window`.

| Event | Sender | `CustomEvent.detail` |
| --- | --- | --- |
| `milon:request-wallets` | SDK | `{ version: 1 }` |
| `milon:announce-wallet` | Wallet | `{ version: 1, wallet: WalletConnector }` |
| `milon:withdraw-wallet` | Wallet | The exact same `detail` object used for the announcement |

The SDK subscribes before requesting announcements. Wallets announce on registration and respond to later requests, so either side can load first. The SDK deduplicates by `id`. Explicit configuration takes precedence. Otherwise, the first announcement wins. The cleanup function returned by `announceWallet()` withdraws that announcement and stops responding. If the wallet is selected, the SDK closes its session and rejects pending requests.

Announcements provide discovery and display metadata. Publishers supply the name and ID. The adapter verifies both parties when establishing a session. The SDK calls `createSession()` only after the DApp calls `selectWallet(id)` in response to the user's choice. Separate pages and native apps need an injected script or host bridge to announce in the DApp page context.

### Native wallet integration

Publish a native wallet with `announceWallet(createTransportWalletConnector({ id, name, open }))`. On selection, the SDK calls `open()`. The returned `WalletTransport` owns that session.

- `send(message)` sends a request. An optional promise reports delivery success or failure. The wallet returns the method result in a separate response.
- `subscribe(onMessage, onClose)` forwards verified session responses and events to `onMessage`, calls `onClose` on disconnection, and returns an unsubscribe function.
- `close()` releases the session. Switching wallets or destroying the SDK ends pending requests. The native app manages any confirmation prompts it has received.

Native wallets implement the shared `INIT` handshake, methods, responses, and events. The adapter handles app launch, identity verification, and return delivery. DApps use the same `session.request()` API for web and native wallets.

## Session lifecycle

- `session.init()` returns the initial snapshot. Subscribe before reading it. The first method call waits for initialization. Concurrent calls share one handshake. Use results and events for subsequent updates.
- `session.request(method, ...args)` accepts the session methods listed below. Advertise only implemented methods in capabilities. Omit `INIT`.
- `session.subscribe(listener)` delivers application events and returns an unsubscribe function. The adapter handles transport fields.
- `session.close()` is idempotent. It releases the channel and ends outstanding requests. Wallet authorization persists. To revoke access, request `DISCONNECT` first.
- Initialization failure, `NOT_INITIALIZED`, channel closure, withdrawal, wallet replacement, or provider destruction ends the session. Ignore late messages. Select a wallet again to start a new session. The SDK never replays requests automatically or imposes a common approval timeout.
- Emit one local `SESSION_CLOSED` notification on closure. A submitted transaction may still settle on its original chain. Disconnection alone never justifies resubmission.

## Message format

Every message includes `channel: 'milon-wallet'`, `version: 1`, and `target`. The target identifies the receiving role. Requests go to `wallet`. Responses and events go to `dapp`. Ignore messages addressed to any other target. Adapters verify the peer and isolate sessions.

| kind | target | Other fields |
| --- | --- | --- |
| request | `wallet` | `requestId`, `method`, and `params` when required |
| response | `dapp` | `requestId` and exactly one of `result` or `error` |
| event | `dapp` | `event`, `data` |

Each `requestId` is a string of 1–128 characters, unique within the session. Echo it unchanged. Return `DUPLICATE_REQUEST` for an ID already accepted. Accept `INIT` once per session. Reject session methods until initialization completes. For methods without arguments, omit `params`. Both `{}` and `null` are invalid.

## Initialization and networks

The shared `INIT` request carries only `app: { title, icon? }`. The trimmed title must contain 1–100 characters. The optional icon must be an HTTPS URL. The wallet selects its network and reports the actual chain. Emit `NETWORK_CHANGED` whenever the name or chain ID changes.

DApps may configure nonempty lists of network names (`mainnet`, `testnet`, `devnet`, `custom`) and decimal `chainIds` on the provider. Both filters apply when supplied. Use `sdk.supportsNetwork(network)` on initialization and network changes. A mismatch blocks message and transaction signing with `NETWORK_MISMATCH`. The session stays open so the user can change networks. A wallet can optionally support `SWITCH_NETWORK`. Check the returned chain ID even if the name matches.

Provider filters stay in the DApp. Configure wallet-specific startup preferences directly on the relevant connector. Shared RPC has no method to change a wallet's allowed networks.

`INIT` does not request account authorization. This example shows a wallet with query and connection methods only.

```json
{
  "network": { "name": "devnet", "chainId": "900000001" },
  "account": null,
  "capabilities": {
    "methods": ["GET_ACCOUNT", "CONNECT", "DISCONNECT"],
    "networks": ["devnet"]
  }
}
```

`chainId` identifies the actual chain as a decimal string. An authorized account exposes `address` and optionally `name`. Otherwise `account` is `null`. Capabilities describe wallet support. List supported methods in `capabilities.methods`. The SDK ignores unfamiliar method names. The optional `capabilities.networks` lists supported networks and includes the current network when present. Omission leaves supported networks unspecified. The optional `capabilities.extensions` lists platform-specific extension methods (such as web window or theme controls) callable via `session.request()`. Always use `network` for the current chain. Keep adapter configuration and wallet-specific errors in the adapter specification.

## Session methods

| Method | params | Success result |
| --- | --- | --- |
| GET_ACCOUNT | Omit | Authorized account or `null` |
| GET_PUBLIC_KEYS | Omit | Authorized account's `{ curve, publicKeyHex }[]`, deduplicated by curve and key in wallet order |
| CONNECT | Omit | Account approved by the user. An existing grant may satisfy the request immediately. |
| DISCONNECT | Omit | `{ disconnected: true }`. Revokes access. Repeated calls succeed. |
| SWITCH_NETWORK | `{ network: WalletNetworkName }` | `{ network: { name, chainId } }` |
| SIGN_MESSAGE | `{ purpose, message, nonce? }` | SignMessageResult |
| SIGN_TRANSACTION | SignTransactionParams | SignTransactionResult |
| SIGN_AND_SUBMIT_TRANSACTION | SignTransactionParams | SignAndSubmitTransactionResult |

The wallet uses the verified DApp identity for authorization, confirmation, and signing. DApps cannot select internal account or signer indexes. `GET_PUBLIC_KEYS` and signing require active authorization. Mnemonics, private keys, passwords, and local account management stay in the wallet.

## Events

| Wire event and data | Value delivered by `session.subscribe` |
| --- | --- |
| ACCOUNT_CHANGED with an account or `null` | `{ type: 'ACCOUNT_CHANGED', account }` |
| NETWORK_CHANGED with `{ network }` | `{ type: 'NETWORK_CHANGED', network }` including the actual `chainId` |
| Local session closure | `{ type: 'SESSION_CLOSED', reason }` |

Emit `ACCOUNT_CHANGED(null)` when the user disconnects, the account is removed, or authorization is revoked. Keep the session available for a new connection. Session closure reasons use error codes. Explicit closure uses `SESSION_CLOSED`.

## Errors

`WalletError` carries a nonempty string `code`, a readable `message`, and optional `details`. Branch on `code`. Implementations choose the wording and may extend the standard codes in the shared contract. Use `WALLET_BUSY` for a busy wallet, `UNSUPPORTED_CAPABILITY` when the SDK detects an unavailable method, and `TRANSPORT_ERROR` for channel failures.

Ignore messages outside this session. A response from the correct channel with a matching header and request ID must settle the request. Preserve unknown error codes and details. Ignore unfamiliar response fields. Validate known fields and reject contradictory results, unknown transaction statuses and malformed responses with `INVALID_RESPONSE`. Reject unknown request parameters.

## Message signing

`SIGN_MESSAGE` requires a `purpose` (`'message'` or `'login'`) to indicate the signing intent:

- `'message'`: General-purpose message signing. `nonce` is optional (may be omitted or empty).
- `'login'`: Authentication challenge signing. `nonce` is required and must contain at least one non-whitespace character.

`purpose` controls `nonce` validation and the wallet's confirmation prompt; it is **not** encoded into `fullMessage`. For login flows, include the sign-in intent directly in `message` so both the user and server can verify it from the signed text.

- `message`: 1–4,096 UTF-8 bytes.
- `nonce`: up to 256 UTF-8 bytes when provided.
- `network`: uses the active network name in `fullMessage`.

To separate DApps and distinguish messages from transactions, the wallet constructs an ASCII-safe `fullMessage` with Base64URL segments.

```text
milon.wallet.message.v1.<origin64>.<network64>.<nonce64>.<message64>
```

Encode `origin`, `network`, `nonce`, and `message` individually as UTF-8 and then as unpadded Base64URL. Join the fixed prefix `milon.wallet.message.v1` and the four fields with dots. For a missing or empty nonce, leave `nonce64` empty and preserve both separators. Preserve the original whitespace, line endings, and Unicode representation of `message`.

The wallet signs the UTF-8 bytes of the entire `fullMessage` and returns it unchanged. The returned `nonce` is always a string. The SDK forwards the purpose, message, and supplied nonce. Verify the returned `fullMessage` directly. Reconstructing it through JSON serialization can change the signed bytes.

### Login challenges and verification

For each login, the server issues an unpredictable, nonempty, single-use nonce, preferably with at least 128 bits of randomness. Store it with the original message, expected origin, network, expiry, and login context. When the wallet account is the login identity, bind the expected account address too. State the login intent in the challenge message.

The server verifies the proof in order.

1. Find an unused, unexpired challenge for this login context. Determine the expected origin from trusted server configuration. Browsers use the adapter-verified serialized origin, including scheme, host, and nondefault port. Native adapters supply a verified DApp identifier that must match the server's expectation.
2. Check the fixed prefix and four unpadded Base64URL fields of `fullMessage`. Compare each decoded UTF-8 field with the challenge's origin, network, nonce, and message. Check that the returned `message` and `nonce` match the signed text. If a network name such as `custom` can identify multiple chains, include the configured chain identifier in the challenge message and check authorization on that chain.
3. Parse the key and signature according to `curve`. Verify the exact UTF-8 bytes of the returned `fullMessage`. Both values use hex without a `0x` prefix. Check lengths and algorithms against the table.
4. Match `address` to the expected account. Use trusted account state to check that `curve + publicKeyHex` satisfies its login policy. For implicit accounts, derive the address under the chain rules. For configured signers, check active grants on the expected chain. A single signer can authenticate a multisignature account only if its login policy allows it.
5. Once all checks pass, atomically consume the still-valid challenge before creating a session. At most one concurrent submission may succeed.

| Curve | Key / signature length | Signing and verification |
| --- | --- | --- |
| `ed25519` | 32 / 64 bytes | Ed25519 over the message bytes |
| `secp256k1` | 33 / 65 bytes | Compressed key. Verify the compact low-S ECDSA signature `r ‖ s` over the 32-byte BLAKE3 digest of the message. The final byte is the recovery ID plus 27. |
| `bls12381` | 48 / 96 bytes | Key in G1, signature in G2, suite `BLS_SIG_BLS12381G2_XMD:SHA-256_SSWU_RO_NUL_` |
| `fn_dsa512` | 897 / 666 bytes | FN-DSA-512 with empty context and raw message mode `ID_RAW` |

### `SIGN_TRANSACTION`

```ts
export interface SignTransactionParams {
  serializedTransactionHex: string
  authBit?: string
  publicKeyHex?: string
}

export interface SignTransactionResult {
  serializedTransactionHex: string
}
```

- Optional `authBit` encodes a 64-bit authorization bitmap as a decimal or `0x` hex string. Bits 0–61 select instructions, bit 62 authorizes voting, and bit 63 authorizes the payer and gas.
- Omit `authBit` to authorize all instructions and the payer. Wallets validate the bitmap against the decoded transaction.
- SDK callers can supply `instructionIndexes` (0–61) and `includePayer`. The SDK encodes the listed instructions and sets bit 63 only for `includePayer: true`. Explicit `authBit` takes precedence. Only the bitmap crosses the wire. Custom connectors can use `normalizeSessionRequest` before sending.
- Omit `publicKeyHex` to let the wallet select available signers. When supplied, the wallet must use the matching local signer for the current account or return an error.
- DApps must omit `sigBit`, owner, account ID, local signer ID, and signer slot. The wallet derives `sigBit` from the signer.
- The wallet decodes the transaction, requests confirmation, and adds the local signature.
- This method leaves submission to the caller.
- Return only the signed transaction hex. A partial signature can be collected this way. Never substitute a proposal for a sign-only request.

### `SIGN_AND_SUBMIT_TRANSACTION`

```ts
export type SignAndSubmitTransactionParams = SignTransactionParams

export type SignAndSubmitTransactionResult =
  | { status: 'confirmed'; txHash: string }
  | { status: 'proposed'; txHash: string; accountAddress: string; proposalHash: string }
```

Both success results require on-chain confirmation. Keep the request pending while waiting for confirmation. When the available authorization is sufficient, submit the original transaction and return `confirmed` with its Base58 hash only after successful execution.

When more approvals are needed, a wallet may offer to create a multisig proposal. Preserve the intended instructions and authorization. Show the proposal, fees and deferred execution to the user and obtain explicit approval before submitting it. If the wallet cannot represent the request safely, return `SIGNING_NOT_AVAILABLE`. Declining returns `USER_REJECTED`. No additional DApp parameter is required.

Return `proposed` only after creation succeeds on-chain. The same result applies to a standalone VoteInit supplied by the caller. The fields identify the proposal on the original chain.

| Field | Meaning |
| --- | --- |
| `txHash` | Base58 hash of the creation transaction |
| `accountAddress` | Base58 address of the account requiring approval |
| `proposalHash` | 32-byte proposal hash in hexadecimal without a prefix |

Query GetVote using the account address and proposal hash. Keep the creation hash to distinguish repeated proposals. Readiness means enough votes have been collected. Only a successful execution receipt proves the business transaction completed. A missing vote alone cannot establish success. The session request ends on proposal creation.

If broadcast may have occurred and the final outcome remains uncertain, keep tracking the original transaction. If the wallet stops waiting, return `SUBMISSION_UNKNOWN` with `details.txHash` whenever the hash is known. A timeout or closed channel can also leave the outcome unknown. Never automatically resubmit. Use `SUBMIT_FAILED` for a known submission or execution failure.

## Transaction hex rules

Both signing methods use the wire fields defined under `SIGN_TRANSACTION`. Reject SDK convenience fields on the wire.

DApps must omit the following wallet-controlled fields.

- accountId
- network, networks, or chainId
- transactionCodec
- localSignerId
- signerIndex
- sigBit
- Display summaries such as amount, symbol, to, or transactionLabel

### Wallet responsibilities

Bind approval to the verified DApp, active grant, account, authorization scope and actual chain. Decode the complete transaction and reject malformed, trailing or unsupported data. Postcard transaction bytes omit the chain ID. Use the active chain as the signing context.

Show the decoded operations, signing account and authorization scope. Obtain approval before signing. Decline if the wallet cannot reliably identify or present the requested authorization.

- For signing alone, simulation is optional. Offline and partial signing may use trusted local decoding. Disclose unavailable or failed estimates.
- For signing and submission, verify executability on the original chain using trusted simulation or an equivalent check. Decline if the check fails. When proposing, verify the creation transaction and show the deferred operations separately.

## Invalidation of pending requests

Bind each interactive request to its session, verified DApp identity, actual network, and chain. Also bind `SIGN_MESSAGE`, `SIGN_TRANSACTION`, and `SIGN_AND_SUBMIT_TRANSACTION` to the current account and grant. After approval, recheck the context before granting access or signing. Check validity again before delivering a signature or attempting the first broadcast.

| Change during confirmation | Handling of the original request |
| --- | --- |
| Connected account replaced or removed, or grant revoked | End affected signing requests with `NOT_CONNECTED`. Explicit `DISCONNECT` also cancels any pending `CONNECT` for that DApp. |
| Network or underlying chain changes, including a new `chainId` under the same name | End affected interactive requests with `NETWORK_MISMATCH`. |
| User explicitly declines or cancels | Return `USER_REJECTED`. |
| Channel closes, wallet withdraws, or DApp replaces the wallet or destroys the session | The SDK ends pending requests and ignores late messages. When the wallet learns of closure, it invalidates requests still awaiting approval. |

When the account, grant, or network changes, update state and invalidate affected requests first. Emit the corresponding events next, then return request errors. Adapters must preserve this order within the session. On loss of authorization, send `ACCOUNT_CHANGED(null)` once. Restoring the original account or network still requires a fresh request.

Never sign or broadcast an invalidated request in a new context. Discard undelivered signatures. If the transaction has already entered the broadcast channel, track it on its original chain under the original submission rules. Revocation, dismissal, and disconnection cannot establish that a broadcast was canceled and must never trigger resubmission. If the channel remains available, settle the request with the original transaction result.

On reconnect, wait for the new session's `INIT`. Use its account and network as the initial snapshot and consume updates from that session only. Discard earlier events and responses.

## Acceptance cases

### Login verification

This fixed Ed25519 vector uses public test data. Assume a valid challenge and a server configured for this origin, network, and implicit account. Use this nonce only for the fixture. Decode the JSON escapes before comparing the message bytes.

```json
{
  "origin": "https://example.com",
  "network": "devnet",
  "nonce": "AAECAwQFBgcICQoLDA0ODw",
  "message": "Sign in\n\u767b\u5f55",
  "fullMessage": "milon.wallet.message.v1.aHR0cHM6Ly9leGFtcGxlLmNvbQ.ZGV2bmV0.QUFFQ0F3UUZCZ2NJQ1FvTERBME9Edw.U2lnbiBpbgrnmbvlvZU",
  "address": "3pHqrfVpw4ziiWZ2S6graADk8sXu",
  "curve": "ed25519",
  "publicKeyHex": "03a107bff3ce10be1d70dd18e74bc09967e4d6309ba50d5f1ddc8664125531b8",
  "signatureHex": "3ba0cea553bf8db83596689434da154c6389768b2b227d4b2cf8cd3a9469f10768f530f8841cb396dbb981b94239c61c8b78e118a869b21218eb0b8cf51c9b01"
}
```

| Scenario | Expected outcome |
| --- | --- |
| First login with the fixed vector | Verify the exact signed text, preserving the newline and Chinese characters. Check the derived address, consume the challenge, and create a session. |
| Two concurrent submissions of the same valid proof | Only one consumes the challenge and creates a session. |
| Missing, empty, expired, or unrelated nonce | Reject login without creating a session. |
| Origin, network, or message differs from the challenge | Reject login even if the signature verifies. |
| Replaced signature or curve inconsistent with the key and signature encoding | Reject login. |
| Address mismatch or signer lacks the authority required by account policy | Reject login. |

### Pending requests

| Scenario | Expected outcome |
| --- | --- |
| Chain changes during `CONNECT` | Emit `NETWORK_CHANGED`, then reject with `NETWORK_MISMATCH`. Grant no access. |
| Connected account changes during login approval | Emit the new `ACCOUNT_CHANGED`, then reject with `NOT_CONNECTED`. Return no signature. |
| Account removed or grant revoked during transaction approval | Update authorization, emit events, then return `NOT_CONNECTED`. Skip signing and broadcast. |
| Actual chain changes and changes back during approval | Return `NETWORK_MISMATCH`. Later approval cannot revive the request. |
| Account changes after approval but before first broadcast | Discard the undelivered signature and skip broadcast. |
| Network changes or channel closes after broadcast | Track only the original transaction on its original chain. Never sign or broadcast again. |
| Explicit `DISCONNECT` during the first `CONNECT` | Disconnection succeeds idempotently. Invalidate the connection request so later approval cannot grant access. |
| Late message from a replaced wallet | Ignore it. Use the new session's `INIT` snapshot. |
