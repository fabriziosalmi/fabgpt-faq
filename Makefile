.PHONY: build og check check-fast serve verify

build:
	python3 build.py

og:
	python3 og_gen.py

check-fast:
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

check: check-fast
	python3 bench.py

verify: build check
	git diff --exit-code --stat

serve:
	python3 -m http.server 8123
