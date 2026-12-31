import type { ICredentialType, INodeProperties } from "n8n-workflow";

export class X402WalletApi implements ICredentialType {
  name = "x402WalletApi";
  displayName = "x402 Wallet API";
  documentationUrl = "https://github.com/Sipi-bot/n8n-nodes-x402#credentials";
  properties: INodeProperties[] = [
    {
      displayName: "EVM Private Key",
      name: "privateKey",
      type: "string",
      typeOptions: { password: true },
      default: "",
      required: true,
      description: "Hex-encoded private key (0x...) of a dedicated low-balance hot wallet funded with USDC on Base (or another supported EVM chain). Stored encrypted by n8n.",
    },
    {
      displayName: "Max Spend Per Request (USD)",
      name: "maxSpendUsd",
      type: "number",
      default: 0.1,
      typeOptions: { minValue: 0.0001, numberPrecision: 6 },
      required: true,
      description: "Hard ceiling per HTTP 402 request. Any challenge requesting more than this amount is rejected before signing.",
    },
    {
      displayName: "Preferred Network",
      name: "preferredNetwork",
      type: "options",
      default: "auto",
      options: [
        { name: "Auto (Prefer Base Mainnet)", value: "auto" },
        { name: "Base Mainnet (eip155:8453)", value: "eip155:8453" },
        { name: "Base Sepolia (eip155:84532)", value: "eip155:84532" },
        { name: "Celo (eip155:42220)", value: "eip155:42220" },
        { name: "BNB Chain (eip155:56)", value: "eip155:56" },
        { name: "Polygon (eip155:137)", value: "eip155:137" },
      ],
      description: "Network to select when an endpoint offers multiple x402 payment rails.",
    },
  ];
}
