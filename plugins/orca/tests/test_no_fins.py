"""A part that got no fins says why, once: Orca's supports are on for it, or numpy is missing.

Runs the BUILT plugin against fake_orca, slicing as Orca 2.5.4 does: posSlice runs only for
a part that is really sliced again. Turning Enable support on or off runs only the support
step; rotating a part slices it again (both seen in a real Orca).
"""
import json
import pathlib
import subprocess
import sys

import pytest
import trimesh

import test_plugin as P   # the loaded plugin (SF), its fake Orca and helpers

SF, ORCA, fake_orca = P.SF, P.ORCA, P.fake_orca
STEP, CODE = fake_orca.Step, ORCA.LifecycleEvtCode
WARNING = ORCA.host.ui.NotificationLevel.WarningNotificationLevel
INFO = ORCA.host.ui.NotificationLevel.ImportantNotificationLevel
CUBE = trimesh.load(P.MODELS / "cube.stl")


@pytest.fixture(autouse=True)
def _fresh(monkeypatch):
    """Each test is a new Orca session, with a stub in place of the engine."""
    monkeypatch.setattr(SF, "_NO_FINS", SF.NoFins())
    monkeypatch.setattr(SF, "inject_fins", lambda *a, **k: "1 wall, 2 tines")
    SF._take_notes()
    ORCA.project.clear()


def part(name="arm", supports=True):
    """A part in the open project."""
    po = fake_orca.FakePrintObject(CUBE, P.rot_x(45), layer_height=5.0, name=name,
                                   config={"enable_support": "1" if supports else "0"})
    ORCA.project.append(po.model_object())
    return po


def says(names):
    return (f"Support Fins: no fins on {names}, where Orca's supports are on. To get fins where they are needed, "
            "turn off Enable support, rotate each part a little around Z (or Orca keeps its old slice), and slice again.")


def bare(names):
    return (WARNING, f"Support Fins: no supports and no fins on {names} yet: Orca kept its old slice. "
                     "Rotate each part a little around Z and slice again.")


def supports(po, on):
    po._cfg["enable_support"] = "1" if on else "0"


class Session:
    def __init__(self, **config):
        self.cap = SF.SupportFinsSlicing()
        self.cap._config = json.dumps(config)

    def run(self, sliced=(), support_step=(), code=CODE.Ok):
        """One slicing job -> what it put on screen."""
        ORCA.notifications.clear()
        self.cap.on_lifecycle_event(ORCA.LifecycleEvent.SliceStarted, fake_orca.LifecycleEventContext())
        for step, parts in ((STEP.posSlice, sliced), (STEP.posPerimeters, sliced),
                            (STEP.posSupportMaterial, [*sliced, *support_step])):
            for po in parts:
                self.cap.execute(fake_orca.Ctx(po, step))
        assert ORCA.notifications == [], "nothing may touch the UI from the slicing hook"
        self.cap.on_lifecycle_event(ORCA.LifecycleEvent.SlicingJobComplete, fake_orca.LifecycleEventContext(code))
        return list(ORCA.notifications)


def test_a_part_skipped_for_its_supports_is_named_and_says_what_to_do():
    assert Session().run([part("arm")]) == [(INFO, says("arm"))]


def test_several_skipped_parts_make_one_message():
    assert Session().run([part("arm"), part("leg"), part("arm")]) == [(INFO, says("arm and leg"))]


def test_skipped_parts_share_the_notification_with_the_parts_that_got_fins():
    [(level, text)] = Session().run([part("arm"), part("leg", supports=False)])
    assert level is INFO
    assert text.split("\n")[0].startswith("Support Fins: no fins on arm,")
    assert text.split("\n")[1:] == ["Support Fins, leg: 1 wall, 2 tines"]


def test_the_message_is_not_lost_behind_many_other_parts():
    [(_, text)] = Session().run([part(f"p{i}", supports=False) for i in range(9)] + [part("arm")])
    assert text.startswith("Support Fins: no fins on arm,") and "and 3 more parts (see" in text


@pytest.mark.parametrize("names,want", [
    (["a"], "a"), (["a", "b"], "a and b"), (["a", "b", "c"], "a, b and c"),
    (["a", "a"], "a"),   # maybe copies, and the hook hears of only one of those: no count
    (list("abcde"), "a, b, c, d and more"),
])
def test_part_names(names, want):
    assert "Support Fins: " + SF.supports_on_text(names) == says(want)


def test_a_reslice_does_not_repeat_it_and_a_new_part_is_named_alone():
    s, arm = Session(), part("arm")
    assert len(s.run([arm])) == 1
    assert s.run([arm]) == [] and s.run(support_step=[arm]) == []
    arm.model_object().name = "renamed"   # same part, same id
    assert s.run([arm]) == []
    assert s.run([arm, part("arm")]) == [(INFO, says("arm"))]   # a copy is another part


