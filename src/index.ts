import { createAgentApp, paymentsFromEnv } from "@lucid-dreams/agent-kit";
import { createPublicClient, erc20Abi, formatUnits, http, isAddress, parseAbiItem } from "viem";
import { z } from "zod";

type RuntimeEnv = Record<string, string | undefined>;
type ChainName = keyof typeof chains;

const chains = {
  ethereum: {
    chainId: 1,
    rpcUrl: "https://ethereum.publicnode.com",
    rpcEnv: "ETHEREUM_RPC_URL",
  },
  base: {
    chainId: 8453,
    rpcUrl: "https://base-rpc.publicnode.com",
    rpcEnv: "BASE_RPC_URL",
  },
  polygon: {
    chainId: 137,
    rpcUrl: "https://polygon-bor-rpc.publicnode.com",
    rpcEnv: "POLYGON_RPC_URL",
  },
  arbitrum: {
    chainId: 42161,
    rpcUrl: "https://arbitrum-one-rpc.publicnode.com",
    rpcEnv: "ARBITRUM_RPC_URL",
  },
  optimism: {
    chainId: 10,
    rpcUrl: "https://optimism-rpc.publicnode.com",
    rpcEnv: "OPTIMISM_RPC_URL",
  },
} as const;

const transferEvent = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const zeroAddress = "0x0000000000000000000000000000000000000000";

const inputSchema = z.object({
  token_address: z.string().refine(isAddress, "token_address must be an EVM address"),
  chain: z.enum(["ethereum", "base", "polygon", "arbitrum", "optimism"]).default("ethereum"),
  lookback_blocks: z.number().int().min(100).max(20_000).default(5_000),
  top_n: z.number().int().min(5).max(50).default(10),
});

type HolderBalance = {
  address: string;
  balance: bigint;
};

type TransferSample = {
  from: string;
  to: string;
  value: bigint;
  blockNumber: bigint;
  transactionHash: string;
};

function runtimeEnv(): RuntimeEnv {
  return typeof process !== "undefined" && process.env ? process.env : {};
}

function toPercent(part: bigint, total: bigint): number {
  if (total <= 0n) return 0;
  return Math.round((Number(part * 1_000_000n / total) / 10_000) * 100) / 100;
}

function displayAmount(value: bigint, decimals: number): string {
  const formatted = formatUnits(value, decimals);
  const numeric = Number(formatted);
  if (!Number.isFinite(numeric)) return formatted;
  if (numeric >= 1_000_000) return numeric.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (numeric >= 1) return numeric.toLocaleString("en-US", { maximumFractionDigits: 4 });
  return numeric.toLocaleString("en-US", { maximumSignificantDigits: 6 });
}

function giniCoefficient(values: bigint[]): number {
  const positives = values.filter((value) => value > 0n).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  if (positives.length === 0) return 0;
  const total = positives.reduce((sum, value) => sum + value, 0n);
  if (total === 0n) return 0;

  let weighted = 0n;
  positives.forEach((value, index) => {
    weighted += BigInt(index + 1) * value;
  });

  const n = positives.length;
  const scaled = Number((2n * weighted * 1_000_000n) / (BigInt(n) * total));
  return Math.max(0, Math.min(1, scaled / 1_000_000 - (n + 1) / n));
}

