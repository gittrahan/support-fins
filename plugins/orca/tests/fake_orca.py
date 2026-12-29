"""A stand-in for OrcaSlicer's embedded `orca` module, for offline tests.

Mirrors only what the Support Fins plugin touches, with the same shapes and
units as the real bindings (src/slic3r/plugin/host/*.cpp in OrcaSlicer 2.5-dev):
scaled int64 slice coords, 4x4 float64 matrices, float32 mesh vertices, and the
PluginResult enum for failures. Geometry ops (union_ex) are done with shapely,
standing in for Clipper.

The FakePrintObject slices its part with trimesh (an independent slicer) in a
PrusaSlicer-style frame: centred on the XY footprint, scaled 1e6 per mm, object
bottom at z = 0 -- so the plugin's frame calibration is actually exercised.
"""
import enum
import itertools
import json
import re
import sys
import types

import numpy as np
import shapely
from shapely.geometry import Polygon as SPoly, MultiPolygon
from shapely.ops import unary_union

SCALE = 1e6  # scaled units per mm, as in libslic3r (SCALING_FACTOR = 1e-6)


class PluginResult(enum.Enum):
    Success = 0
    Skipped = 1
    RecoverableError = 2
    FatalError = 3


class ExecutionResult:
    def __init__(self, status, message=""):
        self.status, self.message = status, message

    @staticmethod
    def success(message="", data=""):
        return ExecutionResult(PluginResult.Success, message)

    @staticmethod
    def skipped(message=""):
        return ExecutionResult(PluginResult.Skipped, message)

    @staticmethod
    def failure(status, message, data=""):
        if not isinstance(status, PluginResult):  # the real binding raises TypeError too
            raise TypeError(f"failure(): status must be PluginResult, got {type(status).__name__}")
        return ExecutionResult(status, message)

    def __repr__(self):
        return f"{self.status.name}: {self.message}"


class SurfaceType(enum.Enum):
    stTop = 0
    stBottom = 1
    stInternal = 4
    stInternalSolid = 5


class FakePolygon:
    def __init__(self, arr):
        self._a = np.asarray(arr, dtype=np.int64)

    def as_array(self):
        return self._a


def _ring(x):
    if isinstance(x, FakePolygon):
        return x.as_array()
    a = np.asarray(x)
    if a.dtype != np.int64 or a.ndim != 2 or a.shape[1] != 2 or len(a) < 3:
        raise ValueError("polygon coordinates must be an (N,2) int64 ndarray (scaled coords)")
    return a


class ExPolygon:
    def __init__(self, contour, holes=None):
        self._p = SPoly(_ring(contour), [_ring(h) for h in (holes or [])])
        if not self._p.is_valid:
            self._p = shapely.make_valid(self._p)
            if not isinstance(self._p, SPoly):  # keep the biggest piece, like a bad ring would
                # (make_valid can also hand back polygons + stray lines, a GeometryCollection)
                polys = [g for g in getattr(self._p, "geoms", []) if isinstance(g, SPoly)]
                self._p = max(polys, key=lambda g: g.area) if polys else SPoly()

    @classmethod
    def _from(cls, sp):
        e = cls.__new__(cls)
        e._p = sp
        return e

    @property
    def contour(self):
        return FakePolygon(np.asarray(self._p.exterior.coords[:-1], dtype=np.int64))

    @property
    def holes(self):
        return [FakePolygon(np.asarray(r.coords[:-1], dtype=np.int64)) for r in self._p.interiors]

    def area(self):
        return self._p.area

    def offset(self, delta):
        g = self._p.buffer(delta, join_style=2, mitre_limit=3.0)
        geoms = g.geoms if hasattr(g, "geoms") else [g]
        return [ExPolygon._from(x) for x in geoms if isinstance(x, SPoly) and x.area > 0]

    def diff_ex(self, other):
        d = self._p.difference(other._p)
        geoms = d.geoms if hasattr(d, "geoms") else [d]
        return [ExPolygon._from(g) for g in geoms if isinstance(g, SPoly) and g.area > 0]

    def union_ex(self, other):
        u = self._p.union(other._p)
        geoms = u.geoms if hasattr(u, "geoms") else [u]
        return [ExPolygon._from(g) for g in geoms if isinstance(g, SPoly) and g.area > 0]


class Surface:
    def __init__(self, surface_type, expolygon):
        self.surface_type, self.expolygon = surface_type, expolygon


class SurfaceCollection:
    def __init__(self):
        self.surfaces = []

    def set(self, expolygons, surface_type):
        self.surfaces = [Surface(surface_type, e) for e in expolygons]

    def append(self, expolygons, surface_type):
        self.surfaces += [Surface(surface_type, e) for e in expolygons]


class LayerRegion:
    def __init__(self):
        self.slices = SurfaceCollection()


class Layer:
    def __init__(self, slice_z, print_z, height):
        self.slice_z, self.print_z, self.height = slice_z, print_z, height
        self._regions = [LayerRegion()]
        self.lslices_geom = None

    def regions(self):
        return self._regions

    def make_slices(self):
        polys = [s.expolygon._p for r in self._regions for s in r.slices.surfaces]
        self.lslices_geom = unary_union(polys) if polys else SPoly()

    def islands(self):
        if self.lslices_geom is None:
            self.make_slices()
        return self.lslices_geom


