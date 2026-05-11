# Token Holder Monitor MVP

Target: https://github.com/daydreamsai/agent-bounties/issues/59

## Goal

Deploy an x402-reachable `@lucid-dreams/agent-kit` agent that monitors EVM
token holder concentration and whale-transfer risk from live on-chain data.

The implementation returns:

- `risk_score`
- `risk_level`
- `observed_holders`
- top holder concentration percentages
- Gini concentration score
- whale-transfer count and alerts
- top observed holders
- largest recent transfers
- source and confidence metadata

## Entrypoint

`POST /entrypoints/monitor-token/invoke`

Input:

```json
{
  "token_address": "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
  "chain": "ethereum",
  "lookback_blocks": 5000,
  "top_n": 10
}
```

Supported chains:

- `ethereum`
- `base`
- `polygon`
- `arbitrum`
- `optimism`

## Data Strategy

The monitor uses live JSON-RPC data:

- `eth_blockNumber` through viem `getBlockNumber`
- chunked `Transfer(address,address,uint256)` log scans
- ERC-20 `symbol`, `decimals`, and `totalSupply` reads

Balances are reconstructed from the requested Transfer-log lookback window.
The result is intentionally labeled as an observed active-holder snapshot, not
a full historical holder census.

## Risk Rules

Risk is weighted from:

- largest observed holder percentage
- top 5 holder percentage
- Gini concentration
- number of transfers at least 1% of observed active supply

Risk levels map to:

- `critical` at 75+
- `high` at 50+
- `medium` at 25+
- `low` below 25

## Validation

```bash
npm run build
npm test
npm audit --audit-level=moderate
npx wrangler deploy --dry-run
```

Direct live RPC smoke:

```bash
npx tsx -e 'import { monitorTokenHolders } from "./src/index.ts"; (async () => { const out = await monitorTokenHolders({token_address:"0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",chain:"ethereum",lookback_blocks:1000,top_n:5}, {}); console.log(JSON.stringify({risk_score:out.risk_score,risk_level:out.risk_level,observed_holders:out.observed_holders,transfer_logs:out.data_sources.transfer_logs,confidence:out.confidence}, null, 2)); })();'
```
