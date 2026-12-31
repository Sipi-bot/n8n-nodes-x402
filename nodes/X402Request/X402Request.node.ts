import type {
  IExecuteFunctions,
  INodeExecutionData,
  INodeType,
  INodeTypeDescription,
} from "n8n-workflow";
import { NodeOperationError } from "n8n-workflow";
import { executeX402Request } from "../../lib/x402Client";

export class X402Request implements INodeType {
  description: INodeTypeDescription = {
    displayName: "x402 Pay Request",
    name: "x402Request",
    group: ["transform"],
    version: 1,
    subtitle: '={{$parameter["method"] + " " + $parameter["url"]}}',
    description: "Send an HTTP request and automatically pay HTTP 402 (x402) challenges once using your n8n x402 Wallet credential",
    defaults: {
      name: "x402 Pay Request",
    },
    inputs: ["main"],
    outputs: ["main"],
    credentials: [
      {
        name: "x402WalletApi",
        required: true,
      },
    ],
    properties: [
      {
        displayName: "Method",
        name: "method",
        type: "options",
        default: "GET",
        options: [
          { name: "GET", value: "GET" },
          { name: "POST", value: "POST" },
          { name: "PUT", value: "PUT" },
          { name: "PATCH", value: "PATCH" },
          { name: "DELETE", value: "DELETE" },
        ],
      },
      {
        displayName: "URL",
        name: "url",
        type: "string",
        default: "",
        required: true,
        placeholder: "https://sipiteno.com/api/x402/iban-check?iban=DE89370400440532013000",
        description: "The x402-enabled endpoint URL to call.",
      },
      {
        displayName: "JSON Body",
        name: "body",
        type: "string",
        default: "",
        displayOptions: {
          show: {
            method: ["POST", "PUT", "PATCH"],
          },
        },
        description: "Optional request body (JSON string).",
      },
      {
        displayName: "Headers",
        name: "headers",
        type: "fixedCollection",
        typeOptions: { multipleValues: true },
        default: {},
        options: [
          {
            name: "header",
            displayName: "Header",
            values: [
              { displayName: "Name", name: "name", type: "string", default: "" },
              { displayName: "Value", name: "value", type: "string", default: "" },
            ],
          },
        ],
      },
      {
        displayName: "Max Spend Override (USD)",
        name: "maxSpendUsdOverride",
        type: "number",
        default: 0,
        typeOptions: { minValue: 0, numberPrecision: 6 },
        description: "If > 0, overrides the credential's Max Spend Per Request ceiling for this node.",
      },
      {
        displayName: "Timeout (ms)",
        name: "timeoutMs",
        type: "number",
        default: 30000,
        typeOptions: { minValue: 1000, maxValue: 120000 },
      },
    ],
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const items = this.getInputData();
    const creds = await this.getCredentials("x402WalletApi");
    const privateKey = String(creds.privateKey || "");
    const defaultMaxSpend = Number(creds.maxSpendUsd || 0.1);
    const preferredNetwork = String(creds.preferredNetwork || "auto");

    const results: INodeExecutionData[] = [];

    for (let i = 0; i < items.length; i++) {
      try {
        const method = this.getNodeParameter("method", i) as string;
        const url = this.getNodeParameter("url", i) as string;
        const body = ["POST", "PUT", "PATCH"].includes(method)
          ? (this.getNodeParameter("body", i, "") as string)
          : undefined;
        const maxSpendOverride = this.getNodeParameter("maxSpendUsdOverride", i, 0) as number;
        const timeoutMs = this.getNodeParameter("timeoutMs", i, 30000) as number;
        const headerCollection = this.getNodeParameter("headers", i, {}) as {
          header?: Array<{ name: string; value: string }>;
        };

        const headers: Record<string, string> = {};
        if (body) headers["Content-Type"] = "application/json";
        for (const h of headerCollection.header || []) {
          if (h.name) headers[h.name] = h.value;
        }

        const result = await executeX402Request({
          url,
          method,
          headers,
          body: body || undefined,
          privateKey,
          maxSpendUsd: maxSpendOverride > 0 ? maxSpendOverride : defaultMaxSpend,
          preferredNetwork,
          timeoutMs,
        });

        results.push({
          json: {
            statusCode: result.statusCode,
            body: result.body as any,
            x402: result.x402 as any,
          },
          pairedItem: { item: i },
        });
      } catch (error) {
        if (this.continueOnFail()) {
          results.push({
            json: { error: error instanceof Error ? error.message : String(error) },
            pairedItem: { item: i },
          });
          continue;
        }
        throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
      }
    }

    return [results];
  }
}