class _Mesh:
    def __init__(self, V, T):
        self._V, self._T = V.astype(np.float32), T.astype(np.int32)

    def vertices(self):
        return self._V

    def triangles(self):
        return self._T


class FakeVolume:
    def __init__(self, V, T, matrix=None, part=True):
        self._mesh, self._m, self._part = _Mesh(V, T), (np.eye(4) if matrix is None else matrix), part

    def mesh(self):
        return self._mesh

    def matrix(self):
        return np.array(self._m, dtype=np.float64)

    def is_model_part(self):
        return self._part


_IDS = itertools.count(1)   # Orca's ObjectIDs: one per object, never used twice


class FakeModelObject:
    def __init__(self, volumes, name="part"):
        self._v, self._id, self.name = volumes, next(_IDS), name

    def volumes(self):
        return self._v

    def id(self):
        return self._id

    def instances(self):
        return getattr(self, "placed", [])


class FakePrintObject:
    """Slices `trimesh_part` (already in OBJECT coords) through `trafo` like Orca.

    Layers are `layer_height` thick, or the first `first_layer_height` (Orca's
    initial_layer_print_height), or, given `layer_heights`, those heights in turn from
    the bottom (a variable / adaptive layer height profile). `print_z_min` is the z
    under the object's first layer (Orca's object_print_z_min: a raft), which moves
    print_z but not slice_z, as in Orca's new_layers()."""

    def __init__(self, trimesh_part, trafo, layer_height=0.2, config=None, name="part",
                 first_layer_height=None, layer_heights=None, print_z_min=0.0):
        import trimesh
        self._trafo = np.array(trafo, dtype=np.float64)
        self._mo = FakeModelObject([FakeVolume(np.asarray(trimesh_part.vertices),
                                               np.asarray(trimesh_part.faces))], name=name)
        self._id = next(_IDS)
        self._cfg = {"enable_support": "0", "layer_height": str(layer_height)}
        self._cfg.update(config or {})
        posed = trimesh_part.copy()
        posed.apply_transform(self._trafo)
        lo, hi = posed.bounds
        self.center_mm = np.array([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2])
        self.zmin = lo[2]
        self.size_mm = hi - lo
        # PrusaSlicer-style frame: footprint centred at the origin, scaled ints.
        posed.apply_translation([-self.center_mm[0], -self.center_mm[1], -self.zmin])
        self.posed = posed
        self._layers = []

        def height(k):
            if layer_heights:
                return float(layer_heights[k % len(layer_heights)])
            if k == 0 and first_layer_height:
                return float(first_layer_height)
            return float(layer_height)

        z, h = 0.0, height(0)
        while z + h <= posed.bounds[1][2] + 1e-9:
            L = Layer(slice_z=z + h / 2, print_z=print_z_min + z + h, height=h)
            sec = posed.section(plane_origin=[0, 0, z + h / 2], plane_normal=[0, 0, 1])
            if sec is not None:
                planar, to3d = sec.to_2D()
                for poly in planar.polygons_full:
                    # to_2D may shift/rotate; map back through to3d's XY part
                    ext = self._to_xy(np.asarray(poly.exterior.coords), to3d)
                    holes = [self._to_xy(np.asarray(r.coords), to3d) for r in poly.interiors]
                    L.regions()[0].slices.surfaces.append(Surface(
                        SurfaceType.stInternal,
                        ExPolygon(self._sc(ext), [self._sc(hh) for hh in holes])))
            L.make_slices()
            self._layers.append(L)
            z += h
            h = height(len(self._layers))

    @staticmethod
    def _to_xy(pts2d, to3d):
        P = np.c_[pts2d[:, :2], np.zeros(len(pts2d)), np.ones(len(pts2d))] @ to3d.T
        return P[:-1, :2]

    @staticmethod
    def _sc(xy):
        return np.rint(xy * SCALE).astype(np.int64)

    def model_object(self):
        return self._mo

    def id(self):
        return self._id

    def place(self, *at, printable=True):
        """Put an instance of the part at each (x, y), turned as this PrintObject is. trafo()
        then has no x or y, as Orca's: each instance carries its own."""
        turn = self._trafo.copy()
        turn[:2, 3] = 0
        self._trafo = turn
        self._mo.placed = []
        for x, y in at:
            m = turn.copy()
            m[:2, 3] = x, y
            self._mo.placed.append(FakeInstance(m, printable))
        return self

    def trafo(self):
        return self._trafo.copy()

    def bounding_box(self):
        w, h = self.size_mm[0] * SCALE, self.size_mm[1] * SCALE
        return (int(-w / 2), int(-h / 2), int(w / 2), int(h / 2))

    def layers(self):
        return self._layers

    def config_value(self, key):
        return self._cfg.get(key)


class _CapBase:
    _config = "{}"

    def get_config(self):
        return self._config


class Step(enum.Enum):
    posSlice = 0
    posPerimeters = 1
    posSupportMaterial = 7
    psSkirtBrim = 11