export function scoreHolderConcentration(holders: HolderBalance[], transfers: TransferSample[] = []) {
  const sorted = holders
    .filter((holder) => holder.balance > 0n)
    .sort((a, b) => a.balance > b.balance ? -1 : a.balance < b.balance ? 1 : 0);
  const observedSupply = sorted.reduce((sum, holder) => sum + holder.balance, 0n);
  const top1 = sorted[0]?.balance || 0n;
  const top5 = sorted.slice(0, 5).reduce((sum, holder) => sum + holder.balance, 0n);
  const top10 = sorted.slice(0, 10).reduce((sum, holder) => sum + holder.balance, 0n);
  const top1Pct = toPercent(top1, observedSupply);
  const top5Pct = toPercent(top5, observedSupply);
  const top10Pct = toPercent(top10, observedSupply);
  const gini = giniCoefficient(sorted.map((holder) => holder.balance));
  const whaleTransfers = transfers.filter((transfer) => observedSupply > 0n && transfer.value * 100n >= observedSupply);
  const top5Risk = sorted.length > 5
    ? top5Pct >= 80 ? 25 : top5Pct >= 60 ? 16 : top5Pct >= 40 ? 8 : 2
    : 0;

  const riskScore = Math.min(100, Math.round(
    (top1Pct >= 50 ? 35 : top1Pct >= 25 ? 22 : top1Pct >= 10 ? 10 : 3) +
    top5Risk +
    (gini >= 0.9 ? 24 : gini >= 0.75 ? 16 : gini >= 0.55 ? 8 : 2) +
    Math.min(16, whaleTransfers.length * 4),
  ));

  const riskLevel = riskScore >= 75 ? "critical" : riskScore >= 50 ? "high" : riskScore >= 25 ? "medium" : "low";
  const alerts = [];
  if (top1Pct >= 25) alerts.push(`largest observed holder controls ${top1Pct}% of observed active supply`);
  if (sorted.length > 5 && top5Pct >= 60) alerts.push(`top 5 observed holders control ${top5Pct}% of observed active supply`);
  if (gini >= 0.75) alerts.push(`holder distribution is highly concentrated (gini ${gini.toFixed(3)})`);
  if (whaleTransfers.length > 0) alerts.push(`${whaleTransfers.length} transfer(s) were at least 1% of observed active supply`);

  return {
    risk_score: riskScore,
    risk_level: riskLevel,
    observed_holders: sorted.length,
    observed_supply_raw: observedSupply.toString(),
    concentration: {
      top_1_percent: top1Pct,
      top_5_percent: top5Pct,
      top_10_percent: top10Pct,
      gini: Math.round(gini * 1_000) / 1_000,
    },
    whale_transfer_count: whaleTransfers.length,
    alerts,
  };
}

async function readTokenMetadata(client: ReturnType<typeof createPublicClient>, address: `0x${string}`) {
  const [symbolResult, decimalsResult, supplyResult] = await Promise.allSettled([
    client.readContract({ address, abi: erc20Abi, functionName: "symbol" }),
    client.readContract({ address, abi: erc20Abi, functionName: "decimals" }),
    client.readContract({ address, abi: erc20Abi, functionName: "totalSupply" }),
  ]);

  return {
    symbol: symbolResult.status === "fulfilled" ? String(symbolResult.value) : "TOKEN",
    decimals: decimalsResult.status === "fulfilled" ? Number(decimalsResult.value) : 18,
    totalSupply: supplyResult.status === "fulfilled" ? BigInt(supplyResult.value) : null,
    metadata_status: {
      symbol: symbolResult.status === "fulfilled" ? "ok" : "error",
      decimals: decimalsResult.status === "fulfilled" ? "ok" : "error",
      total_supply: supplyResult.status === "fulfilled" ? "ok" : "error",
    },
  };
}

async function collectTransferLogs(
  client: ReturnType<typeof createPublicClient>,
  address: `0x${string}`,
  fromBlock: bigint,
  toBlock: bigint,
) {
  const logs = [];
  const chunkSize = 1_000n;
  for (let start = fromBlock; start <= toBlock; start += chunkSize + 1n) {
    const end = start + chunkSize > toBlock ? toBlock : start + chunkSize;
    const chunk = await client.getLogs({
      address,
      event: transferEvent,
      fromBlock: start,
      toBlock: end,
    });
    logs.push(...chunk);
  }
  return logs;
}

