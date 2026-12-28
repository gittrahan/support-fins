"""A slice must not import a module or open anything outside the plugin's own folder.

Orca runs the slice on its own worker thread and judges each file, socket, process and
thread a plugin opens there; while the plugin loads it judges nothing. So whatever the
plugin needs, it loads with the plugin. This is stricter than Orca, which also allows
reads in its data folder, where it installs numpy.
"""
import json
import pathlib
import shutil
import subprocess
import sys

import pytest

HERE = pathlib.Path(__file__).resolve().parent
BUILT = HERE.parent / "build" / "support_fins_orca.py"


@pytest.fixture(scope="module")
def audit(tmp_path_factory):
    if not BUILT.exists():
        pytest.skip("run plugins/orca/build.py first")
    # its own folder, as in Orca: the plugin writes its log beside itself
    plugin = shutil.copy(BUILT, tmp_path_factory.mktemp("SupportFins"))
    run = subprocess.run([sys.executable, str(HERE / "slice_audit.py"), str(plugin)],
                         capture_output=True, text=True, timeout=120)
    assert run.returncode == 0, run.stderr
    return json.loads(run.stdout)


def test_the_slices_really_ran(audit):
    """Else the checks below would pass on a plugin that did nothing."""
    for part in ("tilted box", "elephant foot", "full coverage"):
        assert "tines" in audit["results"][part] and "0 tines" not in audit["results"][part], audit["results"]
    assert "sparkle" in audit["results"]["refused config"]
    assert len(audit["notes"]) == 1 and audit["page"] > 1000


def test_a_slice_imports_nothing(audit):
    assert audit["imported"] == []


def test_a_slice_opens_nothing(audit):
    assert audit["events"] == []
