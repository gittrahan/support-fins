"""The SupportFins object: breakaway support fins for a part, recomputed when it changes.

A Mesh::FeaturePython linked to its Source part. On recompute it tessellates the part
the way printfins.com tessellates a STEP (same OpenCascade mesher, same tolerances),
runs the site's engine through the shared host (plugins/shared/py/supportfins_host.py,
V8 via vendored mini-racer) and stores the fins + bed pad as its mesh. No fin geometry
is computed here.

The bed is the document's XY plane at the part's lowest point: the part prints the way
it sits in the model, z up. Rotate the part (its Placement) to change the pose.

Auto update (on by default) recomputes with the part. Off, the fins keep their last
result and the report says they're out of date until Update Support Fins runs.

Bridge counterbores (#504): the engine's counterbore steps go in the fins' hidden
StepsData, a CounterboreSteps solid builds them (exact prisms from the outlines), and
a Part Cut "<part> stepped" takes them off the part. The Cut is what prints; the part
stays as modelled under it. sync_steps adds the two when a part first has steps.
"""
import json
import os
import sys

import FreeCAD as App

import supportfins_props as props

HERE = os.path.dirname(os.path.abspath(__file__))
VERSION = "0.7.0"   # stamped by build.py (plugins/shared/version.py)
SCHEMA = json.load(open(os.path.join(HERE, "options.json"), encoding="utf-8"))
SPECS = props.specs(SCHEMA)
SETTING_NAMES = {s["name"] for s in SPECS}
# the site's STEP tessellation (web/step.js STEP_PARAMS): 0.01 mm chord, 0.1 rad
LINEAR_DEFLECTION, ANGULAR_DEFLECTION = 0.01, 0.1
FIN_COLOR = (0.15, 0.45, 0.95)
OUT_OF_DATE = "Out of date (Auto update is off): run Update Support Fins. Last result: "
# the fins are a mesh, and FreeCAD's STEP/IGES export drops meshes without a word (#269)
EXPORT_HINT = ("A mesh: select the part and these fins, then File > Export as .stl or .3mf. "
               "STEP and IGES leave meshes out. A part with bridged counterbores prints as its "
               "'stepped' Cut: export that one with the fins")
HOST = "freecad"   # this add-on's name in options.json's hosts lists
STEPS_HINT = "; run Update Support Fins to cut the counterbore steps"

_ctx = None


def host():
    """The shared Python host, and its V8 context (started once, ~0.4 s)."""
    global _ctx
    for p in (HERE, os.path.join(HERE, "vendor")):
        if p not in sys.path:
            sys.path.insert(0, p)
    import supportfins_host as h
    if _ctx is None:
        with open(os.path.join(HERE, "fins_engine.js"), encoding="utf-8") as fh:
            _ctx = h.host_engine(fh.read(), vendor_dir=os.path.join(HERE, "vendor"))
    return h, _ctx


def is_fins(obj):
    return getattr(getattr(obj, "Proxy", None), "Type", None) == "SupportFins"


def source_for(obj):
    """What a selection means: a feature inside a PartDesign Body is that Body (so the
    fins follow the Body's tip), anything else with a shape (a Link's included) or a
    mesh is itself."""
    import Part
    parent = obj.getParentGeoFeatureGroup() if hasattr(obj, "getParentGeoFeatureGroup") else None
    if parent is not None and parent.isDerivedFrom("PartDesign::Body"):
        return parent
    if is_fins(obj):
        return None
    if obj.isDerivedFrom("Mesh::Feature"):
        return obj
    try:
        return None if Part.getShape(obj).isNull() else obj
    except Exception:                          # noqa: BLE001 -- not a shape: not a part
        return None


def parent_placement(obj):
    """Where obj's container puts it in the document (identity at the top level).
    Not obj's own placement: that's in its shape already."""
    parent = obj.getParentGeoFeatureGroup() if hasattr(obj, "getParentGeoFeatureGroup") else None
    return parent.getGlobalPlacement() if parent is not None else App.Placement()


