"""Support Fins for UltiMaker Cura: host glue only.

Extensions > Support Fins > Add Support Fins runs the printfins.com engine (the
website's web/*.js, bundled) on each selected part (every part on the plate when
nothing is selected) as it sits on the plate, and adds
the fins + bed pad as a "Support Fins" object parented to the part: it moves with the
part, Ctrl+Z takes it back off, and a second run replaces it. Add is one click with the
saved settings; Support Fins Settings... opens the dialog (SettingsDialog.qml, built
from the shared options.json by settings.py). Rotating or scaling a part with fins
offers an Update instead of re-running on its own.

Nothing about fins is computed here -- this file reads Cura's mesh, hands it to the
shared host (supportfins_host.py) and adds the result back. Geometry changes go in
web/, and reach Cura at the next build.

Tines touch the part rather than bite into it: Cura's "Remove Mesh Intersection"
(global, on by default) trims the overlap between the part and the fins object.
That's kept on purpose -- the tines snap off cleanly (local issue 015).
"""
import json
import os
import threading

from PyQt6.QtCore import QObject, pyqtProperty, pyqtSignal, pyqtSlot

from cura.CuraApplication import CuraApplication
from cura.Operations.SetParentOperation import SetParentOperation
from cura.Scene.BuildPlateDecorator import BuildPlateDecorator
from cura.Scene.CuraSceneNode import CuraSceneNode
from cura.Scene.SliceableObjectDecorator import SliceableObjectDecorator
from UM.Extension import Extension
from UM.Job import Job
from UM.Logger import Logger
from UM.Math.Vector import Vector
from UM.Mesh.MeshData import MeshData, calculateNormalsFromIndexedVertices
from UM.Message import Message
from UM.Operations.AddSceneNodeOperation import AddSceneNodeOperation
from UM.Operations.GroupedOperation import GroupedOperation
from UM.Operations.RemoveSceneNodeOperation import RemoveSceneNodeOperation
from UM.Scene.Iterator.DepthFirstIterator import DepthFirstIterator
from UM.Scene.Selection import Selection
from UM.Settings.SettingInstance import SettingInstance

from . import frames
from . import platform_check
from . import scope
from . import settings
from . import supportfins_host as host

HERE = os.path.dirname(os.path.abspath(__file__))
TITLE = "Support Fins"
FINS_NAME = "Support Fins"
STEPS_NAME = "Counterbore steps"
# Bridge counterbores: the steps go in as a cutting mesh that prints nothing, so the
# part's slices lose them on their two layers and the slot and rectangle print as
# bridges (checked with CuraEngine 5.13: the layer over the ceiling keeps only the ring
# beside the slot, the next bridges across it, the rectangle's corners stay open)
STEPS_SETTINGS = {"cutting_mesh": True, "wall_line_count": 0, "top_layers": 0, "bottom_layers": 0,
                  "top_bottom_thickness": 0, "infill_sparse_density": 0, "infill_line_distance": 0,
                  "roofing_layer_count": 0, "flooring_layer_count": 0}   # union_all: _fins_node
HOST = "cura"   # this plugin's name in options.json's hosts lists



def is_fins(node):
    """One of ours under a part: its fins, or its counterbore steps."""
    return isinstance(node, CuraSceneNode) and node.getName() in (FINS_NAME, STEPS_NAME)


# One V8 context per Cura process, shared by the Job (worker thread) and the dialog
# (UI thread). Every use holds LOCK. The UI thread never WAITS for it: a compute holds
# it for seconds, so the dialog tries it and, when busy, catches up after the Job.
LOCK = threading.Lock()
_ctx = None


def engine():
    global _ctx
    if _ctx is None:
        wrong = platform_check.mismatch(HERE)
        if wrong:
            raise RuntimeError(wrong)
        with open(os.path.join(HERE, "fins_engine.js"), encoding="utf-8") as f:
            _ctx = host.host_engine(f.read(), vendor_dir=os.path.join(HERE, "vendor"))
    return _ctx


def _options(ctx, values, levels):
    """The engine options for one part: the dialog's, checked, and Cura's layers."""
    options = host.host_options(ctx, values, HOST)
    if levels is not None:
        options["levels"] = levels
    # CuraEngine prints a layer whose middle is exactly on a counterbore's ceiling, so
    # that is the first layer over it (fins_entry.js ceilingOnMiddle)
    options["ceilingOnMiddle"] = "solid"
    return options


