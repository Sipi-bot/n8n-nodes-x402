import crypto from "node:crypto";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import type { Hex } from "viem";

export interface X402PaymentOption {
  scheme: string;
  network: string;
  maxAmountRequired?: string;
  amount?: string;
  resource?: string;
  description?: string;
  mimeType?: string;
  payTo: string;
  maxTimeoutSeconds?: number;
  asset: string;
  extra?: {
    name?: string;
    version?: string;
    decimals?: number;
    [key: string]: unknown;
  };
}

export interface X402Challenge {
  x402Version: number;
  accepts: X402PaymentOption[];
  error?: string;
}

export interface X402RequestOptions {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  privateKey: string;
  maxSpendUsd: number;
  preferredNetwork?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface X402PaymentReceipt {
  paid: boolean;
  version?: number;
  network?: string;
  chainId?: number;
  asset?: string;
  payTo?: string;
  payer?: string;
  amountAtomic?: string;
  amountUsd?: number;
  nonce?: string;
  settlementHeader?: string | null;
}

export interface X402RequestResult {
  statusCode: number;
  headers: Record<string, string>;
  body: unknown;
  x402: X402PaymentReceipt;
}

const NETWORK_TO_CHAIN_ID: Record<string, number> = {
  "eip155:8453": 8453,
  "base": 8453,
  "base-mainnet": 8453,
  "eip155:84532": 84532,
  "base-sepolia": 84532,
  "eip155:1": 1,
  "ethereum": 1,
  "eip155:137": 137,
  "polygon": 137,
  "eip155:42161": 42161,
  "arbitrum": 42161,
  "eip155:10": 10,
  "optimism": 10,
  "eip155:56": 56,
  "bsc": 56,
  "eip155:42220": 42220,
  "celo": 42220,
};

const KNOWN_ASSET_META: Record<string, { name: string; version: string; decimals: number }> = {
  // Base Mainnet USDC
  "8453:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913": { name: "USD Coin", version: "2", decimals: 6 },
  // Base Sepolia USDC
  "84532:0x036cbd53842c5426634e7929541ec2318f3dcf7e": { name: "USDC", version: "2", decimals: 6 },
  // Ethereum Mainnet USDC
  "1:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48": { name: "USD Coin", version: "2", decimals: 6 },
  // Polygon USDC
  "137:0x3c499c542cef5e3811e1192ce70d8cc03d5c3359": { name: "USD Coin", version: "2", decimals: 6 },
  // Celo USDC
  "42220:0xceba9300f2b948710d2653dd7b07f33a8b32118c": { name: "USD Coin", version: "2", decimals: 6 },
};

export function resolveChainId(network: string): number | null {
  const norm = String(network || "").trim().toLowerCase();
  if (norm in NETWORK_TO_CHAIN_ID) return NETWORK_TO_CHAIN_ID[norm];
  const m = norm.match(/^eip155:(\d+)$/);
  if (m) return Number(m[1]);
  return null;
}

export function normalizePrivateKey(raw: string): Hex {
  const trimmed = String(raw || "").trim();
  const hex = trimmed.startsWith("0x") ? trimmed : "0x" + trimmed;
  if (!/^0x[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error("Invalid EVM private key: expected 64 hex characters (with or without 0x prefix).");
  }
  return hex as Hex;
}

export function parseChallenge(headers: Record<string, string>, rawBody: string): { challenge: X402Challenge; transport: "v2-header" | "v1-body" } {
  const v2Header = headers["payment-required"];
  if (v2Header) {
    try {
      const decoded = Buffer.from(v2Header, "base64").toString("utf8");
      const parsed = JSON.parse(decoded) as X402Challenge;
      if (parsed && Array.isArray(parsed.accepts) && parsed.accepts.length > 0) {
        return { challenge: { ...parsed, x402Version: parsed.x402Version || 2 }, transport: "v2-header" };
      }
    } catch {
      throw new Error("Malformed PAYMENT-REQUIRED header in 402 response.");
    }
  }
  try {
    const parsed = JSON.parse(rawBody) as X402Challenge;
    if (parsed && Array.isArray(parsed.accepts) && parsed.accepts.length > 0) {
      return { challenge: { ...parsed, x402Version: parsed.x402Version || 1 }, transport: "v1-body" };
    }
  } catch {
    // fall through
  }
  throw new Error("402 response did not contain a valid x402 payment challenge (PAYMENT-REQUIRED header or JSON accepts array).");
}

export function selectOption(accepts: X402PaymentOption[], preferredNetwork?: string): { option: X402PaymentOption; chainId: number } {
  const candidates = accepts
    .map((option) => ({ option, chainId: resolveChainId(option.network) }))
    .filter((c): c is { option: X402PaymentOption; chainId: number } =>
      c.option.scheme === "exact" && c.chainId !== null && Boolean(c.option.payTo) && Boolean(c.option.asset)
    );

  if (candidates.length === 0) {
    throw new Error("No supported EVM 'exact' payment option found in 402 challenge.");
  }

  const pref = String(preferredNetwork || "").trim().toLowerCase();
  if (pref && pref !== "auto") {
    const prefChain = resolveChainId(pref);
    const match = candidates.find(
      (c) => c.option.network.toLowerCase() === pref || (prefChain !== null && c.chainId === prefChain)
    );
    if (!match) {
      throw new Error(`Preferred network "${preferredNetwork}" not offered by 402 challenge (offered: ${candidates.map((c) => c.option.network).join(", ")}).`);
    }
    return match;
  }

  // Prefer Base Mainnet (8453), then Base Sepolia (84532), else first supported EVM option
  return (
    candidates.find((c) => c.chainId === 8453) ||
    candidates.find((c) => c.chainId === 84532) ||
    candidates[0]
  );
}

export function atomicAmountOf(option: X402PaymentOption): bigint {
  const raw = option.maxAmountRequired ?? option.amount;
  if (!raw || !/^\d+$/.test(String(raw))) {
    throw new Error("402 payment option is missing a valid integer amount.");
  }
  return BigInt(raw);
}

export function assetMetaFor(chainId: number, asset: string, extra?: X402PaymentOption["extra"]): { name: string; version: string; decimals: number } {
  const key = `${chainId}:${asset.toLowerCase()}`;
  const known = KNOWN_ASSET_META[key];
  return {
    name: String(extra?.name || known?.name || "USD Coin"),
    version: String(extra?.version || known?.version || "2"),
    decimals: typeof extra?.decimals === "number" ? extra.decimals : (known?.decimals ?? 6),
  };
}

export async function signEip3009Authorization(params: {
  account: PrivateKeyAccount;
  chainId: number;
  option: X402PaymentOption;
  amountAtomic: bigint;
  nowSec?: number;
  nonce?: Hex;
}): Promise<{
  signature: Hex;
  authorization: {
    from: Hex;
    to: Hex;
    value: string;
    validAfter: string;
    validBefore: string;
    nonce: Hex;
  };
}> {
  const { account, chainId, option, amountAtomic } = params;
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const timeout = Math.max(30, Number(option.maxTimeoutSeconds || 300));
  const validAfter = BigInt(Math.max(0, nowSec - 60));
  const validBefore = BigInt(nowSec + timeout);
  const nonce: Hex = params.nonce ?? (`0x${crypto.randomBytes(32).toString("hex")}` as Hex);
  const meta = assetMetaFor(chainId, option.asset, option.extra);

  const signature = await account.signTypedData({
    domain: {
      name: meta.name,
      version: meta.version,
      chainId,
      verifyingContract: option.asset as Hex,
    },
    types: {
      TransferWithAuthorization: [
        { name: "from", type: "address" },
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" },
        { name: "validBefore", type: "uint256" },
        { name: "nonce", type: "bytes32" },
      ],
    },
    primaryType: "TransferWithAuthorization",
    message: {
      from: account.address,
      to: option.payTo as Hex,
      value: amountAtomic,
      validAfter,
      validBefore,
      nonce,
    },
  });

  return {
    signature,
    authorization: {
      from: account.address,
      to: option.payTo as Hex,
      value: amountAtomic.toString(),
      validAfter: validAfter.toString(),
      validBefore: validBefore.toString(),
      nonce,
    },
  };
}

function headersToObject(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((v, k) => {
    out[k.toLowerCase()] = v;
  });
  return out;
}

function parseResponseBody(raw: string, contentType: string): unknown {
  if (!raw) return null;
  if (contentType.includes("application/json") || raw.trim().startsWith("{") || raw.trim().startsWith("[")) {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  return raw;
}

export async function executeX402Request(opts: X402RequestOptions): Promise<X402RequestResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const method = (opts.method || "GET").toUpperCase();
  const baseHeaders: Record<string, string> = { ...(opts.headers || {}) };
  const timeoutMs = opts.timeoutMs ?? 30_000;

  if (!Number.isFinite(opts.maxSpendUsd) || opts.maxSpendUsd <= 0) {
    throw new Error("maxSpendUsd must be a positive number.");
  }

  const doFetch = async (extraHeaders: Record<string, string> = {}) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(opts.url, {
        method,
        headers: { ...baseHeaders, ...extraHeaders },
        body: ["GET", "HEAD"].includes(method) ? undefined : opts.body,
        signal: controller.signal,
      });
      const text = await res.text();
      const hdrs = headersToObject(res.headers);
      return { status: res.status, headers: hdrs, text };
    } finally {
      clearTimeout(timer);
    }
  };

