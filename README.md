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

Every input passes through ordered layers. Each layer responds only when all upstream layers decline; lexical and dialogue routing is mirrored in Python (`qa.py`, `dialog.py`), while the shipped browser engine (`engine.js`) serving decision is gated directly under Node via `shipcheck.mjs` and `sessioncheck.mjs`:

0. **Refusal guard (`guard.json`)**: multi-word refusal phrases loaded fail-closed in both the chat (`app.js`) and the `<fabgpt-assistant>` widget (`fabgpt-assistant.js`) so harmful prompts are refused before routing. Defensive security questions remain answerable; self-harm prompts route to the help entry (`st-emotivo`).
1. **Dialogue acts (`dialog.json`)**: exact follow-up commands active only inside an open thread (`riassumi`, `fammi un esempio`, `e poi?`, `fonte?`, `torna indietro`, `perché?`). Outputs are extracted verbatim from the active answer, its code block, linked command card or suggestion graph.
2. **Deterministic fast-path (`tools_src/` -> generated `tools.js`)**: inputs computed directly instead of matched (JWT decode, CIDR math, `chmod` masks, cron expressions, well-known ports, Unix timestamps, IBAN validation, arithmetic, date/time).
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
| Static Q&A runbooks (`FAQPage` JSON-LD, IT + EN) | `/q/<slug>/`, `/en/q/<slug>/` | `faq.json` (<!--n:entries-->1,198<!--/n--> IT), `faq-en.json` (<!--n:en-->79<!--/n--> EN) |
| Guided interactive playbooks | `/percorsi/<slug>/` | `paths.json` (<!--n:paths-->20<!--/n--> paths) |
| Client-side deterministic tools (IT + EN) | `/tools/<slug>/`, `/en/tools/<slug>/` | `tools_pages.py`, `tools_src/` -> generated `tools.js` (<!--n:tools-->28<!--/n--> tools, <!--n:offline-->26<!--/n--> fully offline) |
| Question index by topic | `/q/`, `/q/argomenti/<topic>/` | `faq.json` (<!--n:topics-->7<!--/n--> topics) |
| Well-known port references | `/porta/`, `/porta/<n>/` | `ports.json` (<!--n:ports-->47<!--/n--> ports) |
| Command cheat-sheets | `/comandi/<group>/` | `commands.json` |
| Isolated AIRGAP embed & Shadow DOM Web Component SDK | `/embed/`, `/widget/` | `fabgpt-assistant.js`, `pages_extra.py` |
| Diagnostics and transparency | `/diagnostica/`, `/trasparenza/` | `build.py` |
| Editorial PDF & `.typ` export (lazy Typst WASM) | `/q/`, `/tools/`, `/comandi/`, `/percorsi/`, `/porta/`, `/` | `pdf-export.js`, `vendor/typst/` (0 bytes at boot, cached on demand in `sw.js`) |
| Crawler and answer-engine indexes | `/sitemap.xml`, `/llms.txt`, `/llms-en.txt`, `/llms-full.txt`, `/search-index.json` | generated by `build.py` (<!--n:sitemap-->1,443<!--/n--> sitemap URLs, <!--n:cmdk-->1,843<!--/n--> Cmd+K items) |

Every diagram is a scene in `scenes.json` (nodes and labels, no coordinates): `scenes.js` draws it in the chat and `scene_svg.py` on the static pages, as a row on a desktop and a column on a phone. They render inline and are theme-aware across the Paper, Obsidian and E-Ink skins. `ambient.js` renders a desktop-only (`>= 1120px`, `pointer: fine`) margin topology canvas outside the reading corridor, disabled in E-Ink, print and `prefers-reduced-motion: reduce`. `pdf-export.js` compiles editorial A4 PDFs client-side via lazy-loaded Typst WASM + static Inter and JetBrains Mono fonts under strict AGSSH CSP (`connect-src 'self'`, zero `'unsafe-eval'`). `voice.js` provides optional browser-native speech-to-text dictation (input-only, zero TTS) with technical term normalization.

## Quality gates

