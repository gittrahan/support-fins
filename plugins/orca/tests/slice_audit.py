"""Slices parts with the built plugin in a clean interpreter and prints, as JSON, the
modules it imported and the files, sockets, processes and threads it opened DURING the slices.

  python slice_audit.py path/to/support_fins_orca.py

Run by test_slice_opens_nothing.py in its own process: the other tests' fake_orca imports trimesh
and shapely, which load most of numpy first and hide an import the plugin leaves for the
slice. So this file has its own small stand-in for Orca, on numpy alone.
"""
import enum
import importlib.util
import json
import pathlib
import sys
import types

PLUGIN = pathlib.Path(sys.argv[1]).resolve()
UNIT = 1e-6
# the kinds of audit event Orca's PluginAuditManager judges (files, network, processes, threads)
WATCHED = ("open", "os.", "shutil.", "socket.", "http.", "urllib.", "subprocess.", "_winapi.",
           "_thread.start", "tempfile.", "glob.", "pathlib.", "ctypes.dlopen")
recording, events = False, []


def audit(event, args):
    if recording and event.startswith(WATCHED):
        # its own folder is fine: the log goes there
        if args and isinstance(args[0], str) and pathlib.Path(args[0]).parent == PLUGIN.parent:
            return
        events.append(f"{event} {args!r}"[:300])


sys.addaudithook(audit)


class Result(enum.Enum):
    Success = 0
    RecoverableError = 1


class ExecutionResult:
    def __init__(self, status, message=""):
        self.status, self.message = status, message

    success = classmethod(lambda cls, message="": cls(Result.Success, message))
    failure = classmethod(lambda cls, status, message="": cls(status, message))


class Capability:
    config = "{}"

    def get_config(self):
        return self.config


class ExPolygon:
    """Areas are real; pieces never fuse or shrink, which the plugin allows for."""

    def __init__(self, contour, holes=()):
        self.contour, self.holes = Ring(contour), [Ring(h) for h in holes]

    def area(self):
        return self.contour.area() - sum(h.area() for h in self.holes)

    def offset(self, delta):
        return [self]

    def union_ex(self, other):
        return [self, other]

    def diff_ex(self, other):
        return [self]


class Ring:
    def __init__(self, pts):
        self.pts = pts.pts if isinstance(pts, Ring) else pts

    def as_array(self):
        return self.pts

    def area(self):
        x, y = self.pts[:, 0].astype(float), self.pts[:, 1].astype(float)
        return abs(float((x * np.roll(y, -1) - y * np.roll(x, -1)).sum())) / 2


class Slices:
    def __init__(self):
        self.surfaces = []

    def set(self, polys, kind):
        self.surfaces = []
        self.append(polys, kind)

    def append(self, polys, kind):
        self.surfaces += [types.SimpleNamespace(surface_type=kind, expolygon=p) for p in polys]


class Layer:
    def __init__(self, i, height):
        self.slice_z, self.print_z, self.height = (i + 0.5) * height, (i + 1) * height, height
        self.region = types.SimpleNamespace(slices=Slices())

    def regions(self):
        return [self.region]

    def make_slices(self):
        pass


class PrintObject:
    def __init__(self, name, verts, tris, config):
        lo, hi = verts.min(axis=0), verts.max(axis=0)
        self.config, half = config, (hi - lo)[:2] / 2 / UNIT
        self.box = (-half[0], -half[1], half[0], half[1])
        self.stack = [Layer(i, 0.2) for i in range(int((hi - lo)[2] / 0.2))]
        for layer in self.stack[5:]:   # some of the part's own slice for the fins to meet
            layer.region.slices.append([ExPolygon((np.array([[-1, -1], [1, -1], [1, 1], [-1, 1]]) / UNIT).astype(np.int64))],
                                       "part")
        mesh = types.SimpleNamespace(vertices=lambda: verts, triangles=lambda: tris)
        volume = types.SimpleNamespace(is_model_part=lambda: True, mesh=lambda: mesh, matrix=lambda: np.eye(4))
        self.model = types.SimpleNamespace(name=name, volumes=lambda: [volume])

    def id(self):
        return 1

    def model_object(self):
        return self.model

    def trafo(self):
        return np.eye(4)

    def bounding_box(self):
        return self.box

    def layers(self):
        return self.stack

    def config_value(self, key):
        return self.config.get(key)