class FakeInstance:
    def __init__(self, matrix, printable=True):
        self._m, self.printable = np.array(matrix, dtype=np.float64), printable

    def matrix(self):
        return self._m.copy()

    def is_printable(self):
        return self.printable


class FakePrint:
    def __init__(self, objects, printable_area="0x0,256x0,256x256,0x256"):
        self._objects, self._cfg = list(objects), {"printable_area": printable_area}

    def objects(self):
        return self._objects

    def config_value(self, key):
        return self._cfg.get(key)


class Ctx:
    def __init__(self, obj, step=Step.posSlice, print_=None):
        self.object, self.step, self.print = obj, step, print_

    def config_value(self, key):
        return self.object.config_value(key) if self.object else None

    def cancelled(self):
        return False


class LifecycleEvent(enum.Enum):
    """A few of orca.LifecycleEvent (PythonPluginBridge.cpp)."""
    SliceStarted = 6
    SliceGeometryFinished = 7
    SlicingJobComplete = 10
    ObjectAdded = 11


class LifecycleEvtCode(enum.Enum):
    Ok = 0
    Error = 1
    Warn = 2


class LifecycleEventContext:
    def __init__(self, code=LifecycleEvtCode.Ok, msg=""):
        self.code, self.msg, self.name, self.id = code, msg, "", ""


class NotificationLevel(enum.Enum):
    """orca.host.ui.NotificationLevel (PluginHostUi.cpp)."""
    RegularNotificationLevel = 2
    PrintInfoNotificationLevel = 3
    ImportantNotificationLevel = 5
    WarningNotificationLevel = 6
    SeriousWarningNotificationLevel = 7
    ErrorNotificationLevel = 8


class FakePresets:
    """orca.host.preset_bundle() and orca.host.preset.process for one process preset, as
    Orca 2.5.4 behaves. update() takes the serialized list and leaves the preset unsaved.
    Writing the list works out "plugins" again from the LOADED plugins (`loaded` maps a
    capability to its reference), so a listed plugin that isn't loaded loses its reference
    but not its name, and drops the preset's settings for a capability no longer listed."""

    def __init__(self, plugins="", manifest="", name="0.20mm Standard", **config):
        self.name, self.is_system = name, False
        self.config = {"slicing_pipeline_plugin": plugins, "plugins": manifest, "enable_support": "0",
                       "print_plugin_config_overrides": "", **config}
        self.saved = dict(self.config)
        self.loaded = {"Support Fins": "support_fins_orca;;Support Fins"}
        self.writes, self.fail = [], None

    @property
    def is_dirty(self):
        return self.config != self.saved

    def config_value(self, key):
        return self.config.get(key)

    def current_process_preset(self):
        return self

    def update(self, key, value):
        if self.fail:
            raise self.fail
        if not isinstance(value, str):
            raise TypeError("update(): value must be str")
        self.writes.append((key, value))
        self.config[key] = value
        names = [re.sub(r"\\(.)", r"\1", n) for n in re.findall(r'"((?:[^"\\]|\\.)*)"', value)]
        self.config["plugins"] = ";".join('"%s"' % self.loaded[n].replace("\\", "\\\\").replace('"', '\\"')
                                          for n in names if n in self.loaded)
        kept = [e for e in json.loads(self.config["print_plugin_config_overrides"] or "[]") if e["capability"] in names]
        self.config["print_plugin_config_overrides"] = json.dumps(kept) if kept else ""


def install():
    """Register this fake as `orca` in sys.modules and return it."""
    m = types.ModuleType("orca")
    m.PluginResult = PluginResult
    m.ExecutionResult = ExecutionResult
    m.notifications = []   # (NotificationLevel, text) per orca.host.ui.push_notification

    def push_notification(notification_level, text, hyper_text="", on_click=None):
        if not isinstance(notification_level, NotificationLevel):
            raise TypeError("push_notification(): notification_level must be NotificationLevel")
        m.notifications.append((notification_level, text))

    def use_presets(presets):
        m.host.preset_bundle = lambda: presets
        m.host.preset = types.SimpleNamespace(process=presets)
        return presets

    m.use_presets = use_presets
    m.project = []   # the FakeModelObjects in the open project: orca.host.model().objects()
    m.host = types.SimpleNamespace(ExPolygon=ExPolygon, SurfaceType=SurfaceType,
                                   ui=types.SimpleNamespace(NotificationLevel=NotificationLevel,
                                                            push_notification=push_notification))
    m.host.model = lambda: types.SimpleNamespace(objects=lambda: list(m.project))
    m.LifecycleEvent = LifecycleEvent
    m.LifecycleEvtCode = LifecycleEvtCode
    m.slicing = types.SimpleNamespace(SlicingPipelineCapabilityBase=_CapBase, Step=Step,
                                      unscale=lambda v: v / SCALE)
    m.script = types.SimpleNamespace(ScriptPluginCapabilityBase=_CapBase)
    m.base = object
    m.plugin = lambda cls: cls
    m.registered = []
    m.register_capability = m.registered.append
    sys.modules["orca"] = m
    return m