All gates load the full set of JSON datasets so cross-layer keyword collisions fail CI by construction:

| Gate | Command | Scope |
|---|---|---|
| Fast-path tools | `node tools_test.mjs` | <!--n:unit-->557<!--/n--> unit tests for deterministic calculators, parsers and security auditors |
| Routing battery | `python3 qa.py` | <!--n:tests-->1,251<!--/n--> IT + <!--n:tests_en-->30<!--/n--> EN bridge + <!--n:en-->79<!--/n--> EN pack tests plus shared-keyword collision report |
| SEO, AEO, EN i18n & topics (S1-S7) | `python3 seocheck.py` | JSON-LD (<!--n:entries-->1,198<!--/n-->), meta descriptions, sitemap (<!--n:sitemap-->1,443<!--/n-->), `llms*.txt`, EN reciprocal `hreflang`, zero IT leaks and no raw Markdown in titles, descriptions and JSON-LD |
| Benchmark (G1-G5) | `python3 bench.py` | Structural integrity, canonical questions (100%), typo mutations (`>= 90%`), battery (100%), negatives (100%) |
| Trajectory graph (T1-T5) | `python3 traj.py` | Suggestion graph integrity, zero orphans, zero trap pockets, scripted and contextual sessions |
| Command cards (C1-C4) | `python3 cmdcheck.py` | Card integrity, no-steal against canonical questions, routing, battery fidelity |
| Conversations (M1-M6) | `python3 convcheck.py` | Multi-turn marathons up to <!--n:turns-->23<!--/n--> turns, zero repetition, fresh fallbacks, live chips |
| Ground-truth | `python3 groundcheck.py` | Integrity and routing through the full pipeline |
| Dialogue acts | `python3 dialogcheck.py` | Integrity, no-steal, verbatim extraction, <!--n:parity-->5,001<!--/n--> JS/Python parity checks under Node |
| Refusal guard | `python3 guardcheck.py` | Multi-word phrases only, zero false refusals on legitimate queries |
| Typography (T12) | `python3 dashcheck.py` | Zero long dashes in user-visible text |
| Scenes | `python3 scenecheck.py` | Integrity of `scenes.json` and generated SVG output |
| Scene geometry | `node scenecheck.mjs` | Diagram texts stay in their box and clear of each other, wide and on phones; chat and static pages draw the same thing |
| Snippet syntax (T14) | `python3 snippetcheck.py` | Syntax validation of fenced `bash`, `python`, `json` and `yaml` code blocks |
| Browser CDP audit | `node uicheck.mjs` (CI job `ui-audit`) | <!--n:ui-->222<!--/n--> headless Chrome CDP checks across Paper, Obsidian and E-Ink (desktop + mobile, incl. live Typst WASM PDF compile under CSP) |
| Airgap audit | `node netcheck.mjs` (CI job `net-audit`) | Headless Chrome watches the page and its service worker: every offline tool answers and every live connector asks for consent with no request to another origin. A tool without a sample question fails the gate |
| References (T15) | `python3 factcheck.py` | Every checkable claim is recorded in `facts.json` and exists at the source (`--refresh` looks them up again; weekly job) |
| EOL table (T21) | `python3 eolcheck.py` | Support dates of `airlock/snapshot-v1.json` against endoflife.date (weekly job, opens an issue; `--write` records a new reading, `--selftest` runs offline in `make check`) |
| Blind routing (T16) | `node blindcheck.mjs` | <!--n:blind-->644<!--/n--> held-out questions on the data the browser loads, floors may only be raised (the one exception is recorded in `blind.json`) |
| Real sessions | `node sessioncheck.mjs` | Conversations a person had with the chat, replayed turn by turn (100% required) |
| Shipped routing (T18) | `node shipcheck.mjs` | <!--n:known-->2,938<!--/n--> known questions on `engine.js` and `faq-index.json`, the files the browser loads |
| Answer classes (T19) | `python3 badges.py` | A page shows "Approfondita" or "Riletta" only if the answer earned it, checked references are not a badge, and the site says how it was written |
| Three choices (T22) | `python3 choicecheck.py` | Every list in `choices.json` has three different steps that exist, with labels that fit a phone |
| MCP server (T17) | `node mcp/check.mjs` | Protocol behaviour, and no answer text when the engine is unsure |
| Build freshness | `TZ=UTC python3 build.py && git diff --exit-code --stat` | Verifies zero drift between JSON sources and committed HTML/sitemap |

