"""A process preset that doesn't list Support Fins is told so (src/not_on.py), in the
built plugin against fake_orca."""
import json
from types import SimpleNamespace

import pytest

import fake_orca
from test_plugin import ORCA, SF

OURS = "support_fins_orca;;Support Fins"
EV, CODE = ORCA.LifecycleEvent, ORCA.LifecycleEvtCode
WARNING = ORCA.host.ui.NotificationLevel.WarningNotificationLevel


def says(name="0.20mm Standard"):
    return (WARNING, f'Support Fins is not on in the process preset "{name}". To get fins, open Plugins, '
                     "click the play button next to Turn on Support Fins, then slice.")


@pytest.fixture(autouse=True)
def log(monkeypatch, tmp_path):
    """A new Orca install: nothing remembered, an unlisted preset."""
    lines = []
    monkeypatch.setattr(SF, "_write_log", lines.append)
    monkeypatch.setattr(SF, "_SLICING", None)
    monkeypatch.setattr(SF, "_NO_FINS", SF.NoFins())
    monkeypatch.setattr(SF, "_TOLD", SF.Memory(str(tmp_path / "notice.json")))
    monkeypatch.setattr(ORCA.host, "preset_bundle", None, raising=False)   # put back after
    monkeypatch.setattr(ORCA.host, "preset", None, raising=False)
    ORCA.use_presets(fake_orca.FakePresets())
    SF._take_notes()
    ORCA.notifications.clear()
    return lines


def use(*args, **kw):
    return ORCA.use_presets(fake_orca.FakePresets(*args, **kw))


def event(kind, code=CODE.Ok, **config):
    """-> what the event put on screen."""
    ORCA.notifications.clear()
    cap = SF.SupportFinsSlicing()
    cap._config = json.dumps(config)
    cap.on_lifecycle_event(kind, fake_orca.LifecycleEventContext(code))
    return list(ORCA.notifications)


def add(**config):
    return event(EV.ObjectAdded, **config)


def done(code=CODE.Ok, **config):
    return event(EV.SlicingJobComplete, code, **config)


def restart(monkeypatch):
    monkeypatch.setattr(SF, "_TOLD", SF.Memory(SF._TOLD.path))


def test_adding_a_part_says_it_once_for_a_project_of_many(log, monkeypatch):
    assert add() == [says()]
    assert add() == [] and add() == [] and done() == []
    restart(monkeypatch)
    assert add() == [] and done() == []
    assert [e["preset"] for e in log if e.get("notice") == "not on"] == ["0.20mm Standard"]


def test_a_missed_add_is_said_after_a_finished_slice_only():
    assert done(CODE.Warn) == [] and done(CODE.Error) == [] and event(EV.SliceStarted) == []
    assert done() == [says()]


def test_each_preset_is_told_once():
    add()
    use(name="0.12mm Fine")
    assert add() == [says("0.12mm Fine")]
    use()
    assert add() == []


def test_a_listed_preset_is_left_alone_supports_on_or_off():
    p = use('"Support Fins"', f'"{OURS}"', enable_support="1")
    assert add() == [] and done() == [] and not p.writes and p.config == p.saved


def test_a_listed_preset_with_no_link_gets_fins_so_nothing_is_said():
    """Orca resolves a listed name to the loaded plugin when "plugins" doesn't have it."""
    use('"Support Fins"', "")
    assert add() == [] and done() == []


def test_a_preset_linked_to_another_install_is_told_to_turn_on():
    p = use('"Support Fins"', '"Support Fins;u-9;Support Fins"')
    [(_, text)] = add()
    assert "lists Support Fins but is not linked to this install" in text and "play button next to Turn on" in text
    assert not p.writes and add() == []


def test_a_resin_printer_is_told_nothing():
    p = use()
    p.current_printer_preset = lambda: SimpleNamespace(config_value={"printer_technology": "SLA"}.get)
    assert add() == [] and done() == []
    p.current_printer_preset = lambda: SimpleNamespace(config_value={"printer_technology": "FFF"}.get)
    assert add() == [says()]


def test_only_the_preset_is_read():
    p = use('"Decoy"', '"one;;Decoy"')
    assert add() == [says()] and not p.writes and p.config == p.saved


def test_fins_off_in_the_settings_says_nothing_and_remembers_nothing():
    assert add(enabled=False) == [] and done(enabled=False) == [] and add(enabled="0") == []
    assert add() == [says()]


def test_turn_off_silences_its_preset_for_good(monkeypatch):
    use('"Support Fins"', f'"{OURS}"')
    SF.TurnOffSupportFins().execute()
    assert add() == [] and done() == []
    restart(monkeypatch)
    assert add() == []


def test_turn_off_on_a_preset_never_on_silences_it_too():
    SF.TurnOffSupportFins().execute()
    assert add() == []


@pytest.mark.parametrize("first", [SF.TurnOffSupportFins, None])
def test_turn_on_forgets_so_losing_it_again_is_said_once(first, monkeypatch):
    if first:
        first().execute()
    else:
        add()
    SF.TurnOnSupportFins().execute()
    assert add() == [] and done() == []
    use()   # the change was never saved
    restart(monkeypatch)
    assert add() == [says()] and add() == []


def test_a_turn_off_that_failed_silences_nothing():
    p = use('"Support Fins"', f'"{OURS}"')
    p.fail = RuntimeError("no")
    SF.TurnOffSupportFins().execute()
    use()
    assert add() == [says()]


@pytest.mark.parametrize("content", ["{broken", "[1]", ""])
def test_a_broken_file_is_replaced(content, monkeypatch):
    with open(SF._TOLD.path, "w") as f:
        f.write(content)
    assert add() == [says()]
    restart(monkeypatch)
    assert add() == []


def test_a_file_that_cannot_be_written_means_once_per_session(monkeypatch, tmp_path):
    monkeypatch.setattr(SF, "_TOLD", SF.Memory(str(tmp_path / "no such folder" / "notice.json")))
    assert add() == [says()] and add() == [] and done() == []
    SF.TurnOffSupportFins().execute()
    restart(monkeypatch)
    assert add() == [says()]


def test_it_is_kept_above_the_folder_a_cloud_update_replaces(monkeypatch):
    for install in ("/d/orca_plugins/_subscribed/me/u-42/support_fins_orca.py",
                    "/d/orca_plugins/support_fins_orca/support_fins_orca.py"):
        monkeypatch.setattr(SF, "__file__", install)
        assert SF.Memory().path.replace("\\", "/").endswith("/d/orca_plugins/support_fins_notice.json")


def test_no_preset_to_read_breaks_nothing(log, monkeypatch):
    monkeypatch.setattr(ORCA.host, "preset_bundle", None)
    SF._note(None, "still said", "info")
    assert [t for _, t in done()] == ["Support Fins, part: still said"]
    assert add() == [] and any("notice_error" in e for e in log)


def test_the_results_of_a_slice_still_show_beside_it():
    SF._note(None, "1 wall", "info")
    assert [t for _, t in done()] == ["Support Fins, part: 1 wall", says()[1]]
