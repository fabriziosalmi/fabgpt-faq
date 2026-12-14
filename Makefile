.PHONY: build og check check-fast coverage healthcheck lint publish serve verify

build:
	python3 build.py

og:
	python3 og_gen.py

healthcheck:
	curl -fsS --max-time 10 https://chat.fabriziosalmi.com/ >/dev/null
	curl -fsS --max-time 10 https://chat.fabriziosalmi.com/faq-index.json >/dev/null
	curl -fsS --max-time 10 https://chat.fabriziosalmi.com/guard.json >/dev/null
	@echo "OK https://chat.fabriziosalmi.com/ uptime healthcheck"

lint:
	ruff check --select E9,F63,F7,F82 .

coverage:
	rm -rf .coverage && NODE_V8_COVERAGE=.coverage node tools_test.mjs

check-fast:
	for f in ambient.js app.js engine.js fabgpt-assistant.js page.js palette.js pdf-export.js scenes.js sw.js tools.js voice.js engine/app.js engine/matcher.js engine/tools.js engine/widget.js; do node --check $$f || exit 1; done
	python3 -m py_compile engine/build.py engine/md_parser.py
	node tools_test.mjs
	python3 qa.py
	python3 traj.py
	python3 cmdcheck.py
	python3 convcheck.py
	python3 groundcheck.py
	python3 dialogcheck.py
	python3 guardcheck.py
	python3 dashcheck.py
	python3 scenecheck.py
	node scenecheck.mjs
	python3 snippetcheck.py
	python3 seocheck.py
	python3 dedupcheck.py
	python3 choicecheck.py
	python3 releasecheck.py
	python3 factcheck.py
	python3 eolcheck.py --selftest
	python3 badges.py
	node shipcheck.mjs
	node blindcheck.mjs
	node sessioncheck.mjs
	node mcp/check.mjs

check: check-fast
	python3 bench.py

verify:
	python3 build.py
	$(MAKE) check
	node uicheck.mjs
	node netcheck.mjs
	test -z "$$(git status --porcelain)" || { git status --short; exit 1; }

publish:
	rm -rf dist && mkdir -p dist
	python3 build.py --write-version
	cp -R .nojekyll index.html 404.html robots.txt sitemap.xml llms.txt llms-full.txt \
	  style.css ambient.js app.js engine.js fabgpt-assistant.js page.js palette.js pdf-export.js scenes.js sw.js tools.js voice.js \
	  faq-index.json faq-en.json ports.json commands.json dialog.json guard.json ground.json scenes.json search-index.json \
	  brand chunks q en tools comandi percorsi porta diagnostica trasparenza widget embed og dist/ 2>/dev/null || true
	@echo "Assembled clean static site artifact in dist/ (zero Python/test files)"

serve:
	python3 -m http.server 8123
