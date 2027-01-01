# @sipiteno/n8n-nodes-x402

An n8n community node that calls **HTTP 402 (x402)** paid APIs directly from n8n workflows — handling the 402 challenge, enforcing a hard per-request USD spend cap, signing an EIP-3009 USDC `TransferWithAuthorization` with your n8n-encrypted wallet credential, and retrying once.

Built by [Sipiteno](https://sipiteno.com) so any n8n workflow can pay x402 endpoints natively (including all 1,048+ pay-per-call tools on [sipiteno.com](https://sipiteno.com) and any other x402 v1/v2 seller).

## Features
- **x402 v1 & v2 support:** Parses `PAYMENT-REQUIRED` headers (v2) and JSON `accepts` bodies (v1), sending `PAYMENT-SIGNATURE` or `X-PAYMENT` automatically.
- **Hard spend cap before signing:** Rejects any 402 challenge whose requested amount exceeds `Max Spend Per Request (USD)` before touching the private key.
- **Single-retry guarantee:** Retries the request at most once with the signed authorization — never loops on persistent 402s.
- **Encrypted credential storage:** Your EVM private key lives inside n8n's encrypted credential store (`x402WalletApi`), never hardcoded in workflow JSON.
- **Multi-chain EVM `exact` scheme:** Supports Base Mainnet (`eip155:8453`), Base Sepolia (`eip155:84532`), Celo (`eip155:42220`), BNB Chain (`eip155:56`), Polygon (`eip155:137`), Arbitrum, Optimism, and Ethereum.

## Installation

On self-hosted n8n, go to **Settings → Community Nodes → Install** and enter:

```text
@sipiteno/n8n-nodes-x402
```

Or install it manually:

```bash
cd ~/.n8n/nodes
npm install @sipiteno/n8n-nodes-x402
```

To install from GitHub or build locally:

```bash
git clone https://github.com/Sipi-bot/n8n-nodes-x402.git
cd n8n-nodes-x402
npm install
npm run build
```

To load in a self-hosted n8n instance:
```bash
npm pack
# Inside your ~/.n8n/custom directory:
npm install /path/to/sipiteno-n8n-nodes-x402-0.1.0.tgz
```

## Credentials

Create an **x402 Wallet API** credential in n8n:
1. **EVM Private Key:** Hex private key (`0x...`) for a **dedicated low-balance hot wallet** funded with USDC on Base (never use a treasury or personal wallet).
2. **Max Spend Per Request (USD):** Default `0.10`. Any endpoint asking for more is rejected before signing.
3. **Preferred Network:** `Auto (Prefer Base Mainnet)` or pin a specific chain.

## Example Usage
1. Add the **x402 Pay Request** node to your workflow.
2. Select your **x402 Wallet API** credential.
3. Set **Method** to `GET` and **URL** to an x402 endpoint, e.g.:
   `https://sipiteno.com/api/x402/iban-check?iban=DE89370400440532013000`
4. Run the node. The output contains `statusCode`, `body`, and an `x402` receipt (`paid`, `network`, `payTo`, `amountUsd`, `nonce`, `settlementHeader`).

## Development & Tests

Tests use Hardhat's publicly documented test private key #0 against mocked HTTP 402 servers — no real funds or real wallet keys are ever used.

```bash
npm install
npm test
```

## License
MIT
