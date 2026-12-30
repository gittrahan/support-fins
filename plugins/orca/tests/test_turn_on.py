"""The turn-on and turn-off actions (src/turn_on.py) in the built plugin, against
fake_orca's process preset."""
import json

import pytest

import fake_orca
from test_plugin import ORCA, SF

OURS = "support_fins_orca;;Support Fins"
KEY = "slicing_pipeline_plugin"


@pytest.fixture(autouse=True)
def _fresh(monkeypatch, tmp_path):
    monkeypatch.setattr(SF, "_TOLD", SF.Memory(str(tmp_path / "notice.json")))
    ORCA.notifications.clear()
    lines = []
    monkeypatch.setattr(SF, "_write_log", lines.append)
    monkeypatch.setattr(SF, "_SLICING", None)
    yield lines


def click(cls):
    """One click -> (status name, message, notification level); both places say the same."""
    ORCA.notifications.clear()
    res = cls().execute()
    [(level, text)] = ORCA.notifications
    assert text == res.message
    return res.status.name, res.message, level.name


def on():
    return click(SF.TurnOnSupportFins)


def off():
    return click(SF.TurnOffSupportFins)


def test_on_then_again_then_off_from_an_empty_list(_fresh):
    p = ORCA.use_presets(fake_orca.FakePresets())
    assert on() == ("Success", 'Support Fins is on in the process preset "0.20mm Standard". '
                               "Save the preset to keep it on.", "ImportantNotificationLevel")
    assert p.config[KEY] == '"Support Fins"' and p.config["plugins"] == f'"{OURS}"'
    before = dict(p.config)
    assert "already on" in on()[1] and p.config == before
    assert off() == ("Success", 'Support Fins is off in the process preset "0.20mm Standard".',
                     "ImportantNotificationLevel"), "back as it was saved: nothing to save"
    assert p.config == p.saved
    assert "already off" in off()[1]
    assert [e["done"] for e in _fresh] == ["added", "already on", "removed", "already off"]


def test_other_plugins_stay_listed_and_linked_in_order():
    others, links = '"Decoy One";"Decoy \\"Two\\""', '"one;u-1;Decoy One";"two;;Decoy \\"Two\\""'
    p = ORCA.use_presets(fake_orca.FakePresets(others, links))
    p.loaded.update({"Decoy One": "one;u-1;Decoy One", 'Decoy "Two"': 'two;;Decoy "Two"'})
    on()
    assert p.config[KEY] == others + ';"Support Fins"' and p.config["plugins"] == f'{links};"{OURS}"'
    off()
    assert p.config == p.saved


def test_already_on_writes_nothing_even_when_another_listed_plugin_is_not_loaded():
    """Writing the list would drop the other plugin's reference (its cloud uuid with it)."""
    p = ORCA.use_presets(fake_orca.FakePresets('"Gone";"Support Fins"', f'"gone;u-9;Gone";"{OURS}"'))
    assert "already on" in on()[1] and not p.writes and p.config == p.saved


def test_a_cloud_install_is_known_by_its_folder(monkeypatch):
    p = ORCA.use_presets(fake_orca.FakePresets('"Support Fins"', '"Support Fins;u-42;Support Fins"'))
    p.loaded["Support Fins"] = "Support Fins;u-42;Support Fins"
    monkeypatch.setattr(SF, "__file__", "/orca_plugins/_subscribed/me/u-42/support_fins_orca.py")
    assert "already on" in on()[1] and not p.writes
    monkeypatch.setattr(SF, "__file__", "/orca_plugins/x/renamed.py")   # not known: written, still right
    assert "already on" in on()[1] and p.writes and p.config == p.saved


def test_a_link_to_a_local_copy_is_not_the_cloud_install(monkeypatch):
    """From a hand-installed copy to the cloud one: same file name, but Orca finds a cloud
    plugin by its uuid only, so the old link would run nothing."""
    p = ORCA.use_presets(fake_orca.FakePresets('"Support Fins"', f'"{OURS}"'))
    p.loaded["Support Fins"] = "Support Fins;u-42;Support Fins"
    monkeypatch.setattr(SF, "__file__", "/orca_plugins/_subscribed/me/u-42/support_fins_orca.py")
    assert "not linked to this install" in on()[1]
    assert p.config["plugins"] == '"Support Fins;u-42;Support Fins"'