def containers(obj):
    """The groups (App::Part, Body, ...) above obj, innermost first: moving any of them
    moves the part, so the fins depend on them too."""
    out, parent = [], obj.getParentGeoFeatureGroup() if hasattr(obj, "getParentGeoFeatureGroup") else None
    while parent is not None and parent not in out:
        out.append(parent)
        parent = parent.getParentGeoFeatureGroup()
    return out


def where(fins):
    """Where the fins' part sits in the document, and where the fins' own group does:
    if either moves, the fins are stale."""
    return (str(parent_placement(fins.Source)), str(parent_placement(fins)))


def part_soup(src):
    """The part's triangles in document coordinates, (M,3,3) float64, mm."""
    import numpy as np
    import Mesh
    if src.isDerivedFrom("Mesh::Feature"):
        mesh = Mesh.Mesh(src.Mesh)
        mesh.Placement = src.getGlobalPlacement()
    else:
        import MeshPart
        import Part
        # getShape carries the object's own placement (a Link's placement too, which
        # getGlobalPlacement can't give); its containers' placements go on top
        shape = Part.getShape(src, "", needSubElement=False, transform=True).copy()
        shape.Placement = parent_placement(src).multiply(shape.Placement)
        mesh = MeshPart.meshFromShape(Shape=shape, LinearDeflection=LINEAR_DEFLECTION,
                                      AngularDeflection=ANGULAR_DEFLECTION, Relative=False)
    pts, tris = mesh.Topology
    if not tris:
        raise ValueError(f"{src.Label} has no triangles to hold up")
    P = np.array([(p.x, p.y, p.z) for p in pts], dtype=np.float64)
    return P[np.asarray(tris, dtype=np.int64)]