def test_turning_the_part_another_way_does_not_repeat_it():
    s, arm = Session(), part("arm")
    s.run([arm])
    turned = part("arm")   # Orca makes a new print object of the same model object
    turned._mo = arm._mo
    assert s.run([turned]) == []


def test_it_shows_again_after_supports_go_off_and_back_on():
    s, arm = Session(), part("arm")
    [first] = s.run([arm])
    supports(arm, False)
    [(_, text)] = s.run([arm])
    assert text == "Support Fins, arm: 1 wall, 2 tines"
    supports(arm, True)
    assert s.run([arm]) == [first]
    assert s.run([arm]) == []


def test_it_shows_again_when_only_the_support_step_saw_supports_go_off():
    """Nobody rotated the part, so Orca kept the layers it was skipped with."""
    s, arm = Session(), part("arm")
    [first] = s.run([arm])
    supports(arm, False)
    assert s.run(support_step=[arm]) == [bare("arm")]
    supports(arm, True)
    assert s.run(support_step=[arm]) == [first]
    assert s.run(support_step=[arm]) == [] and s.run([arm]) == []


@pytest.mark.parametrize("code", [CODE.Ok, CODE.Error])
def test_supports_off_without_a_new_slice_says_the_parts_are_bare(code):
    """Also when that slice fails: Orca refuses a part whose first layer only its supports
    filled, and its message advises turning them on again."""
    s, parts = Session(), [part("arm"), part("leg")]
    s.run(parts)
    for _ in range(2):   # once per time supports go off
        for po in parts:
            supports(po, False)
        assert s.run(support_step=parts, code=code) == [bare("arm and leg")]
        assert s.run(code=code) == [] and s.run(support_step=parts, code=code) == []
        for po in parts:
            supports(po, True)
        s.run(support_step=parts)


def test_a_bare_part_is_still_said_after_a_cancelled_slice():
    s, arm = Session(), part("arm")
    s.run([arm])
    supports(arm, False)
    assert s.run(support_step=[arm], code=CODE.Warn) == []
    assert s.run(code=CODE.Error) == [bare("arm")]


@pytest.mark.parametrize("again", ["sliced", "supports on", "deleted", "switched off"])
def test_a_bare_part_is_not_said_once_it_is_no_longer_so(again):
    s, arm = Session(), part("arm")
    s.run([arm])
    supports(arm, False)
    s.run(support_step=[arm], code=CODE.Warn)
    if again == "sliced":
        assert s.run([arm]) == [(INFO, "Support Fins, arm: 1 wall, 2 tines")]
    elif again == "supports on":
        supports(arm, True)
        assert s.run(support_step=[arm]) == [(INFO, says("arm"))]
    elif again == "deleted":
        ORCA.project.clear()
    else:
        s.cap._config = json.dumps({"enabled": False})
    assert s.run() == []


@pytest.mark.parametrize("sliced_again", [True, False])
@pytest.mark.parametrize("config", [{"apply_to": "all"}, {"enabled": False}])
def test_a_part_supports_do_not_decide_for_is_never_called_bare(config, sliced_again):
    s, arm = Session(), part("arm")
    s.run([arm])
    s.cap._config = json.dumps(config)
    if sliced_again:
        s.run([arm])
    supports(arm, False)
    assert s.run(support_step=[arm]) == [] and s.run() == []


def test_supports_off_over_fins_is_not_bare():
    s, arm = Session(), part("arm", supports=False)
    s.run([arm])
    for on in (True, False):
        supports(arm, on)
        assert s.run(support_step=[arm]) == []


@pytest.mark.parametrize("skipped_before", [False, True])
def test_supports_turned_on_over_fins_is_not_called_a_skip(skipped_before):
    """Orca keeps the finned layers, so "no fins on arm" would be wrong."""
    s, arm = Session(), part("arm", supports=skipped_before)
    s.run([arm])
    supports(arm, False)
    s.run([arm])
    supports(arm, True)
    assert s.run(support_step=[arm]) == []


def test_fins_on_every_part_is_not_a_skip():
    [(_, text)] = Session(apply_to="all").run([part("arm")])
    assert text == "Support Fins, arm: 1 wall, 2 tines"


def test_a_cancelled_or_failed_slice_keeps_the_message_for_the_next_one():
    s, arm = Session(), part("arm")
    assert s.run([arm], code=CODE.Warn) == []
    assert s.run(code=CODE.Error) == []
    [(_, text)] = s.run()   # the part is already sliced: no hook runs for it
    assert "no fins on arm" in text
    assert s.run() == []


def test_supports_turned_off_after_a_cancelled_slice_replaces_the_message():
    s, arm = Session(), part("arm")
    s.run([arm], code=CODE.Warn)
    supports(arm, False)
    assert s.run(support_step=[arm]) == [bare("arm")]


