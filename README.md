# Citewise

Citewise is a small educational question-answering demo that retrieves passages from a fixed registry of seven public Investor.gov pages. It is a small demo built to show retrieval, citation and evaluation practices. It is not an enterprise knowledge platform. Educational only. Not financial advice.

## Corpus and source

Every registered page is published by the U.S. Securities and Exchange Commission's Investor.gov website. The registry is in `src/data/sources.ts`; no other document URLs are valid. The server fetches pages sequentially, extracts article content, hashes it, and excludes failures. Retrieved text is cached for seven days.

## Grounding and verification

Retrieval uses BM25 keyword ranking over verbatim chunks. A relevance and query coverage gate returns a not-covered state before optional AI generation. Extractive mode shows matching sentences verbatim. Grounded AI mode is optional and only available when `AI_GATEWAY_API_KEY` is configured. Model claims are validated against retrieved chunk IDs, exact normalized quotes, and numeric consistency; source URLs always come from the fixed registry. Automated quote verification cannot prove logical entailment.

## Run locally

Use Node.js 20 or newer and pnpm:

```sh
pnpm install
pnpm dev
```

Copy `.env.example` to `.env.local` as needed. `AI_GATEWAY_API_KEY` is optional; the app works in extractive mode without it. To enable AI mode, create a Vercel AI Gateway key in the Vercel dashboard and add it as a server-side project variable (never a `NEXT_PUBLIC_` variable). `LLM_MODEL` can override the current default `openai/gpt-4.1-mini`. Configure `MIN_SCORE` and `MIN_COVERAGE` to tune abstention (defaults 2.0 and 0.5). Never place secrets in client code or public-prefixed variables.

## Evaluation

Open `/evaluation` and run the 20-question suite. The page displays scores only after the runner completes. Use the export buttons to download the result. Source freshness can change retrieval results, so review the live corpus before interpreting failures.

## Debugging and quality checks

Open `/debug` to run checks in groups: A registry/corpus, B retrieval/abstention, C verification/citation integrity, D API/HTTP, E evaluation/performance, and F pages/client health. PASS indicates the check passed; WARN indicates a degraded or quality condition; FAIL is a detected invariant failure; SKIP means an optional check was not requested or configured. Expand a row for details and a suggested fix. The fix-prompt button copies only failures and quality warnings; reports can be downloaded as Markdown or JSON. Run the optional rate-limit burst separately when desired.

Run the local check suite with:

```sh
pnpm run check
```

This runs typecheck, lint, and offline Vitest checks. CI also runs the production build. For production access to `/api/debug/*`, set `DEBUG_TOKEN` and send it as the `x-debug-token` request header; without it those API routes return 404. The browser token input is stored only for the current session. Do not include secrets in exported diagnostics.

## Limitations

Only seven English-language U.S. public pages are indexed. Retrieval is keyword-based, not semantic; paraphrased questions can be missed. This demo does not provide financial advice, live data, or future predictions. AI mode is optional, not used as a source, and its quote checks are not a formal proof that a claim follows from its evidence.
