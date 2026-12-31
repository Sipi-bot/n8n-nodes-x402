import test from "node:test";
import assert from "node:assert/strict";
import { verifyTypedData, type Hex } from "viem";
import { executeX402Request } from "../lib/x402Client";

// Publicly documented Hardhat/Anvil test account #0 — NEVER use a real wallet key in tests.
const TEST_PRIVATE_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const TEST_SIGNER_ADDRESS = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const SELLER_PAYTO = "0x000000000000000000000000000000000000dEaD";

test("non-402 response passes through without signing", async () => {
  let calls = 0;
  const fakeFetch: typeof fetch = async () => {
    calls++;
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const res = await executeX402Request({
    url: "https://example.com/free",
    privateKey: TEST_PRIVATE_KEY,
    maxSpendUsd: 0.05,
    fetchImpl: fakeFetch,
  });

  assert.equal(calls, 1);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true });
  assert.equal(res.x402.paid, false);
});

test("x402 v1 JSON body challenge signs valid EIP-3009 authorization and retries once", async () => {
  let calls = 0;
  let capturedPaymentHeader = "";

  const fakeFetch: typeof fetch = async (_url, init) => {
    calls++;
    const hdrs = (init?.headers || {}) as Record<string, string>;
    if (calls === 1) {
      return new Response(
        JSON.stringify({
          x402Version: 1,
          accepts: [
            {
              scheme: "exact",
              network: "base",
              maxAmountRequired: "10000", // $0.01 USDC
              payTo: SELLER_PAYTO,
              asset: BASE_USDC,
              maxTimeoutSeconds: 300,
              extra: { name: "USD Coin", version: "2" },
            },
          ],
        }),
        { status: 402, headers: { "content-type": "application/json" } }
      );
    }
    capturedPaymentHeader = hdrs["X-PAYMENT"] || "";
    return new Response(JSON.stringify({ valid: true, iban: "DE89370400440532013000" }), {
      status: 200,
      headers: { "content-type": "application/json", "x-payment-response": "settled_tx_123" },
    });
  };

  const res = await executeX402Request({
    url: "https://example.com/api/x402/iban-check",
    privateKey: TEST_PRIVATE_KEY,
    maxSpendUsd: 0.05,
    fetchImpl: fakeFetch,
  });

  assert.equal(calls, 2);
  assert.equal(res.statusCode, 200);
  assert.equal(res.x402.paid, true);
  assert.equal(res.x402.amountUsd, 0.01);
  assert.equal(res.x402.payer, TEST_SIGNER_ADDRESS);
  assert.equal(res.x402.settlementHeader, "settled_tx_123");
  assert.ok(capturedPaymentHeader.length > 20);

  // Verify the EIP-712 signature cryptographically against TEST_SIGNER_ADDRESS
  const decoded = JSON.parse(Buffer.from(capturedPaymentHeader, "base64").toString("utf8"));
  assert.equal(decoded.x402Version, 1);
  assert.equal(decoded.scheme, "exact");
  const auth = decoded.payload.authorization;
  const sigValid = await verifyTypedData({
    address: TEST_SIGNER_ADDRESS,
    domain: {
      name: "USD Coin",
      version: "2",
      chainId: 8453,
      verifyingContract: BASE_USDC,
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
      from: auth.from as Hex,
      to: auth.to as Hex,
      value: BigInt(auth.value),
      validAfter: BigInt(auth.validAfter),
      validBefore: BigInt(auth.validBefore),
      nonce: auth.nonce as Hex,
    },
    signature: decoded.payload.signature as Hex,
  });
  assert.equal(sigValid, true);
});

test("x402 v2 PAYMENT-REQUIRED header sends PAYMENT-SIGNATURE and retries once", async () => {
  let calls = 0;
  let capturedV2Header = "";

  const v2Challenge = Buffer.from(
    JSON.stringify({
      x402Version: 2,
      accepts: [
        {
          scheme: "exact",
          network: "eip155:8453",
          amount: "5000", // $0.005 USDC
          payTo: SELLER_PAYTO,
          asset: BASE_USDC,
          maxTimeoutSeconds: 180,
        },
      ],
    }),
    "utf8"
  ).toString("base64");

  const fakeFetch: typeof fetch = async (_url, init) => {
    calls++;
    const hdrs = (init?.headers || {}) as Record<string, string>;
    if (calls === 1) {
      return new Response("", {
        status: 402,
        headers: { "payment-required": v2Challenge },
      });
    }
    capturedV2Header = hdrs["PAYMENT-SIGNATURE"] || "";
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json", "payment-response": "v2_settled" },
    });
  };

  const res = await executeX402Request({
    url: "https://example.com/v2-endpoint",
    privateKey: TEST_PRIVATE_KEY,
    maxSpendUsd: 0.02,
    fetchImpl: fakeFetch,
  });

  assert.equal(calls, 2);
  assert.equal(res.statusCode, 200);
  assert.equal(res.x402.paid, true);
  assert.equal(res.x402.version, 2);
  assert.equal(res.x402.amountUsd, 0.005);
  assert.ok(capturedV2Header.length > 20);
});

test("spend cap rejects overpriced 402 challenge BEFORE signing or retrying", async () => {
  let calls = 0;
  const fakeFetch: typeof fetch = async () => {
    calls++;
    return new Response(
      JSON.stringify({
        x402Version: 1,
        accepts: [
          {
            scheme: "exact",
            network: "eip155:8453",
            maxAmountRequired: "500000", // $0.50 USDC
            payTo: SELLER_PAYTO,
            asset: BASE_USDC,
          },
        ],
      }),
      { status: 402, headers: { "content-type": "application/json" } }
    );
  };

  await assert.rejects(
    () =>
      executeX402Request({
        url: "https://example.com/expensive",
        privateKey: TEST_PRIVATE_KEY,
        maxSpendUsd: 0.05,
        fetchImpl: fakeFetch,
      }),
    /spend cap/i
  );
  assert.equal(calls, 1);
});

test("persistent 402 on retry fails after exactly one retry", async () => {
  let calls = 0;
  const fakeFetch: typeof fetch = async () => {
    calls++;
    return new Response(
      JSON.stringify({
        x402Version: 1,
        accepts: [
          {
            scheme: "exact",
            network: "eip155:8453",
            maxAmountRequired: "1000",
            payTo: SELLER_PAYTO,
            asset: BASE_USDC,
          },
        ],
      }),
      { status: 402, headers: { "content-type": "application/json" } }
    );
  };

  await assert.rejects(
    () =>
      executeX402Request({
        url: "https://example.com/always-402",
        privateKey: TEST_PRIVATE_KEY,
        maxSpendUsd: 0.05,
        fetchImpl: fakeFetch,
      }),
    /still returned HTTP 402/i
  );
  assert.equal(calls, 2);
});