def test_a_part_gone_since_a_cancelled_slice_is_not_named():
    """Its project was closed, or it was deleted: no hook runs for it again."""
    s, arm, leg = Session(), part("arm"), part("leg")
    s.run([arm, leg], code=CODE.Warn)
    ORCA.project.remove(arm.model_object())
    assert s.run() == [(INFO, says("leg"))]
    s.run([part("foot")], code=CODE.Warn)
    ORCA.project[:] = []   # another project
    assert s.run([part("new", supports=False)]) == [(INFO, "Support Fins, new: 1 wall, 2 tines")]


def test_a_message_orca_could_not_show_is_not_counted_as_shown(monkeypatch):
    s, arm = Session(), part("arm")
    with monkeypatch.context() as m:
        m.setattr(ORCA.host.ui, "push_notification", lambda *a, **k: 1 / 0)
        assert s.run([arm]) == []
    assert len(s.run()) == 1


def test_fins_switched_off_in_the_settings_says_nothing(monkeypatch):
    s, arm = Session(enabled=False), part("arm")
    assert s.run([arm, part("leg", supports=False)]) == []
    supports(arm, False)
    assert s.run(support_step=[arm]) == []
    monkeypatch.setattr(SF, "np", None)
    assert s.run([arm]) == []


@pytest.mark.parametrize("numpy", [True, False])
def test_switching_fins_off_drops_a_message_a_cancelled_slice_left(monkeypatch, numpy):
    s, arm = Session(), part("arm")
    if not numpy:
        monkeypatch.setattr(SF, "np", None)
    s.run([arm], code=CODE.Warn)
    s.cap._config = json.dumps({"enabled": False})
    assert s.run() == [], "no hook ran for the part"
    s.cap._config = "{}"
    assert s.run() == [], "dropped, not kept for later"


@pytest.mark.parametrize("code", [CODE.Ok, CODE.Error])
def test_a_missing_numpy_is_one_warning_for_all_parts_and_once(monkeypatch, code):
    monkeypatch.setattr(SF, "np", None)
    s = Session()
    parts = [part("arm"), part("leg", supports=False)]
    [(level, text)] = s.run(parts, code=code)
    assert level is WARNING
    assert text == "Support Fins: " + SF.NUMPY_MISSING
    assert "no fins on" not in text, "turning supports off would not bring fins"
    assert text.count("with the internet on") == 2, "opening Orca again is what installs numpy"
    assert s.run(parts) == [] and s.run([part("new")]) == []


def test_the_plugin_loads_and_warns_with_no_numpy_at_all():
    """In a Python that can't import numpy: nothing on this path may need it."""
    code = """
import enum, importlib.util, json, sys, types
sys.modules["numpy"] = None   # import numpy raises ImportError
E = lambda name, *members: enum.Enum(name, list(members))
shown = []
o = types.ModuleType("orca")
class Base:
    def get_config(self): return "{}"
class Result:
    success = staticmethod(lambda m="": m)
    failure = staticmethod(lambda s, m: m)
o.base, o.plugin, o.register_capability = object, (lambda c: c), (lambda c: None)
o.ExecutionResult, o.PluginResult = Result, E("R", "RecoverableError")
o.slicing = types.SimpleNamespace(SlicingPipelineCapabilityBase=Base, Step=E("S", "posSlice", "posSupportMaterial"))
o.script = types.SimpleNamespace(ScriptPluginCapabilityBase=Base)
o.LifecycleEvent, o.LifecycleEvtCode = E("L", "SliceStarted", "SlicingJobComplete"), E("C", "Ok", "Error", "Warn")
levels = E("N", "ImportantNotificationLevel", "WarningNotificationLevel", "SeriousWarningNotificationLevel")
o.host = types.SimpleNamespace(ui=types.SimpleNamespace(NotificationLevel=levels,
                               push_notification=lambda level, text: shown.append([level.name, text])))
sys.modules["orca"] = o
spec = importlib.util.spec_from_file_location("support_fins_orca", sys.argv[1])
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
m._write_log = lambda e: None
class Obj:
    name = "arm"
    def id(self): return 7
    def model_object(self): return self
    def config_value(self, k): return "0"
cap = m.SupportFinsSlicing()
result = cap.execute(types.SimpleNamespace(step=o.slicing.Step.posSlice, object=Obj()))
cap.on_lifecycle_event(o.LifecycleEvent.SlicingJobComplete, types.SimpleNamespace(code=o.LifecycleEvtCode.Ok))
print(json.dumps([result, shown]))
"""
    built = pathlib.Path(SF.__file__)
    run = subprocess.run([sys.executable, "-c", code, str(built)], capture_output=True, text=True, timeout=60)
    assert run.returncode == 0, run.stderr
    result, shown = json.loads(run.stdout)
    assert "numpy" in result and shown == [["WarningNotificationLevel", "Support Fins: " + SF.NUMPY_MISSING]]