class SupportFins:
    Type = "SupportFins"

    def __init__(self, obj):
        obj.Proxy = self
        self.add_properties(obj)

    def add_properties(self, obj):
        """Adds whatever is missing, so a file saved by an older add-on gains new
        engine options (at their defaults) when it opens, and drops retired ones."""
        have = set(obj.PropertiesList)
        for name in props.RETIRED:
            if name in have and name not in SETTING_NAMES:
                obj.removeProperty(name)

        def add(kind, name, group, tip, value=None, enum=None):
            if name in have:
                return
            obj.addProperty(kind, name, group, tip)
            if enum is not None:
                setattr(obj, name, enum)
            if value is not None:
                setattr(obj, name, value)

        add("App::PropertyLink", "Source", props.GROUP, "The part the fins hold up")
        add("App::PropertyBool", "AutoUpdate", props.GROUP,
            "Recompute the fins whenever the part or a setting changes. Off: keep the last "
            "fins until Update Support Fins", True)
        add("App::PropertyString", "Report", props.GROUP,
            "What the engine placed, and what it couldn't reach")
        obj.setEditorMode("Report", 1)            # read-only
        add("App::PropertyString", "Export", props.GROUP,
            "How to get the fins out of FreeCAD")
        obj.Export = EXPORT_HINT                  # this add-on's wording, not the saved file's
        obj.setEditorMode("Export", 1)            # read-only
        add("App::PropertyLinkListHidden", "Containers", props.GROUP,
            "The groups the part sits in: moving one moves the part, so the fins follow")
        add("App::PropertyString", "StepsData", props.GROUP,
            "Bridge counterbores: the steps to take off the part (JSON, document mm)", "[]")
        obj.setEditorMode("StepsData", 2)         # hidden
        self._adding = True
        try:
            for s in SPECS:
                add(s["type"], s["name"], s["group"], s["tooltip"], s["default"], s.get("labels"))
        finally:
            self._adding = False

    def onDocumentRestored(self, obj):
        self.add_properties(obj)

    def onChanged(self, obj, prop):
        if getattr(self, "_adding", False) or "Restore" in obj.State:
            return
        if prop == "Source":
            self.follow_containers(obj)
        elif prop in SETTING_NAMES:
            # show/hide at once, even with Auto update off or after a failed compute
            try:
                self.show_relevant(obj)
            except Exception:                  # noqa: BLE001 -- never block editing a value
                pass

    def mustExecute(self, obj):
        """Moving a group the part sits in changes no shape, so FreeCAD reruns nothing
        downstream: recompute when the part, or these fins, moved since the last run."""
        return obj.Source is not None and getattr(self, "_placed", None) not in (None, where(obj))

    def follow_containers(self, obj):
        want = [c for c in containers(obj.Source) if obj not in c.OutListRecursive] if obj.Source else []
        if list(obj.Containers) != want:
            obj.Containers = want

    def execute(self, obj):
        forced, self._force = getattr(self, "_force", False), False
        if not obj.AutoUpdate and not forced and obj.Mesh.CountFacets:
            if not obj.Report.startswith(OUT_OF_DATE):
                obj.Report = OUT_OF_DATE + obj.Report
            return
        try:
            if obj.Source is None:
                raise ValueError("pick the part these fins hold up (Source)")
            self.follow_containers(obj)
            h, ctx = host()
            values = props.dialog_values(SCHEMA, lambda name: getattr(obj, name))
            options = h.host_options(ctx, values, HOST)
            if obj.Source.isDerivedFrom("Mesh::Feature"):
                options["bridgeCounterbores"] = False     # a Part Cut can't take a mesh
            fins, stats, steps = h.host_compute_steps(ctx, part_soup(obj.Source), options)
        except Exception as e:
            # the old mesh stays on screen: say it's not this result
            obj.Report = f"Error: {e}"
            App.Console.PrintError(f"Support Fins ({obj.Label}): {e}\n")
            raise
        import Mesh
        mesh = Mesh.Mesh()
        if len(fins):
            mesh.addFacets(fins.tolist())
            # the fins are in document coordinates; if this object sits in a placed group,
            # undo the group's placement so it draws where the part is. (Its own
            # Placement needs nothing: assigning Mesh resets it to the mesh's, identity.)
            mesh.transform(parent_placement(obj).inverse().toMatrix())
        obj.Mesh = mesh
        self._placed = where(obj)
        data = json.dumps([{"z0": c["z0"], "z1": c["z1"], "outline": c["outline"].tolist()} for c in steps])
        if obj.StepsData != data:
            obj.StepsData = data
        obj.Report = h.host_report(stats) + (STEPS_HINT if steps and steps_of(obj) is None else "")
        App.Console.PrintMessage(f"Support Fins {VERSION} ({obj.Source.Label}): {obj.Report}\n")
        self.show_relevant(obj, values)

    def show_relevant(self, obj, values=None):
        """Hide the settings the engine would ignore (the site hides those controls)."""
        h, ctx = host()
        if values is None:
            values = props.dialog_values(SCHEMA, lambda name: getattr(obj, name))
        for s in SPECS:
            obj.setEditorMode(s["name"], 0 if h.host_visible(ctx, s["key"], values) else 2)

    def dumps(self):
        return None

    def loads(self, state):
        return None


def steps_of(fins):
    """The CounterboreSteps object cutting for these fins, or None."""
    return next((o for o in fins.InList if getattr(getattr(o, "Proxy", None), "Type", None) == "CounterboreSteps"
                 and o.Fins == fins), None)


class CounterboreSteps:
    """The fins' counterbore steps as one solid (the tool of the part's stepped Cut).
    Empty when there are none: the Cut is then the part as modelled."""
    Type = "CounterboreSteps"

    def __init__(self, obj):
        obj.Proxy = self
        obj.addProperty("App::PropertyLink", "Fins", props.GROUP, "The fins whose steps these are")

    def execute(self, obj):
        import Part
        data = json.loads(obj.Fins.StepsData or "[]") if obj.Fins is not None else []
        # the steps are in document coordinates; this object may sit in a placed group.
        # Its points go into the group's frame before the prisms are built: a shape's
        # placement is dropped on assignment in a recompute, and transformGeometry
        # loses faces of the fused solid
        inv = parent_placement(obj).inverse()
        solids = []
        for c in data:
            pts = [inv.multVec(App.Vector(x, y, c["z0"])) for x, y in c["outline"]]
            face = Part.Face(Part.makePolygon(pts + pts[:1]))
            solids.append(face.extrude(inv.Rotation.multVec(App.Vector(0, 0, c["z1"] - c["z0"]))))
        # fused: a compound of overlapping solids (a counterbore's two steps overlap)
        # makes Part Cut take the overlap twice
        shape = solids[0].multiFuse(solids[1:]).removeSplitter() if len(solids) > 1 else (
            solids[0] if solids else Part.Compound([]))
        obj.Shape = shape

    def dumps(self):
        return None

    def loads(self, state):
        return None