notes = []
orca = types.ModuleType("orca")
orca.PluginResult, orca.ExecutionResult, orca.base = Result, ExecutionResult, object
orca.plugin, orca.register_capability = (lambda cls: cls), (lambda cls: None)
orca.LifecycleEvent = enum.Enum("LifecycleEvent", "SliceStarted SlicingJobComplete")
orca.LifecycleEvtCode = enum.Enum("LifecycleEvtCode", "Ok Error")
orca.slicing = types.SimpleNamespace(SlicingPipelineCapabilityBase=Capability, unscale=lambda v: v * UNIT,
                                     Step=enum.Enum("Step", "posSlice"))
orca.script = types.SimpleNamespace(ScriptPluginCapabilityBase=Capability)
levels = enum.Enum("Level", "ImportantNotificationLevel WarningNotificationLevel SeriousWarningNotificationLevel")
orca.host = types.SimpleNamespace(
    app_info=dict, ExPolygon=ExPolygon, SurfaceType=types.SimpleNamespace(stInternal="internal"),
    ui=types.SimpleNamespace(NotificationLevel=levels, push_notification=lambda level, text: notes.append(text)))
sys.modules["orca"] = orca

spec = importlib.util.spec_from_file_location("support_fins_orca", PLUGIN)
plugin = importlib.util.module_from_spec(spec)
spec.loader.exec_module(plugin)   # Orca judges nothing while a plugin loads
np = plugin.np                    # not imported here, so numpy is only as loaded as the plugin leaves it

SQUARE = np.array([[0, 0], [1, 0], [1, 1], [0, 1]], dtype=float)
BOX = np.array([(0, 2, 1), (0, 3, 2), (4, 5, 6), (4, 6, 7), (0, 1, 5), (0, 5, 4),
                (1, 2, 6), (1, 6, 5), (2, 3, 7), (2, 7, 6), (3, 0, 4), (3, 4, 7)])


def tilted_box(size, deg):
    v = np.array([[x, y, z] for z in (0, 1) for x, y in SQUARE]) * size
    a = np.radians(deg)
    return v @ np.array([[1, 0, 0], [0, np.cos(a), np.sin(a)], [0, -np.sin(a), np.cos(a)]])


PARTS = [("tilted box", tilted_box([30, 30, 30], 45), {}, "{}"),
         ("elephant foot", tilted_box([30, 20, 30], 30), {"elefant_foot_compensation": "0.1"}, "{}"),
         ("full coverage", tilted_box([20, 20, 20], 20), {}, '{"mode": "full"}'),
         ("refused config", tilted_box([20, 20, 20], 45), {}, '{"sparkle": 1}')]

before = set(sys.modules)
results = {}
capability = plugin.SupportFinsSlicing()
parts = [(name, PrintObject(name, v, BOX, config), settings) for name, v, config, settings in PARTS]
recording = True
capability.on_lifecycle_event(orca.LifecycleEvent.SliceStarted, types.SimpleNamespace())
for name, part, settings in parts:
    capability.config = settings
    ctx = types.SimpleNamespace(step=orca.slicing.Step.posSlice, object=part, config_value=lambda key: None)
    results[name] = capability.execute(ctx).message
capability.on_lifecycle_event(orca.LifecycleEvent.SlicingJobComplete,
                              types.SimpleNamespace(code=orca.LifecycleEvtCode.Ok))
page = capability.get_config_ui()
recording = False

print(json.dumps({"events": events, "imported": sorted(set(sys.modules) - before),
                  "results": results, "notes": notes, "page": len(page)}))