  // Step 1: Initial request
  const first = await doFetch();
  if (first.status !== 402) {
    return {
      statusCode: first.status,
      headers: first.headers,
      body: parseResponseBody(first.text, first.headers["content-type"] || ""),
      x402: { paid: false },
    };
  }

  // Step 2: Parse 402 challenge & enforce spend cap BEFORE signing
  const { challenge, transport } = parseChallenge(first.headers, first.text);
  const { option, chainId } = selectOption(challenge.accepts, opts.preferredNetwork);
  const amountAtomic = atomicAmountOf(option);
  const meta = assetMetaFor(chainId, option.asset, option.extra);
  const amountUsd = Number(amountAtomic) / Math.pow(10, meta.decimals);

  if (amountUsd > opts.maxSpendUsd) {
    throw new Error(
      `x402 payment rejected by spend cap: endpoint requested $${amountUsd.toFixed(6)} (${amountAtomic.toString()} atomic units on ${option.network}), exceeding maxSpendUsd ($${opts.maxSpendUsd.toFixed(6)}).`
    );
  }

  // Step 3: Sign EIP-3009 authorization with user-supplied credential key
  const account = privateKeyToAccount(normalizePrivateKey(opts.privateKey));
  const { signature, authorization } = await signEip3009Authorization({
    account,
    chainId,
    option,
    amountAtomic,
  });

