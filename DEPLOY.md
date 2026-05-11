# Deployment Plan

## Required Environment

Required x402 variables:

- `ADDRESS`
- `NETWORK`
- `FACILITATOR_URL`
- `DEFAULT_PRICE`

Optional data-source variables:

- `ETHEREUM_RPC_URL`
- `BASE_RPC_URL`
- `POLYGON_RPC_URL`
- `ARBITRUM_RPC_URL`
- `OPTIMISM_RPC_URL`

The Worker has public RPC fallbacks, so custom RPC URLs increase reliability
but are not required for the service to respond.

## Validation Commands

```bash
npm install
npm run build
npm test
npm audit --audit-level=moderate
npx wrangler deploy --dry-run
```

Live deployment checks:

```bash
curl -fsS https://<domain>/health
curl -fsS https://<domain>/.well-known/agent.json
curl -fsS https://<domain>/entrypoints
```

Expected unauthenticated x402 behavior:

```bash
curl -i -X POST https://<domain>/entrypoints/monitor-token/invoke \
  -H 'content-type: application/json' \
  -d '{"input":{"token_address":"0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48","chain":"ethereum","lookback_blocks":1000,"top_n":5}}'
```

The response should be HTTP 402 when x402 is configured.

## Submission PR

Add `submissions/token-holder-monitor-douglance.md` to
`daydreamsai/agent-bounties` with:

- bounty issue link `#59`
- live deployment URL
- `/.well-known/agent.json` URL
- source repo URL
- validation commands and observed outputs
- Solana payout wallet