def test_turning_off_says_when_the_presets_own_settings_go_too():
    mine = json.dumps([{"capability": "Support Fins", "cap_config": {"gap": 0.3}}])
    ORCA.use_presets(fake_orca.FakePresets('"Support Fins"', f'"{OURS}"', print_plugin_config_overrides=mine))
    assert "settings kept in this preset went with it" in off()[1]


def test_a_saved_preset_that_has_us_is_left_as_saved():
    p = ORCA.use_presets(fake_orca.FakePresets('"Support Fins"', f'"{OURS}"'))
    status, text, _ = on()
    assert status == "Success" and "already on" in text and "Save" not in text and not p.is_dirty


@pytest.mark.parametrize("links", ['"Support Fins;some-other-uuid;Support Fins"', ""])
def test_a_preset_not_linked_to_this_install_is_relinked(links):
    """Named in the list, but a slice looks for another install (with no link at all, it
    goes by the name)."""
    p = ORCA.use_presets(fake_orca.FakePresets('"Support Fins"', links))
    _, text, _ = on()
    assert p.config["plugins"] == f'"{OURS}"'
    assert "not linked to this install" in text and "Save the preset" in text


class _Slicing:
    def __init__(self, **cfg):
        self.cfg = cfg

    def get_config(self):
        return json.dumps(self.cfg)


@pytest.mark.parametrize("cfg,supports,says,level", [
    ({}, "1", "Orca's own supports are on", "WarningNotificationLevel"),
    # Orca keeps a skipped part's old slice when only its supports go off
    ({}, "1", "turn off Enable support, and rotate any part already sliced", "WarningNotificationLevel"),
    ({}, "0", None, "ImportantNotificationLevel"),
    ({"apply_to": "all"}, "1", None, "ImportantNotificationLevel"),   # every part gets fins then
    ({"enabled": False}, "1", "turned off in its own settings", "WarningNotificationLevel"),
])
def test_on_says_what_would_still_keep_fins_away(monkeypatch, cfg, supports, says, level):
    SF.SupportFinsSlicing.on_load(_Slicing(**cfg))
    ORCA.use_presets(fake_orca.FakePresets(enable_support=supports))
    status, text, got = on()
    assert (status, got) == ("Success", level)
    assert says in text if says else ("supports" not in text and "settings" not in text)


@pytest.mark.parametrize("click_it,word", [(on, "on"), (off, "off")])
def test_a_problem_is_skipped_never_failed(_fresh, click_it, word):
    """Orca unloads the whole plugin, fins included, when a script raises or returns a failure."""
    p = ORCA.use_presets(fake_orca.FakePresets('"Support Fins"' if word == "off" else ""))
    p.fail = RuntimeError("OrcaSlicer is closing")
    status, text, level = click_it()
    assert (status, level) == ("Skipped", "WarningNotificationLevel")
    assert f"could not be turned {word}: OrcaSlicer is closing" in text and "Slicing Pipeline Plugin" in text
    assert _fresh[-1]["error"] == "RuntimeError: OrcaSlicer is closing"


def test_an_orca_without_the_preset_api_or_notifications_is_skipped(_fresh, monkeypatch):
    monkeypatch.delattr(ORCA.host, "preset_bundle", raising=False)
    monkeypatch.setattr(ORCA.host.ui, "push_notification", lambda *a: (_ for _ in ()).throw(RuntimeError("closing")))
    assert SF.TurnOnSupportFins().execute().status.name == "Skipped"
    assert _fresh[-1]["notification_error"] == "RuntimeError: closing"


def test_a_change_orca_drops_is_not_reported_as_done(monkeypatch):
    p = ORCA.use_presets(fake_orca.FakePresets())
    monkeypatch.setattr(p, "update", lambda key, value: None)
    assert on()[0] == "Skipped"


def test_a_list_that_cannot_be_read_is_never_rewritten():
    p = ORCA.use_presets(fake_orca.FakePresets('"Decoy One";"broken'))
    assert on()[0] == "Skipped" and not p.writes


@pytest.mark.parametrize("text,names", [
    ("", []), (None, []), ('"A"', ["A"]), ("A;B c", ["A", "B c"]), ('"A" ; "B"', ["A", "B"]),
    (r'"say \"hi\"";"back\\slash"', ['say "hi"', "back\\slash"]), (r'"two\nlines"', ["two\nlines"]),
])
def test_the_list_reads_as_orca_writes_it(text, names):
    assert SF.split_names(text) == names
    assert SF.split_names(SF.join_names(names)) == names
