# fabgpt-faq

Static, deterministic technical Q&A interface and static site generator with zero runtime LLM calls.

**Live:** https://chat.fabriziosalmi.com/

![FabGPT-FAQ deterministic pipeline, static build and CI gates demo](docs/demo.gif)

Part of Fabrizio Salmi's **FabGPT** projects (unrelated to the academic semiconductor paper *FabGPT*):

- **FabGPT-FAQ** (`chat.fabriziosalmi.com`): static technical Q&A, guided runbooks, command cheat-sheets and client-side tools.
- **FabGPT-coder** (`code.fabriziosalmi.com`): AI coding assistant by the same author.

## Overview

The root page presents a chat-style interface with free-text input, search-as-you-type suggestions and streamed output, backed by a client-side matcher rather than a language model. Every answer is stored in versioned JSON files and no text is generated at runtime. Code and part of the answers were written with the assistance of AI models. What an answer states that a machine can check (links, packages, images, flags and commands of the author's own projects) is looked up at the source and recorded in `facts.json`; the prose around it is not machine-checked.

The same source datasets are compiled by `build.py` into static HTML pages (one URL per question with `FAQPage` JSON-LD, canonical tags, sitemap and `llms.txt` / `llms-full.txt`). There is no backend, no database and no runtime package dependency.

## Message resolution pipeline

![Deterministic message resolution pipeline](docs/pipeline.svg)

Every input passes through ordered layers. Each layer responds only when all upstream layers decline, and the complete resolution logic is mirrored in Python (`qa.py`, `dialog.py`) so routing and non-interference can be tested in CI without a browser:

0. **Refusal guard (`guard.json`)**: multi-word refusal phrases evaluated before routing so harmful prompts sharing vocabulary with legitimate entries are refused rather than matched. Defensive security questions remain answerable; self-harm prompts route to the help entry (`st-emotivo`).
1. **Dialogue acts (`dialog.json`)**: exact follow-up commands active only inside an open thread (`riassumi`, `fammi un esempio`, `e poi?`, `fonte?`, `torna indietro`, `perché?`). Outputs are extracted verbatim from the active answer, its code block, linked command card or suggestion graph.
2. **Deterministic fast-path (`tools.js`)**: inputs computed directly instead of matched (JWT decode, CIDR math, `chmod` masks, cron expressions, well-known ports, Unix timestamps, IBAN validation, arithmetic, date/time).
3. **Knowledge base (`faq.json`)**: fuzzy keyword matcher over curated Q&A entries and smalltalk, with multi-turn context carry-over for elliptical follow-ups and rotating answer variants on repeated asks.
4. **Command cards (`commands.json`)**: operational one-liners grouped by topic. A card answers only when its score beats the KB threshold and score.
5. **Ground-truth layer (`ground.json`)**: chat-only baseline questions (no static pages, not in `sitemap.xml`). Cannot override layers above.
6. **Curated fallback**: rotating recovery responses that surface valid suggestion chips.

### Matching rules

- Input is lowercased, de-accented and tokenized; Italian and English stopwords are stripped.
- Single-word keywords match exactly, via Sorensen-Dice bigram similarity (`>= 0.7`), or via Damerau distance 1 with a first-letter guard.
- Multi-word keywords match as exact substrings (`>= 5` characters, score `2.0`) or fuzzy all-words-present phrases.
- A match is served only if its score goes past a single keyword (`>= 1.1`) or the entry accounts for at least half of the question, weighted by word rarity. Otherwise the chat proposes the closest entries.
- Highest score wins; ties favor the earliest entry, and `faq.json` beats smalltalk, command cards and `ground.json` on equal score.

## Build and verification architecture

![Static build and verification architecture](docs/architecture.svg)

### Static surfaces

| Surface | Path | Source |
|---|---|---|
| Chat UI, omnibar, voice input and live search | `/` | `index.html`, `app.js`, `engine.js`, `tools.js`, `voice.js`, `pdf-export.js`, `palette.js`, `ambient.js` |
| Static Q&A runbooks (`FAQPage` JSON-LD, IT + EN) | `/q/<slug>/`, `/en/q/<slug>/` | `faq.json` (<!--n:entries-->1,172<!--/n--> IT), `faq-en.json` (<!--n:en-->75<!--/n--> EN) |
| Guided interactive playbooks | `/percorsi/<slug>/` | `paths.json` (<!--n:paths-->19<!--/n--> paths) |
| Client-side deterministic tools (IT + EN) | `/tools/<slug>/`, `/en/tools/<slug>/` | `build.py`, `tools.js` (<!--n:tools-->27<!--/n--> tools, <!--n:offline-->25<!--/n--> fully offline) |
| Question index by topic | `/q/`, `/q/argomenti/<topic>/` | `faq.json` (<!--n:topics-->7<!--/n--> topics) |
| Well-known port references | `/porta/`, `/porta/<n>/` | `ports.json` (<!--n:ports-->47<!--/n--> ports) |
| Command cheat-sheets | `/comandi/<group>/` | `commands.json` |
| Air-gapped embed & Shadow DOM Web Component SDK | `/embed/`, `/widget/` | `fabgpt-assistant.js`, `pages_extra.py` |
| Diagnostics and transparency | `/diagnostica/`, `/trasparenza/` | `build.py` |
| Editorial PDF & `.typ` export (lazy Typst WASM) | `/q/`, `/tools/`, `/comandi/`, `/percorsi/`, `/porta/`, `/` | `pdf-export.js`, `vendor/typst/` (0 bytes at boot, cached on demand in `sw.js`) |
| Crawler and answer-engine indexes | `/sitemap.xml`, `/llms.txt`, `/llms-en.txt`, `/llms-full.txt`, `/search-index.json` | generated by `build.py` (<!--n:sitemap-->1,410<!--/n--> sitemap URLs, <!--n:cmdk-->1,810<!--/n--> Cmd+K items) |

Concept diagrams live in `diagrams.json` and technical scenes in `scenes.json`; both render inline and are theme-aware across the Paper, Obsidian and E-Ink skins. `ambient.js` renders a desktop-only (`>= 1120px`, `pointer: fine`) margin topology canvas outside the reading corridor, disabled in E-Ink, print and `prefers-reduced-motion: reduce`. `pdf-export.js` compiles editorial A4 PDFs client-side via lazy-loaded Typst WASM + static Inter and JetBrains Mono fonts under strict AGSSH CSP (`connect-src 'self'`, zero `'unsafe-eval'`). `voice.js` provides optional browser-native speech-to-text dictation (input-only, zero TTS) with technical term normalization.

## Quality gates

All gates load the full set of JSON datasets so cross-layer keyword collisions fail CI by construction:

| Gate | Command | Scope |
|---|---|---|
| Fast-path tools | `node tools_test.mjs` | <!--n:unit-->283<!--/n--> unit tests for deterministic calculators, parsers and security auditors |
| Routing battery | `python3 qa.py` | <!--n:tests-->1,216<!--/n--> IT + <!--n:tests_en-->30<!--/n--> EN bridge + <!--n:en-->75<!--/n--> EN pack tests plus shared-keyword collision report |
| SEO, AEO, EN i18n & topics (S1-S6) | `python3 seocheck.py` | JSON-LD (<!--n:entries-->1,172<!--/n-->), meta descriptions, sitemap (<!--n:sitemap-->1,410<!--/n-->), `llms*.txt`, EN reciprocal `hreflang` and zero IT leaks |
| Benchmark (G1-G5) | `python3 bench.py` | Structural integrity, canonical questions (100%), typo mutations (`>= 90%`), battery (100%), negatives (100%) |
| Trajectory graph (T1-T5) | `python3 traj.py` | Suggestion graph integrity, zero orphans, zero trap pockets, scripted and contextual sessions |
| Command cards (C1-C4) | `python3 cmdcheck.py` | Card integrity, no-steal against canonical questions, routing, battery fidelity |
| Conversations (M1-M6) | `python3 convcheck.py` | Multi-turn marathons up to <!--n:turns-->23<!--/n--> turns, zero repetition, fresh fallbacks, live chips |
| Ground-truth | `python3 groundcheck.py` | Integrity and routing through the full pipeline |
| Dialogue acts | `python3 dialogcheck.py` | Integrity, no-steal, verbatim extraction, <!--n:parity-->4,941<!--/n--> JS/Python parity checks under Node |
| Refusal guard | `python3 guardcheck.py` | Multi-word phrases only, zero false refusals on legitimate queries |
| Typography (T12) | `python3 dashcheck.py` | Zero long dashes in user-visible text |
| Scenes | `python3 scenecheck.py` | Integrity of `scenes.json` and generated SVG output |
| Snippet syntax (T14) | `python3 snippetcheck.py` | Syntax validation of fenced `bash`, `python`, `json` and `yaml` code blocks |
| Browser CDP audit | `node uicheck.mjs` (CI job `ui-audit`) | <!--n:ui-->156<!--/n--> headless Chrome CDP checks across Paper, Obsidian and E-Ink (desktop + mobile, incl. live Typst WASM PDF compile under CSP) |
| References (T15) | `python3 factcheck.py` | Every checkable claim is recorded in `facts.json` and exists at the source (`--refresh` looks them up again; weekly job) |
| Blind routing (T16) | `node blindcheck.mjs` | <!--n:blind-->644<!--/n--> held-out questions on the data the browser loads, floors may only be raised (the one exception is recorded in `blind.json`) |
| Real sessions | `node sessioncheck.mjs` | Conversations a person had with the chat, replayed turn by turn (100% required) |
| Shipped routing (T18) | `node shipcheck.mjs` | <!--n:known-->2,860<!--/n--> known questions on `engine.js` and `faq-index.json`, the files the browser loads |
| Answer classes (T19) | `python3 badges.py` | A page shows "Approfondita" or "Riletta" only if the answer earned it, checked references are not a badge, and the site says how it was written |
| MCP server (T17) | `node mcp/check.mjs` | Protocol behaviour, and no answer text when the engine is unsure |
| Build freshness | `TZ=UTC python3 build.py && git diff --exit-code --stat` | Verifies zero drift between JSON sources and committed HTML/sitemap |

## Run locally

```bash
python3 -m http.server 8123
```

Open `http://localhost:8123` (opening `index.html` over `file://` blocks `fetch()` for `faq.json`).

Common `Makefile` targets:

```bash
make build       # compile all static pages, sitemap, llms.txt and hashed asset URLs
make check-fast  # run the fast Python and Node verification gates
make check       # run check-fast plus bench.py
make verify      # build, run all checks and assert clean git diff
make serve       # start local HTTP server on port 8123
```

## Editing the knowledge base

Primary entries live in [`faq.json`](faq.json):

```json
{
  "id": "certmate",
  "slug": "cos-e-certmate",
  "question": "Cos'è CertMate?",
  "vertical": "security",
  "keywords": ["certmate", "tls", "ca privata"],
  "answers": ["Primary answer in Markdown.", "Follow-up variant served on re-asks."],
  "suggest": ["slug-1", "slug-2"]
}
```

Standard editing flow:

1. Edit source JSON (`faq.json`, `paths.json`, `commands.json`, `tests.json`).
2. Run `python3 gen_suggest.py` if new entries need suggestion links.
3. Run `python3 build.py` and the quality gates (`make check`, `python3 snippetcheck.py`, `node uicheck.mjs`).
4. Commit, then verify `TZ=UTC python3 build.py && git diff --exit-code --stat` exits `0`.

Content rules enforced by the gates:

- No em dashes (`U+2014`) or spaced en dashes (`U+2013`) in user-visible text.
- No emoji in technical answers.
- Live counts use `{n}` templates resolved at render/build time rather than hardcoded totals.

Deep-linking to a specific entry in chat uses `/?q=<id-or-slug>`.

## MCP server

`mcp/server.mjs` exposes the same engine and data to AI agents over stdio, with no dependencies and no network access. Tools: `ask`, `search`, `get_entry`, `compute`. When the engine is not sure, `ask` returns candidates and no answer text.

```bash
claude mcp add fabgpt-faq -- node /path/to/fabgpt-faq/mcp/server.mjs
```

## Reusable engine (`engine/`) and examples (`examples/`)

The core runtime is extracted into standalone, dependency-free files under `engine/`:

- `engine/matcher.js`: fuzzy matcher (Sorensen-Dice bigrams, Damerau-1 typo recovery, multi-turn context carry-over) and Markdown renderer.
- `engine/tools.js`: deterministic computation fast-path with a custom tool registry (`registerTool`).
- `engine/widget.js`: Shadow DOM embeddable widget loaded via a single `<script>` tag (`data-faq`, `data-title`, `data-color`, `data-position`).
- `engine/app.js` and `engine/style.css`: standalone chat UI.
- `engine/build.py`: generic static compiler for `/q/<slug>/`, `sitemap.xml`, `robots.txt` and `llms.txt`.
- `engine/md_parser.py`: CLI compiler converting Markdown directories into `faq.json`.

`examples/nis2/` provides a domain-specific reference implementation (Italian D.Lgs. 138/2024) with dedicated calculators, verified Q&A and an embedded widget.

## Deploy

Any static host works. For GitHub Pages, publish from the repository root (`main` branch), keep `.nojekyll` present, set `config.siteUrl` in `faq.json`, run `python3 build.py` and push. `build.py` appends content hashes (`?v=<hash>`) to CSS/JS URLs for cache busting.

## Releases

Release notes are published as [GitHub Releases](https://github.com/fabriziosalmi/fabgpt-faq/releases).

## License

[MIT](LICENSE)
