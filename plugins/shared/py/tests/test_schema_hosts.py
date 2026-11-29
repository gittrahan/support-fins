"""Each plugin's copy of options.json is its own (plugins/shared/bundle.py write_schema):
an option for some hosts only -- Bridge counterbores, whose steps the host must take off
the part -- is left out of every host that doesn't."""
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from bundle import schema_for, write_schema  # noqa: E402

RAW = json.loads((ROOT / "engine" / "options.json").read_text(encoding="utf-8"))


def keys(schema):
    return {o["key"] for o in schema["options"]}


def test_host_only_options_stay_out_of_other_hosts(tmp_path):
    limited = {o["key"]: o["hosts"] for o in RAW["options"] if "hosts" in o}
    assert "bridgeCounterbores" in limited
    for host in ("cura", "blender", "freecad", "rhino", "orca", "fusion", "solidworks"):
        out = tmp_path / f"{host}.json"
        write_schema(out, host)
        got = keys(json.loads(out.read_text(encoding="utf-8")))
        for key, hosts in limited.items():
            assert (key in got) == (host in hosts), (host, key)
        assert got == keys(RAW) - {k for k, h in limited.items() if host not in h}
    assert "bridgeCounterbores" in keys(schema_for(RAW, "cli"))

