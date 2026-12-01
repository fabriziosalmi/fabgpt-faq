.PHONY: build og check check-fast serve verify

build:
	python3 build.py

og:
	python3 og_gen.py

check-fast:
	for f in ambient.js app.js engine.js fabgpt-assistant.js page.js palette.js pdf-export.js scenes.js sw.js tools.js voice.js; do node --check $$f || exit 1; done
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
	python3 snippetcheck.py
	python3 seocheck.py
	python3 dedupcheck.py
	python3 factcheck.py
	python3 badges.py
	node shipcheck.mjs
	node blindcheck.mjs
	node sessioncheck.mjs
	node mcp/check.mjs

check: check-fast
	python3 bench.py

verify:
	TZ=UTC python3 build.py
	$(MAKE) check
	git diff --exit-code --stat

serve:
	python3 -m http.server 8123
