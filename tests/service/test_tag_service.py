import runpy
import unittest
from pathlib import Path
from unittest.mock import patch

publish = runpy.run_path(str(Path(__file__).parents[2] / "scripts/tag-service.py"))[
    "publish"
]
SHA = "b" * 40
REPO = "ghcr.io/team/app"
DIGEST = "sha256:" + "a" * 64
RECORD = {
    "version": "v1.0.0",
    "digest": DIGEST,
    "repository": REPO,
    "source": "https://github.com/team/app",
}


class TagTest(unittest.TestCase):
    def test_publish_and_preview(self):
        for apply in (False, True):
            with patch("subprocess.check_output") as run:
                run.side_effect = [
                    "git@github.com:team/app.git",
                    SHA,
                    DIGEST,
                    "",
                    "",
                    "",
                    "",
                    DIGEST,
                ]
                publish(RECORD, SHA, apply)
                self.assertEqual(run.call_count, 8 if apply else 5)
                if apply:
                    self.assertEqual(
                        run.call_args_list[6].args[0],
                        ("crane", "tag", REPO + "@" + DIGEST, "v1.0.0"),
                    )

    def test_mismatch(self):
        with patch("subprocess.check_output") as run:
            run.side_effect = [RECORD["source"], SHA, DIGEST, "", "v1.0.0", "other"]
            with self.assertRaises(SystemExit):
                publish(RECORD, SHA, True)
            self.assertEqual(run.call_count, 6)

    def test_retry_after_git_push_only_adds_missing_image_tag(self):
        with patch("subprocess.check_output") as run:
            run.side_effect = [RECORD["source"], SHA, DIGEST, SHA, "", "", DIGEST]
            publish(RECORD, SHA, True)
            writes = [
                call.args[0]
                for call in run.call_args_list
                if call.args[0][1] in ("push", "tag")
            ]
            self.assertEqual(writes, [("crane", "tag", REPO + "@" + DIGEST, "v1.0.0")])

    def test_git_tag_conflict_stops_before_publishing(self):
        with patch("subprocess.check_output") as run:
            run.side_effect = [RECORD["source"], SHA, DIGEST, "c" * 40]
            with self.assertRaisesRegex(SystemExit, "Git tag already exists"):
                publish(RECORD, SHA, True)
            self.assertEqual(run.call_count, 4)