class FinsJob(Job):
    """Runs the engine off the UI thread: ~1-3 s for a small part on macOS (--jitless)."""

    def __init__(self, soups, values, levels=None):
        super().__init__()
        self._soups = soups
        self._values = values   # per part: {options.json key: value}, checked by host_options
        self._levels = levels or [None] * len(soups)   # per part: Cura's layers (frames.layer_levels)

    def run(self):
        global _ctx
        with LOCK:
            try:
                ctx = engine()
                self.setResult([host.host_compute_steps(ctx, soup, _options(ctx, values, levels))
                                for soup, values, levels in zip(self._soups, self._values, self._levels)])
            except Exception:
                _ctx = None      # a failed V8 (out of memory, say) must not break every later run
                raise


class SupportFins(QObject, Extension):
    def __init__(self, parent=None):
        QObject.__init__(self, parent)
        Extension.__init__(self)
        self.setMenuName(TITLE)
        self.addMenuItem("Add Support Fins", self.addToSelection)
        self.addMenuItem("Remove Support Fins", self.removeFromSelection)
        self.addMenuItem("Support Fins Settings…", self.showSettings)
        self._job = None
        self._pending = None
        self._progress = None
        self._dialog = None
        self._schema = None
        self._draft = {}
        self._rows = []
        self._visible = []
        self._error = ""
        self._visible_pending = False
        self.last_report = []
        CuraApplication.getInstance().getPreferences().addPreference(settings.PREF, "")
        from . import devrun
        devrun.hook(self)

    # -- the menu -------------------------------------------------------------------
    @pyqtSlot()
    def addToSelection(self):
        if self._job is not None:
            Message("Still computing the last fins.", title=TITLE).show()
            return
        root = CuraApplication.getInstance().getController().getScene().getRoot()
        parts, why, skipped = scope.parts_to_fin(Selection.getAllSelectedObjects(), root.getChildren(), is_fins)
        if not parts:
            Message(why, title=TITLE).show()
            return
        self.addTo(parts, skipped)

    def removeFromSelection(self):
        parts = self._selected_parts()
        root = CuraApplication.getInstance().getController().getScene().getRoot()
        pool = [c for p in parts for c in p.getChildren()] if parts else list(DepthFirstIterator(root))
        doomed = [n for n in pool if is_fins(n)]
        for n in doomed:
            self._clear_stale(n.getParent())
        if not doomed:
            return
        op = GroupedOperation()
        for n in doomed:
            op.addOperation(RemoveSceneNodeOperation(n))
        op.push()

    # -- add ------------------------------------------------------------------------
    def addTo(self, parts, skipped=()):
        """Snapshot each part's world mesh on the UI thread, compute in a Job. `skipped`:
        report lines for what was left out (groups)."""
        app = CuraApplication.getInstance()
        layer = app.getGlobalContainerStack().getProperty("layer_height", "value")
        saved = settings.load(self.schema(), app.getPreferences().getValue(settings.PREF))
        stack = app.getGlobalContainerStack()
        first = stack.getProperty("layer_height_0", "value")
        adaptive = bool(stack.getProperty("adaptive_layer_height_enabled", "value"))
        raft = stack.getProperty("adhesion_type", "value") == "raft"
        # Cura cuts each layer at its middle unless Slicing Tolerance says otherwise
        tolerance = stack.getProperty("slicing_tolerance", "value") or "middle"
        soups, poses, values, levels = [], [], [], []
        for part in parts:
            md = part.getMeshData().getTransformed(part.getWorldTransformation())
            soup = frames.part_soup(md.getVertices(), md.getIndices() if md.hasIndices() else None)
            soups.append(soup)
            poses.append(part.getWorldTransformation().getData().copy())
            values.append(settings.engine_values(saved, layer, self._nozzle(part)))
            # Cura's layers, from the plate: a part on it starts at 0, as the engine's do
            on_plate = abs(float(soup[:, :, 2].min())) < 1e-3
            top = float(soup[:, :, 2].max() - soup[:, :, 2].min())
            levels.append(frames.layer_levels(first, layer, top, adaptive, raft) if on_plate else None)
            # the steps must land on the layers Cura prints: with adaptive layers, a raft
            # or a part off the plate they can't be known here, so it stays as modelled
            if adaptive or raft or not on_plate or tolerance != "middle":
                values[-1]["bridgeCounterbores"] = False
        self._progress = Message("Computing fins…", lifetime=0, dismissable=False,
                                 progress=-1, title=TITLE)
        self._progress.show()
        self._pending = (parts, poses, list(skipped))
        self._job = FinsJob(soups, values, levels)
        # A bound method, not a lambda: Uranium's Signal holds plain functions weakly.
        self._job.finished.connect(self._onJobFinished)
        self._job.start()

    def _onJobFinished(self, job):
        # emitted on the worker thread; the scene is only touched on the UI thread
        CuraApplication.getInstance().callLater(self._finished, job)

    def _finished(self, job):
        parts, poses, skipped = self._pending
        self._job = self._pending = None
        if self._visible_pending:
            self._update_visible()       # the dialog changed while the engine was busy
        if self._progress:
            self._progress.hide()
            self._progress = None
        if job.getError() is not None:
            Logger.log("e", "Support Fins: engine failed: %r", job.getError())
            Message(f"The fin engine failed: {job.getError()}", title=TITLE,
                    message_type=Message.MessageType.ERROR).show()
            return
        lines = []
        op = GroupedOperation()
        for part, pose, (fins, stats, steps) in zip(parts, poses, job.getResult()):
            name = part.getName()
            if part.getParent() is None:
                continue                                  # deleted while computing
            if not (part.getWorldTransformation().getData() == pose).all():
                lines.append(f"{name}: moved while computing, run Add Support Fins again")
                continue
            for old in part.getChildren():
                if is_fins(old):
                    op.addOperation(RemoveSceneNodeOperation(old))
            self._clear_stale(part)
            nodes = []
            if len(fins):
                nodes.append(self._fins_node(fins, part))
            note = ""
            if steps:
                node = self._steps_node(steps, part)
                if node is None:
                    note = "; this Cura has no cutting meshes, so the counterbore steps weren't added"
                else:
                    nodes.append(node)
            for node in nodes:
                node.support_fins_pose = settings.pose(pose)
                self._watch(part)
                # Add at the root in world space, then parent: SetParentOperation keeps
                # the world position, and Cura's drop-to-plate leaves children alone.
                op.addOperation(AddSceneNodeOperation(node, part.getParent()))
                op.addOperation(SetParentOperation(node, part))
            lines.append((f"{name}: " if len(parts) > 1 else "") + host.host_report(stats) + note)
        op.push()
        lines += skipped
        stack = CuraApplication.getInstance().getGlobalContainerStack()
        if stack.getProperty("support_enable", "value"):
            lines.append("Cura's own supports are on too. Turn them off to print with fins only")
        self.last_report = lines
        Message("\n".join(lines), title=TITLE).show()

    def _steps_node(self, steps, part):
        """The counterbore steps as a cutting mesh under the part (STEPS_SETTINGS)."""
        import numpy as np
        node = self._fins_node(np.concatenate([c["triangles"] for c in steps]), part, STEPS_NAME)
        stack = node.callDecoration("getStack")
        top = stack.getTop()
        if stack.getSettingDefinition("cutting_mesh") is None:
            return None     # it would print as a solid: _finished says so
        for key, value in STEPS_SETTINGS.items():
            definition = stack.getSettingDefinition(key)
            if definition is None:      # a Cura without the setting: the rest still apply
                Logger.log("w", "Support Fins: Cura has no setting %s", key)
                continue
            inst = SettingInstance(definition, top)
            inst.setProperty("value", value)
            inst.resetState()
            top.addInstance(inst)
        return node

    def _fins_node(self, fins, part, name=FINS_NAME):
        verts, idx, centre = frames.fins_mesh(fins)
        node = CuraSceneNode()
        node.setName(name)
        node.setSelectable(True)
        normals = calculateNormalsFromIndexedVertices(verts, idx, len(idx))
        node.setMeshData(MeshData(vertices=verts, indices=idx, normals=normals))
        node.setPosition(Vector(*centre))
        plate = CuraApplication.getInstance().getMultiBuildPlateModel().activeBuildPlate
        node.addDecorator(BuildPlateDecorator(plate))
        node.addDecorator(SliceableObjectDecorator())
        # Print the fins with the part's extruder (its filament), or a new node would
        # take extruder 1.
        extruder = part.callDecoration("getActiveExtruder")
        if extruder:
            node.callDecoration("setActiveExtruder", extruder)
        # The engine's fins are separate closed shells that overlap on purpose and
        # expect the slicer to union them. Cura's default already does; pin it.
        stack = node.callDecoration("getStack")
        top = stack.getTop()
        inst = SettingInstance(stack.getSettingDefinition("meshfix_union_all"), top)
        inst.setProperty("value", True)
        inst.resetState()
        top.addInstance(inst)
        return node

    # -- selection ------------------------------------------------------------------
    def _nozzle(self, part):
        """The nozzle size (mm) on the extruder that prints this part, or None to keep
        the engine's 0.4."""
        mgr = CuraApplication.getInstance().getExtruderManager()
        pos = part.callDecoration("getActiveExtruderPosition")
        stack = mgr.getExtruderStack(int(pos)) if pos is not None else None
        stack = stack or mgr.getActiveExtruderStack()
        size = stack.getProperty("machine_nozzle_size", "value") if stack else None
        return size if isinstance(size, (int, float)) and size > 0 else None

    def _selected_parts(self):
        return scope.selected_parts(Selection.getAllSelectedObjects(), is_fins)

    # -- stale fins ------------------------------------------------------------------
    # State lives ON the part (support_fins_*), not in dicts keyed by id(): ids are
    # reused once a part is freed, and a new part would inherit an old one's state.
    def _watch(self, part):
        if not getattr(part, "support_fins_watched", False):
            part.support_fins_watched = True
            part.transformationChanged.connect(self._onPartTransformed)

    def _onPartTransformed(self, node):
        """Re-checked on every change (the part re-emits its children's too): shows the
        prompt when the fins stop fitting, and takes it down when they fit again (an
        undo) or are gone."""
        if node is None or is_fins(node):
            return
        fins = [c for c in node.getChildren() if is_fins(c)]
        stale = bool(fins) and settings.is_stale(getattr(fins[0], "support_fins_pose", None),
                                                 node.getWorldTransformation().getData())
        msg = getattr(node, "support_fins_stale", None)
        if not stale:
            self._clear_stale(node)
        elif msg is None or not msg.visible:     # closed with X: prompt again
            msg = Message(f"{node.getName()} was tilted or scaled, so its fins no longer fit it.",
                          title="Fins are out of date", lifetime=0)
            msg.addAction("update", "Update", "", "Compute the fins again for the new pose")
            msg.actionTriggered.connect(self._onStaleAction)
            msg.support_fins_part = node
            node.support_fins_stale = msg
            msg.show()

    def _onStaleAction(self, msg, action):
        part = msg.support_fins_part
        if action != "update":
            return
        if self._job is not None:
            Message("Still computing the last fins. Press Update again when they're done.",
                    title=TITLE).show()
            return                                # the prompt stays up
        self._clear_stale(part)
        # the part may be gone, or its fins removed since (an undo): nothing to update
        if part.getParent() is not None and any(is_fins(c) for c in part.getChildren()):
            self.addTo([part])

    def _clear_stale(self, part):
        msg = getattr(part, "support_fins_stale", None) if part is not None else None
        if msg is not None:
            part.support_fins_stale = None
            msg.hide()

    # -- the settings dialog ---------------------------------------------------------
    def schema(self):
        """options.json as shipped next to the plugin (build.py copies it): read without
        V8, so Add never starts the engine on the UI thread."""
        if self._schema is None:
            with open(os.path.join(HERE, "options.json"), encoding="utf-8") as f:
                self._schema = json.load(f)
        return self._schema

    def showSettings(self):
        app = CuraApplication.getInstance()
        self._draft = settings.load(self.schema(), app.getPreferences().getValue(settings.PREF))
        self._rows = settings.rows(self.schema(), self._draft)
        self._set_error("")
        self._update_visible()
        self.rowsChanged.emit()
        if self._dialog is None:
            self._dialog = app.createQmlComponent(os.path.join(HERE, "SettingsDialog.qml"), {"manager": self})
        if self._dialog is not None:
            self._dialog.show()

    rowsChanged = pyqtSignal()
    visibleChanged = pyqtSignal()
    errorChanged = pyqtSignal()

    @pyqtProperty("QVariantList", notify=rowsChanged)
    def rows(self):
        return self._rows

    @pyqtProperty("QStringList", notify=visibleChanged)
    def visible(self):
        return self._visible

    @pyqtProperty(str, notify=errorChanged)
    def error(self):
        return self._error

    @pyqtSlot(str, "QVariant")
    def setValue(self, key, shown):
        self._draft[key] = settings.from_dialog(self.schema(), key, shown)
        self._set_error("")
        self._update_visible()

    @pyqtSlot(result=bool)
    def save(self):
        """Check the draft with the engine (same check as a run), then keep it."""
        app = CuraApplication.getInstance()
        layer = app.getGlobalContainerStack().getProperty("layer_height", "value")
        if not LOCK.acquire(blocking=False):
            self._set_error("Still computing fins. Save again in a moment.")
            return False
        try:
            host.host_options(engine(), settings.engine_values(self._draft, layer))
        except Exception as e:  # the engine names the bad setting
            self._set_error("Not saved: " + settings.friendly_error(self.schema(), str(e)))
            return False
        finally:
            LOCK.release()
        app.getPreferences().setValue(settings.PREF, settings.dump(self._draft))
        self._set_error("")
        return True

    def _update_visible(self):
        values = dict(self._draft)
        if not LOCK.acquire(blocking=False):
            self._visible_pending = True          # a compute is running: catch up after it
            return
        try:
            ctx = engine()
            self._visible = [r["key"] for r in self._rows if host.host_visible(ctx, r["key"], values)]
            self._visible_pending = False
        except Exception as e:
            self._set_error(f"The fin engine didn't start: {e}")
            return
        finally:
            LOCK.release()
        self.visibleChanged.emit()

    def _set_error(self, text):
        self._error = text
        self.errorChanged.emit()
