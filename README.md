# Citewise

Citewise is a small educational question-answering demo that retrieves passages from a fixed registry of seven public Investor.gov pages. It is a small demo built to show retrieval, citation and evaluation practices. It is not an enterprise knowledge platform. Educational only. Not financial advice.

## Corpus and source

Every registered page is published by the U.S. Securities and Exchange Commission's Investor.gov website. The registry is in `src/data/sources.ts`; no other document URLs are valid. The server fetches pages sequentially, extracts article content, hashes it, and excludes failures. Retrieved text is cached for seven days.

## Grounding and verification

Retrieval uses BM25 keyword ranking over verbatim chunks. A relevance and query coverage gate returns a not-covered state before optional AI generation. Extractive mode shows matching sentences verbatim. Grounded AI uses the configured provider: Google Gemini when `LLM_PROVIDER=google`, or Vercel AI Gateway when `LLM_PROVIDER=gateway` (the default). AI output is displayed only if every claim passes retrieved chunk, exact quote, and number verification; otherwise Citewise shows verified extracts. Free-tier models can be busy or rate limited, so transient failures are retried and may fall back to an extractive answer. Fallback answers are never counted as AI results. Source URLs always come from the fixed registry. Automated quote verification cannot prove logical entailment.

## Run locally

Use Node.js 20 or newer and pnpm:

```sh
pnpm install
pnpm dev
```

Copy `.env.example` to `.env.local` only when changing optional settings. For Gemini, set `LLM_PROVIDER=google`, `GOOGLE_GENERATIVE_AI_API_KEY`, and a plain Gemini model id in `LLM_MODEL`; `LLM_FALLBACK_MODEL` is an optional one-shot fallback after 429/503 retries. The default `LLM_PROVIDER=gateway` preserves the Vercel AI Gateway path and its managed OIDC support; set `AI_GATEWAY_API_KEY` only for runtimes without OIDC. Configure `MIN_SCORE` and `MIN_COVERAGE` to tune abstention (defaults 2.0 and 0.5). Never place secrets in client code or public-prefixed variables.

## Evaluation

Open `/evaluation` and run the 20-question suite. The page displays scores only after the runner completes. Use the export buttons to download the result. Source freshness can change retrieval results, so review the live corpus before interpreting failures.

## Debugging and quality checks

Open `/debug` to run checks in groups: A registry/corpus, B retrieval/abstention, C verification/citation integrity, D API/HTTP, E evaluation/performance, and F pages/client health. PASS indicates the check passed; WARN indicates a degraded or quality condition; FAIL is a detected invariant failure; Expand a row for details and a suggested fix. The fix-prompt button copies only failures and quality warnings; reports can be downloaded as Markdown or JSON. Run all checks to include the isolated rate-limit exercise and grounded-AI verification.

Run the local check suite with:

```sh
pnpm run check
```

This runs typecheck, lint, and offline Vitest checks. CI also runs the production build. For production access to `/api/debug/*`, set `DEBUG_TOKEN` and send it as the `x-debug-token` request header; without it those API routes return 404. The browser token input is stored only for the current session. Do not include secrets in exported diagnostics.

## Limitations

Only seven English-language U.S. public pages are indexed. Retrieval is keyword-based, not semantic; paraphrased questions can be missed. This demo does not provide financial advice, live data, or future predictions. Grounded AI is optional at the point of use, relies only on retrieved registered passages, and its quote checks are not a formal proof that a claim follows from its evidence. If managed Gateway authentication is unavailable, verified extractive answers remain available.