export async function monitorTokenHolders(input: z.infer<typeof inputSchema>, env: RuntimeEnv = runtimeEnv()) {
  const parsed = inputSchema.parse(input);
  const config = chains[parsed.chain];
  const client = createPublicClient({
    transport: http(env[config.rpcEnv] || config.rpcUrl, { timeout: 8_000 }),
  });
  const token = parsed.token_address as `0x${string}`;
  const latestBlock = await client.getBlockNumber();
  const fromBlock = latestBlock > BigInt(parsed.lookback_blocks)
    ? latestBlock - BigInt(parsed.lookback_blocks)
    : 0n;
  const metadata = await readTokenMetadata(client, token);
  const logs = await collectTransferLogs(client, token, fromBlock, latestBlock);
  const balances = new Map<string, bigint>();
  const transfers: TransferSample[] = [];

  for (const log of logs) {
    const from = String(log.args.from || zeroAddress).toLowerCase();
    const to = String(log.args.to || zeroAddress).toLowerCase();
    const value = BigInt(log.args.value || 0n);
    if (value <= 0n) continue;
    if (from !== zeroAddress) balances.set(from, (balances.get(from) || 0n) - value);
    if (to !== zeroAddress) balances.set(to, (balances.get(to) || 0n) + value);
    transfers.push({
      from,
      to,
      value,
      blockNumber: log.blockNumber || 0n,
      transactionHash: log.transactionHash || "",
    });
  }

  const holders = [...balances.entries()].map(([address, balance]) => ({ address, balance }));
  const scored = scoreHolderConcentration(holders, transfers);
  const observedSupply = BigInt(scored.observed_supply_raw);
  const topHolders = holders
    .filter((holder) => holder.balance > 0n)
    .sort((a, b) => a.balance > b.balance ? -1 : a.balance < b.balance ? 1 : 0)
    .slice(0, parsed.top_n)
    .map((holder) => ({
      address: holder.address,
      observed_balance_raw: holder.balance.toString(),
      observed_balance: displayAmount(holder.balance, metadata.decimals),
      observed_supply_percent: toPercent(holder.balance, observedSupply),
    }));
  const largestTransfers = transfers
    .sort((a, b) => a.value > b.value ? -1 : a.value < b.value ? 1 : 0)
    .slice(0, 10)
    .map((transfer) => ({
      from: transfer.from,
      to: transfer.to,
      value_raw: transfer.value.toString(),
      value: displayAmount(transfer.value, metadata.decimals),
      observed_supply_percent: toPercent(transfer.value, observedSupply),
      block_number: transfer.blockNumber.toString(),
      transaction_hash: transfer.transactionHash,
    }));

  return {
    ...scored,
    token: {
      address: token,
      symbol: metadata.symbol,
      decimals: metadata.decimals,
      total_supply_raw: metadata.totalSupply?.toString() || null,
      total_supply: metadata.totalSupply ? displayAmount(metadata.totalSupply, metadata.decimals) : null,
    },
    top_holders: topHolders,
    largest_transfers: largestTransfers,
    monitoring_notes: [
      "Balances are reconstructed from the requested Transfer-log lookback window, so output is an observed active-holder snapshot rather than a full historical holder census.",
      "Use a larger lookback or indexed provider RPC for deeper holder coverage.",
    ],
    data_sources: {
      chain: parsed.chain,
      chain_id: config.chainId,
      rpc: env[config.rpcEnv] ? "custom" : "public-fallback",
      from_block: fromBlock.toString(),
      to_block: latestBlock.toString(),
      transfer_logs: logs.length,
      metadata_status: metadata.metadata_status,
    },
    confidence: Math.min(1, 0.35 + Math.min(0.35, logs.length / 2_000) + Math.min(0.2, scored.observed_holders / 500) + (metadata.totalSupply ? 0.1 : 0)),
  };
}

export function createTokenHolderMonitorApp(env: RuntimeEnv = runtimeEnv()) {
  const previousEnv = typeof process !== "undefined" ? process.env : undefined;
  if (previousEnv) {
    Object.assign(previousEnv, {
      ...(env.FACILITATOR_URL ? { FACILITATOR_URL: env.FACILITATOR_URL } : {}),
      ...(env.ADDRESS ? { ADDRESS: env.ADDRESS } : {}),
      ...(env.NETWORK ? { NETWORK: env.NETWORK } : {}),
      ...(env.DEFAULT_PRICE ? { DEFAULT_PRICE: env.DEFAULT_PRICE } : {}),
    });
  }

  const { app, addEntrypoint } = createAgentApp(
    {
      name: "token-holder-monitor",
      version: "0.1.0",
      description: "Monitors EVM token holder concentration and whale-transfer risk from live Transfer logs.",
    },
    {
      payments: paymentsFromEnv({ defaultPrice: env.DEFAULT_PRICE || "1000" }),
    },
  );

  addEntrypoint({
    key: "monitor-token",
    description: "Scan recent token Transfer logs for holder concentration, whale movement, and centralization risk.",
    input: inputSchema,
    async handler({ input }) {
      const output = await monitorTokenHolders(input, env);
      return {
        output,
        usage: {
          total_tokens: JSON.stringify(output).length,
        },
      };
    },
  });

  return app;
}

const app = createTokenHolderMonitorApp();

export default app;