  const paymentPayload = {
    x402Version: challenge.x402Version,
    scheme: option.scheme,
    network: option.network,
    payload: {
      signature,
      authorization,
    },
  };
  const encodedPayment = Buffer.from(JSON.stringify(paymentPayload), "utf8").toString("base64");
  const paymentHeaderName = transport === "v2-header" || challenge.x402Version >= 2 ? "PAYMENT-SIGNATURE" : "X-PAYMENT";

  // Step 4: Retry ONCE with signed payment header
  const second = await doFetch({ [paymentHeaderName]: encodedPayment });
  if (second.status === 402) {
    throw new Error(
      `x402 payment retry still returned HTTP 402 (no second retry attempted). Body: ${second.text.slice(0, 300)}`
    );
  }

  return {
    statusCode: second.status,
    headers: second.headers,
    body: parseResponseBody(second.text, second.headers["content-type"] || ""),
    x402: {
      paid: second.status >= 200 && second.status < 300,
      version: challenge.x402Version,
      network: option.network,
      chainId,
      asset: option.asset,
      payTo: option.payTo,
      payer: account.address,
      amountAtomic: amountAtomic.toString(),
      amountUsd,
      nonce: authorization.nonce,
      settlementHeader: second.headers["payment-response"] || second.headers["x-payment-response"] || null,
    },
  };
}