## Run locally

### Prerequisites

- Python >= 3.12 (stdlib only for build and gates; optional `Pillow` + `rsvg-convert`/`qlmanage` for `og_gen.py`)
- Node.js >= 22 (for JS syntax checks, `tools_test.mjs`, `shipcheck.mjs`, `mcp/check.mjs`)
- Google Chrome / Chromium (optional locally, required for `node uicheck.mjs` and `node netcheck.mjs`)
- `ruff` (optional locally, enforced in CI via `make lint`)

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

1. Edit source JSON (`faq.json`, `paths.json`, `choices.json`, `commands.json`, `tests.json`) or modular tool sources under `tools_src/` (`tools.js` is generated by `build.py` and should not be edited directly).
2. Run `python3 gen_suggest.py` if new entries need suggestion links.
3. Run `python3 build.py` and the quality gates (`make check`, `python3 snippetcheck.py`, `node uicheck.mjs`, `node netcheck.mjs`).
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

`engine/` holds an independent, simpler standalone reference implementation (separate from the shipped root `engine.js` and `fabgpt-assistant.js`):

- `engine/matcher.js`: fuzzy matcher (Sorensen-Dice bigrams, Damerau-1 typo recovery, multi-turn context carry-over) and Markdown renderer.
- `engine/tools.js`: deterministic computation fast-path with a custom tool registry (`registerTool`).
- `fabgpt-assistant.js`: shipped `<fabgpt-assistant>` Shadow DOM Web Component (`base`, `title`, `skin`, `lang`, `plugins`), built on `engine.js` and `tools.js` (`engine/widget.js` is kept only as a legacy standalone reference).
- `engine/app.js` and `engine/style.css`: standalone chat UI.
- `engine/build.py`: generic static compiler for `/q/<slug>/`, `sitemap.xml`, `robots.txt` and `llms.txt`.
- `engine/md_parser.py`: CLI compiler converting Markdown directories into `faq.json`.

`examples/nis2/` provides a domain-specific reference implementation (Italian D.Lgs. 138/2024) with dedicated calculators, verified Q&A and an embedded widget.

## Deploy

Any static host works. Set `config.siteUrl` in `faq.json`, update or remove `CNAME` for forks or staging domains, require all three CI jobs (`fast-gates`, `bench-gate`, `ui-audit`) to pass, then run `make publish` to assemble a clean `dist/` artifact from the explicit runtime allowlist (excluding build scripts, test harnesses and source fragments, while keeping `.nojekyll` and `version.json` present) and deploy `dist/`. `build.py` enforces UTC internally and appends content hashes (`?v=<hash>`) to CSS/JS URLs for cache busting.

### Rollback

To roll back to a previous version: `git revert <bad-commit>` (or checkout the previous release tag), run `make verify && make publish`, and redeploy `dist/`. Confirm clients picked up the previous release by checking `version.json` (`build_commit` and `sw_version`); the updated `sw.js` cache version automatically replaces the previous Service Worker cache on next navigation.

## Releases

Release notes are published as [GitHub Releases](https://github.com/fabriziosalmi/fabgpt-faq/releases).

`CITATION.cff` is the one file that states the version, and the tag takes its name from it:

1. In the pull request: `python3 release.py bump X.Y.Z` writes the version and the day.
2. On `main`, once merged: `python3 release.py tag "what the release is"` creates the annotated tag. It refuses another branch, a `main` that differs from the one of origin, a version already released and a day that is not today (UTC).
3. `git push origin vX.Y.Z` publishes the tag. A workflow then fails if the tag and `CITATION.cff` name different versions, which covers a tag made by hand.

## License

[MIT](LICENSE)