def sync_steps(fins):
    """Give fins whose part has counterbore steps the CounterboreSteps solid and the
    part's stepped Cut, once. Returns the Cut, or None (no steps, or already there)."""
    if fins.Source is None or not json.loads(fins.StepsData or "[]") or steps_of(fins) is not None:
        return None
    doc, src = fins.Document, fins.Source
    # the part's earlier fins were deleted: their steps and Cut are still there, so these
    # fins take them over rather than making a second stepped copy of the part
    for o in doc.Objects:
        if (getattr(getattr(o, "Proxy", None), "Type", None) == "CounterboreSteps" and o.Fins is None
                and any(c.isDerivedFrom("Part::Cut") and c.Base == src and c.Tool == o for c in o.InList)):
            o.Fins = fins
            doc.recompute()
            fins.Report = fins.Report.replace(STEPS_HINT, "")
            return None
    tool = doc.addObject("Part::FeaturePython", "CounterboreSteps")
    CounterboreSteps(tool)
    tool.Fins = fins
    tool.Label = f"{src.Label} counterbore steps"
    cut = doc.addObject("Part::Cut", "Stepped")
    cut.Base, cut.Tool = src, tool
    cut.Label = f"{src.Label} stepped"
    # beside the part, in its group: the Cut reads its shapes in that group's frame
    parent = src.getParentGeoFeatureGroup() if hasattr(src, "getParentGeoFeatureGroup") else None
    if parent is not None and not parent.isDerivedFrom("PartDesign::Body"):
        parent.addObject(tool)
        parent.addObject(cut)
    if App.GuiUp:
        src.ViewObject.Visibility = False
        tool.ViewObject.Visibility = False
    doc.recompute()
    fins.Report = fins.Report.replace(STEPS_HINT, "")   # (no recompute: Auto update may be off)
    return cut


class ViewProviderSupportFins:
    def __init__(self, vobj):
        vobj.Proxy = self

    def attach(self, vobj):
        self.Object = vobj.Object

    def getIcon(self):
        return os.path.join(HERE, "Resources", "icons", "SupportFins.svg")

    def dumps(self):
        return None

    def loads(self, state):
        return None


def make(src, doc=None):
    """A SupportFins object for `src` (not recomputed yet)."""
    doc = doc or src.Document
    obj = doc.addObject("Mesh::FeaturePython", "SupportFins")
    SupportFins(obj)
    obj.Source = src
    obj.Label = f"{src.Label} fins"
    if App.GuiUp:
        ViewProviderSupportFins(obj.ViewObject)
        obj.ViewObject.ShapeColor = FIN_COLOR
        # the bed pad is a thin skirt seen almost edge-on: one-sided lighting draws it black
        obj.ViewObject.Lighting = "Two side"
    return obj


_warned_export = False


def warn_export():
    """Once a session: say in the Report view how the fins export."""
    global _warned_export
    if not _warned_export:
        _warned_export = True
        App.Console.PrintWarning(f"Support Fins: {EXPORT_HINT}\n")


def update(objs):
    """Recompute these fins now, Auto update or not."""
    docs = set()
    for obj in objs:
        obj.Proxy._force = True
        obj.touch()
        docs.add(obj.Document)
    try:
        for doc in docs:
            doc.recompute()
        for doc in docs:
            doc.openTransaction("Update Support Fins")   # a Cut added here undoes
            try:
                for obj in objs:
                    if obj.Document == doc:
                        sync_steps(obj)
            finally:
                doc.commitTransaction()
    finally:
        # if the part failed to recompute, execute never ran: don't leave the next,
        # unrelated recompute forced past Auto update
        for obj in objs:
            obj.Proxy._force = False
