# Citewise

Citewise is a small educational question-answering demo that retrieves passages from a fixed registry of seven public Investor.gov pages. It is a small demo built to show retrieval, citation and evaluation practices. It is not an enterprise knowledge platform. Educational only. Not financial advice.

## Corpus and source

Every registered page is published by the U.S. Securities and Exchange Commission's Investor.gov website. The registry is in `src/data/sources.ts`; no other document URLs are valid. The server fetches pages sequentially, extracts article content, hashes it, and excludes failures. Retrieved text is cached for seven days.

## Grounding and verification

Primary retrieval uses dense cosine similarity over context-rich embeddings of each verbatim chunk, with source title and heading path included in the embedding input. The index is built lazily in server memory and cached by corpus version and embedding model ID; chunks are sent in batches of 64. A warm process reuses its index, while a cold server instance or changed corpus/model re-embeds it. No vector database is used. BM25 remains available for direct comparison and as a safe fallback if embeddings fail. Vector abstention uses the independent `VECTOR_MIN_SIMILARITY` cosine cutoff; BM25 retains its separate `MIN_SCORE` and `MIN_COVERAGE` gate. Vector mode does not require lexical query coverage. Out-of-scope safeguards still block investment recommendations, live prices, predictions, and unsupported jurisdictions. Extractive mode still returns exact source sentences; AI output is shown only if every claim passes retrieved-chunk, exact-quote, and number verification. Source URLs always come from the fixed registry. Automated quote verification cannot prove logical entailment.

## Run locally

Use Node.js 20 or newer and pnpm:

```sh
pnpm install
pnpm dev
```

Copy `.env.example` to `.env.local` only when changing optional settings. Vector mode uses the installed AI SDK `embed`/`embedMany` APIs with Google Gemini `gemini-embedding-2-preview` (3072 dimensions) and `taskType` values `RETRIEVAL_DOCUMENT` / `RETRIEVAL_QUERY`. Set `LLM_PROVIDER=google` and the server-only `GOOGLE_GENERATIVE_AI_API_KEY` to enable it; `VECTOR_EMBEDDING_MODEL` selects another compatible Google embedding model. The default `RETRIEVAL_MODE=vector` uses a `VECTOR_MIN_SIMILARITY=0.696` cosine cutoff, calibrated against the labeled evaluation questions; BM25 remains available with its independent `MIN_SCORE=2.0` and `MIN_COVERAGE=0.5` thresholds. If embeddings are unavailable or `LLM_PROVIDER` is set to Gateway, requests fall back to BM25 and a sanitized server diagnostic records that the effective mode changed. `LLM_PROVIDER=gateway` (the generation default) remains supported for answer generation; `AI_GATEWAY_API_KEY` is only needed in runtimes without Vercel OIDC. Never place secrets, questions, or vectors in browser code or public-prefixed variables.

## Evaluation

Open `/evaluation` to run the 20-question suite or compare BM25 with vector retrieval (40 runs total). The suite includes exact-keyword questions, paraphrased asks such as the bond-discount question, out-of-scope/advice cases, and numeric facts including FDIC/SIPC limits and fee projections. The December 14, 2026 comparison scored 20/20 for each retrieval mode: expected-source hit rate 100% (MRR 1.00), citation validity 100%, abstention accuracy 100%, and no retrieval-mode fallbacks. In the first local run, average end-to-end latency was 170 ms for BM25 and 349 ms for vector, including initial corpus ingestion and vector-index construction. Repeated warm-process runs averaged 8 ms for BM25 and 274–296 ms for vector. These are local demo measurements, not production benchmarks. The lowest labeled relevant score was 0.7167 and the highest labeled not-covered score was 0.6746; the 0.696 cutoff sits between them. A supplementary paraphrase about bringing an asset mix back in line retrieved S1 at 0.787; an exact-keyword FDIC question retrieved S2 at 0.755; a nonsense query scored 0.5603 and abstained. The results show parity on this small suite, not a quality win for vectors; vector remains primary for semantic matching, with BM25 selectable and as the safe provider-failure fallback. Use the export buttons to download the results. Source freshness can change retrieval results, so review the live corpus before interpreting failures.

Embedding requests send the seven-source chunk text (with title and heading) to Google when building an index, and send each user question to Google for query embedding. This may incur provider charges under the configured Google API account and is subject to Google’s processing terms. Embeddings stay in server memory and are never returned in API responses, citations, logs, or exports. A cold server instance rebuilds the index and sends the corpus chunks again; this demo deliberately avoids persistent vector storage.

## Debugging and quality checks

Open `/debug` to run checks in groups: A registry/corpus, B retrieval/abstention, C verification/citation integrity, D API/HTTP, E evaluation/performance, and F pages/client health. PASS indicates the check passed; WARN indicates a degraded or quality condition; FAIL is a detected invariant failure; Expand a row for details and a suggested fix. The fix-prompt button copies only failures and quality warnings; reports can be downloaded as Markdown or JSON. Run all checks to include the isolated rate-limit exercise and grounded-AI verification.

Run the local check suite with:

```sh
pnpm run check
```

This runs typecheck, lint, and offline Vitest checks. CI also runs the production build. For production access to `/api/debug/*`, set `DEBUG_TOKEN` and send it as the `x-debug-token` request header; without it those API routes return 404. The browser token input is stored only for the current session. Do not include secrets in exported diagnostics.

## Limitations

Only seven English-language U.S. public pages are indexed. Vector quality and the 0.696 threshold were measured on the 20-question labeled suite; generalization beyond these sources and questions is unproven. Google embeddings require `LLM_PROVIDER=google`; other provider settings use the documented BM25 fallback. This demo does not provide financial advice, live data, or future predictions. Grounded AI is optional at the point of use, relies only on retrieved registered passages, and its quote checks are not a formal proof that a claim follows from its evidence. If model authentication or embedding service is unavailable, verified BM25 extractive answers remain available.
