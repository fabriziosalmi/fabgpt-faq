#!/usr/bin/env python3
"""release.py gate: a tag cites itself, and nothing else can be tagged.

Every case runs in a scratch repository with its own origin."""
import contextlib
import io
import os
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

import release

CITATION = (release.ROOT / "CITATION.cff").read_text(encoding="utf-8")
# The developer's git configuration (signing, hooks, identity) stays out of it.
os.environ.update({
    "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull,
    "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.org",
    "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.org",
})


class Release(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        origin = Path(folder.name) / "origin.git"
        self.root = Path(folder.name) / "work"
        subprocess.run(["git", "init", "-q", "--bare", origin], check=True)
        subprocess.run(["git", "init", "-q", "-b", "main", self.root], check=True)
        self.git("remote", "add", "origin", str(origin))
        self.cite(CITATION)
        self.edit("version", "1.2.9")
        self.land()
        self.git("tag", "v1.2.9")
        self.git("push", "-q", "origin", "v1.2.9")

    def git(self, *arguments):
        return subprocess.run(["git", *arguments], cwd=self.root, check=True, capture_output=True, text=True).stdout

    def cite(self, text):
        (self.root / "CITATION.cff").write_text(text, encoding="utf-8")

    def citation(self):
        return (self.root / "CITATION.cff").read_text(encoding="utf-8")

    def edit(self, field, value):
        text, count = re.subn(rf'(?m)^{field}: ".*"$', f'{field}: "{value}"', self.citation())
        self.assertEqual(count, 1)
        self.cite(text)

    def land(self):
        self.git("add", "-A")
        self.git("commit", "-q", "-m", "x")
        self.git("push", "-q", "origin", "main")

    def run_release(self, *arguments):
        """The exit status and what was printed."""
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            return release.main(list(arguments), self.root), out.getvalue()

    def refused(self, reason, *arguments):
        before = self.citation(), self.git("tag")
        status, output = self.run_release(*arguments)
        self.assertEqual(status, 1, output)
        self.assertIn(reason, output)
        self.assertEqual((self.citation(), self.git("tag")), before)

    def test_this_repository_names_one_version_and_one_day(self):
        release.cited(release.ROOT)

    def test_a_release_cites_itself(self):
        before = self.citation().splitlines()
        self.assertEqual(self.run_release("bump", "1.2.10")[0], 0)
        self.assertEqual(self.citation().splitlines(), [
            'version: "1.2.10"' if line.startswith("version:")
            else f'date-released: "{release.today()}"' if line.startswith("date-released:")
            else line for line in before])
        self.land()
        self.assertEqual(self.run_release("tag", "a title")[0], 0)
        self.assertIn('version: "1.2.10"', self.git("show", "v1.2.10:CITATION.cff"))
        self.assertIn("v1.2.10: a title", self.git("tag", "-n1", "-l", "v1.2.10"))
        self.assertNotIn("v1.2.10", self.git("ls-remote", "--tags", "origin"))
        self.assertEqual(self.run_release("verify", "v1.2.10")[0], 0)

    def test_bump_refuses_what_does_not_follow_the_newest_tag(self):
        for version in ("1.2.9", "1.2.8", "0.9.9"):
            self.refused("does not follow v1.2.9", "bump", version)
        for version in ("v1.3.0", "1.3", "1.3.0-rc1"):
            self.refused("not a version", "bump", version)

    def test_tag_refuses_a_version_already_released(self):
        self.edit("date-released", release.today())
        self.git("commit", "-q", "--allow-empty", "-am", "x")
        self.git("push", "-q", "origin", "main")
        self.git("tag", "-d", "v1.2.9")
        self.refused("already released", "tag", "a title")

    def test_tag_refuses_another_day(self):
        self.edit("version", "1.3.0")
        self.edit("date-released", "2001-01-01")
        self.land()
        self.refused("says 2001-01-01", "tag", "a title")

    def test_tag_refuses_what_is_not_the_main_of_origin(self):
        self.run_release("bump", "1.3.0")
        self.refused("clean main", "tag", "a title")
        self.git("commit", "-q", "-am", "x")
        self.refused("not the main of origin", "tag", "a title")
        self.git("push", "-q", "origin", "main")
        self.git("switch", "-q", "-c", "topic")
        self.refused("clean main", "tag", "a title")

    def test_verify_refuses_a_tag_of_another_version(self):
        self.refused("names 1.2.9", "verify", "v1.3.0")

    def test_a_missing_or_repeated_line_is_refused(self):
        whole = self.citation()
        for field in ("version", "date-released"):
            for count in (0, 2):
                self.cite(re.sub(rf"(?m)^{field}: .*\n", lambda line, n=count: line[0] * n, whole))
                for arguments in (("bump", "1.3.0"), ("tag", "a title"), ("verify", "v1.2.9")):
                    self.refused(f"{count} lines like {field}", *arguments)


if __name__ == "__main__":
    unittest.main()
