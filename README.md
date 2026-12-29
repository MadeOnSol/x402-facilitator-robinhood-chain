# x402 facilitator for Robinhood Chain

A small self-hosted [x402](https://x402.org) facilitator that verifies and settles **USDG** payments on **Robinhood Chain** (`eip155:4663`). Run it next to your own API to accept x402 payments there. It needs no account or API key and calls no service other than the RPC you configure.

USDG moves from the payer to your wallet through a signed EIP-3009 `transferWithAuthorization`. The facilitator broadcasts the transfer and pays the gas. It never holds the payment.

## Run it

Requires Node.js 20.6 or later.

```bash
git clone https://github.com/MadeOnSol/x402-facilitator-robinhood-chain.git
cd x402-facilitator-robinhood-chain
npm ci
cp .env.example .env   # set PAY_TO and RELAYER_KEY_FILE
node --env-file=.env src/server.mjs
```

Use a separate wallet as relayer and keep only a little ETH in it for gas.

## API

| Method | Path | Body | Answer |
|---|---|---|---|
| GET | `/supported` | | supported kinds and signers (x402 v2) |
| POST | `/verify` | `{ x402Version, paymentPayload, paymentRequirements }` | `{ isValid, payer }` or `{ isValid: false, invalidReason }` |
| POST | `/settle` | the same | `{ success, transaction, network, payer }` or `{ success: false, errorReason, transaction }` |
| GET | `/health` | | relayer address, gas balance and RPC state |

Payment requirements for this network:

```json
{
  "scheme": "exact",
  "network": "eip155:4663",
  "asset": "0x5fc5360d0400a0fd4f2af552add042d716f1d168",
  "amount": "20000",
  "payTo": "0xYourWallet",
  "maxTimeoutSeconds": 60,
  "extra": { "name": "Global Dollar", "version": "1" }
}
```

USDG has 6 decimals, so `20000` is 0.02 USDG.

## What it checks

1. Network, asset, recipient, exact amount and validity period
2. The payer's EIP-712 signature
3. That the authorization has not been used
4. That the payer holds enough USDG
5. A simulation of the transfer, so the token contract has the last word

`/settle` repeats these checks before it spends gas.

## Before you put it in production

- The server listens on `127.0.0.1` by default. To listen elsewhere you must set `API_KEY`; callers then send `Authorization: Bearer <key>` to `/verify` and `/settle`. There is no rate limit.
- Payments below `MIN_AMOUNT` (0.02 USDG by default) are refused, so small payments cannot cost more gas than they bring in.
- `PAY_TO` is an allowlist. Without it, anyone who can reach the server could spend your gas.
- When `success` is false but `transaction` is set, the transfer was broadcast. Look up that transaction before you treat the payment as failed.
- Settlements run one at a time inside one process. Do not run two processes with the same relayer wallet.
- Only wallets that sign with a private key (EOAs) are supported, not smart contract wallets.

## Test

```bash
npm test        # no funds, no network
npm run smoke   # reads Robinhood Chain, no funds
```

## License

MIT. Made by [MadeOnSol](https://madeonsol.com). Not affiliated with Robinhood or Paxos, and not audited by a third party.
