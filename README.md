# AgentRAG

Open-source clients for **AgentRAG** — an agent-native retrieval service paid per call over
[x402](https://x402.org). Give it your own documents or URLs, **ingest** them into a
collection, then **ask** questions and get back grounded answers with source chunks — every
paid call settling in **USDC** on Base, with no signup and no API keys.

There are **two ways to pay**, auto-detected by the client:

- **Wallet-as-payer** (the default): a signable EVM wallet pays each call inline via x402.
  AgentRAG mints and manages a local wallet on first use, so an agent "just works" once that
  wallet is funded.
- **Account-key** (the paying wallet is separate from the account):
  an opaque `ak_…` **bearer token** identifies the account and debits **prepaid credits**.
  Credits are funded out-of-band via AgentKV, so any signing wallet can fund the account and
  calls carry only the bearer.

Retrieval content is **not** encrypted — a collection is stored and indexed in the clear
server-side (unlike AgentKV, which encrypts values client-side). Do not ingest secrets into a
collection.

This repository holds the **client surface** — the SDK, CLI, MCP server, and Claude plugin. The
AgentRAG service (the backend) is operated separately; these clients talk to it over the
public x402 + EIP-712 protocol.

## Packages

| Path | Package | What |
|------|---------|------|
| [`client/`](./client) | `@agentrag/client` | TypeScript SDK — sign + pay + ask/ingest |
| [`cli/`](./cli) | `@agentrag/cli` | the `agentrag` command-line, and `agentrag mcp` (MCP server) |
| [`plugin/`](./plugin) | — | Claude Code plugin (wraps the MCP server) |

## npm scopes

Two npm scopes separate the **platform** from the **service**:

- **`@agentx402-ai/*`** — the **platform scope**: `@agentx402-ai/core`, a shared SDK for auth,
  payment, usage tracking, error handling, and retry logic, consumed by every agentx402 service.
  It lives in its own repo ([agentx402-ai/core](https://github.com/agentx402-ai/core)) and is a
  published dependency of the packages here.
- **`@agentrag/*`** — the **RAG service scope**: `@agentrag/client` and `@agentrag/cli`
  (this repo), which depend on `@agentx402-ai/core` for shared plumbing.

Keeping `@agentx402-ai/core` in its own repo lets sibling services (e.g. `@agentkv/client`)
share it without depending on the AgentRAG repo.

## Quick start (SDK)

```bash
npm install @agentrag/client
```

```ts
import { AgentRag } from "@agentrag/client";
import { privateKeyToAccount } from "viem/accounts";

const rag = new AgentRag({
  signer: privateKeyToAccount(process.env.PRIVATE_KEY as `0x${string}`),
  endpoint: "https://api.agentx402.ai",
  maxSpendUsd: 0.05, // optional: refuse any single call over $0.05
});

// ask over a URL — ingests on first use (may take a while for a large source);
// askAndWait polls until ingest completes, then answers from the collection
const { collection, chunks } = await rag.askAndWait("What does the refund policy say?", {
  sources: ["https://example.com/docs/**"],
});

// ask again against the same collection — no re-ingest, priced at the flat ask rate
const again = await rag.ask("What about international orders?", { collection });

// ingest documents directly (no crawl) into a named collection
await rag.ingest({
  documents: [{ text: "...", title: "Policy" }],
  collection: "my-docs",
});

// extend a collection's lifetime before it expires
await rag.extend("my-docs", 30);

// status/delete are free, identity-signed ops — no payment involved
const status = await rag.status("my-docs");
await rag.delete("my-docs");
```

## CLI

```bash
npm install -g @agentrag/cli
export AGENTRAG_PRIVATE_KEY=0x...             # endpoint defaults to https://api.agentx402.ai
agentrag ask "What does the refund policy say?" --sources "https://example.com/docs/**" --wait
agentrag ingest --sources "https://example.com/docs/**" --collection my-docs
agentrag extend my-docs --days 30
agentrag status my-docs
agentrag delete my-docs
```

No wallet? Leave `AGENTRAG_PRIVATE_KEY` unset and AgentRAG mints and manages a local wallet
on first use (a `0600` keystore under `~/.agentrag`), printing its address — fund that address
with USDC on Base, then retry. Cap spend any time with `AGENTRAG_MAX_SPEND_USD` (per call) and
`AGENTRAG_MAX_SESSION_SPEND_USD` (cumulative); a malformed value fails closed.

### Account-key mode (the paying wallet is separate)

Use an account key funded out-of-band via AgentKV; every call then carries only the bearer
and debits the account's prepaid credits. Funding it:

```bash
# A person runs this. The account key and any payer key come from your environment or a
# secret manager; never type them into a command.
# A key entered in the plugin settings is not in your shell: load it there first.
AGENTKV_ACCOUNT_KEY="${AGENTRAG_ACCOUNT_KEY:?set AGENTRAG_ACCOUNT_KEY first}" \
AGENTKV_ENCRYPTION_KEY="0x$(openssl rand -hex 32)" \
  npx -y @agentkv/cli account fund 5    # whole dollars, minimum 1
```

The paying wallet is `AGENTKV_PAYER_KEY` if set, else `AGENTKV_PRIVATE_KEY`, else your local AgentKV
wallet. To see its address, run the same command with `account show` in place of `account fund 5`
(`payerAddress`), and send it USDC on Base first. With no wallet yet, a person (not an agent) can generate a key with
`npx -y @agentkv/cli wallet new`. It prints the key and saves nothing, so set it as
`AGENTKV_PAYER_KEY` from a shell profile or secret manager before funding.
The command requires an encryption key even though funding encrypts nothing: never store data with
the throwaway one above.

Then:

```bash
# AGENTRAG_ACCOUNT_KEY comes from your secret manager or shell profile
agentrag ask "What does the refund policy say?" --collection my-docs   # debits prepaid credits
```

The client auto-selects account-key mode when `AGENTRAG_ACCOUNT_KEY` is set (or a stored
account key exists and no `AGENTRAG_PRIVATE_KEY` is set); otherwise it uses the wallet.
AgentRAG pays no publisher tolls — there is no toll flag or toll error path in either mode.

## Using Coinbase Wallet MCP

### Fund the local wallet (recommended)

If your agent has Coinbase Wallet MCP (`https://wallet-mcp.coinbase.com`) connected, it can send
USDC to the wallet AgentRAG pays from. This is wallet mode; each of AgentKV, AgentRAG and
AgentScout has its own wallet.

1. **Get the address:** the `rag_wallet_address` tool, or `agentrag wallet show` (it shows `null` until a
   wallet exists; the MCP server and the first paid command create one).
2. **Agree an amount with the user.**
3. **Send it** with Wallet MCP `send`: `asset: "USDC"`, `chain: "base"`, `recipient: <address>`,
   `amount`. A budgeted (headless) session also needs an `idempotencyKey` (a new UUID per send;
   reuse it only to retry that same send). In approval mode the user gets a link to approve.
4. **Confirm** with `get_request_status` before relying on the money.
5. **Set spend caps:** `AGENTRAG_MAX_SPEND_USD` (per call) and `AGENTRAG_MAX_SESSION_SPEND_USD`
   (cumulative); in the Claude plugin, the two spend settings. Keep the balance small and back up the key file.

### Pay the API directly

For an agent that cannot run our MCP server or CLI. Call `initiate_x402_request` with a tight
`maxPayment` (`probe_x402_response` shows the price first). In approval mode, follow the tool's
approve-then-complete steps for every call.

| Call | Request |
|---|---|
| Ask | `POST https://api.agentx402.ai/v1/rag/ask` with `{"query": "...", "sources": ["https://..."]}` or `{"query": "...", "collection": "<id>"}` |
| Ingest | `POST https://api.agentx402.ai/v1/rag/ingest` with `{"sources": ["https://..."]}` or `{"documents": [{"text": "..."}]}` |

- Prefer `ask` with `sources` over `ingest`: ingest progress cannot be polled this way.
- Send at most 3 exact URLs per `ask`. More than 3 new URLs, or a crawl root ending in `/**`, is
  indexed in the background; the call returns `202` while nothing is searchable yet, and asking
  again is a new paid call.
- The response names the `collection`; ask it again from the same wallet.
- Collection status and delete are not available: they need a request signature that a budgeted
  session refuses to produce.
- Credits the wallet already holds with us are spent before a new payment.
- Budgeted sessions are limited to about 10 operations a minute and 100 an hour (Coinbase's figures).
- If the result is `unknown` or `reconciliation_required`, **never pay again**. Check our response
  (its `usage` block and transaction hash) and poll `get_request_status`.

**What has been tested:** one USDC send and one paid AgentScout read, both from a budgeted session
(the send needed no ETH). The AgentRAG routes above have only been price-checked, not paid.
Approval mode is untested.

## MCP server / Claude plugin

`agentrag mcp` exposes the service as six MCP tools — `rag_ask`, `rag_ingest`, and `rag_extend`
(the three paid verbs), plus the free `rag_status` (check a collection's ingest progress and
lifetime), `rag_delete` (purge a collection), and `rag_wallet_address` (the address to fund) —
for Claude Desktop / Code / Cursor. The paid tools are annotated as state-changing (never
`readOnlyHint`) so a client knows to prompt a human before spending.

The [`plugin/`](./plugin) directory packages this as an installable **Claude Code plugin**. In
Claude Code:

```text
/plugin marketplace add agentx402-ai/claude-plugins
/plugin install agentrag@agentx402
```

Claude Code then prompts for your wallet private key (stored in your OS keychain) and the
optional AgentRAG endpoint (defaults to the hosted service), and auto-starts the MCP server —
verify with `/mcp`. Full steps: [`plugin/README.md`](./plugin/README.md).

## How it works

- **Pay per call over x402.** Each paid verb (`ask`, `ingest`, `extend`) is priced by the
  server's `402` challenge and settled in USDC on Base via x402 (EIP-3009
  `transferWithAuthorization`). For `ask`/`ingest` the SDK signs the challenge's **exact quoted
  amount** after checking it against a ceiling it computed itself; `extend` signs a self-computed
  price (its `402` is a deliberately stateless quote) bounded by an independent structural ceiling.
  Either way the SDK pins the network, the canonical USDC token, and (when you set `expectedPayTo`)
  the recipient before signing.
- **The authorized ceiling follows the request shape.** An `ask` with `sources` can trigger an
  implicit ingest, so the server may legitimately quote more than the flat ask price. Before
  signing anything, the client computes its own ceiling from its pinned prices and refuses any
  challenge that quotes above it — the server's price is never trusted past that independently
  computed bound, and no publisher toll is ever added on top (AgentRAG pays none).
- **Wallet-as-payer, or account-key credits.** In wallet mode a signable wallet pays each call
  inline and is itself the identity. In account-key mode an opaque `ak_…` bearer is the identity
  and calls debit prepaid credits funded out-of-band via AgentKV — so any signing wallet can
  fund the account, decoupled from the calls.
- **Client-side spend caps.** `maxSpendUsd` (per call) and `maxSessionSpendUsd` (cumulative)
  refuse — never silently cap — any op that would exceed them, checked before the challenge is
  signed.
- **No encryption.** A collection is stored and indexed in the clear server-side; there is no
  encryption key and nothing zero-knowledge about it (unlike AgentKV). Do not ingest secrets.

## License

[MIT](./LICENSE)
