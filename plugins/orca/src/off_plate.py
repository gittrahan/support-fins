"""Fins, pads and sway braces past the edge of the plate: say which part, which side and how
far to move it. Orca only says a G-code path goes beyond the plate, not that it is ours.

Nothing is trimmed or moved. posSlice reports each part's outline with its fins; the check
runs at psSkirtBrim, which Orca 2.5.4 runs again when a part is only moved (posSlice is not),
with the parts where they are now. The lines are shown when slicing completes (_note's path).

Where things are (2.5.4, read in the source and tried):
  * A part's vertex lands at po.trafo() @ vertex, plus the x and y of its instance's matrix.
  * print.model() holds every plate's parts. An instance is printable when it is wholly on
    the plate being sliced; one that hangs off is Orca's to report, and is left alone.
  * printable_area is one plate's, at plate 1. Plate n sits whole plate widths plus a fifth
    further right and toward the front (PartPlate.cpp plate_stride_x), which Orca doesn't
    tell a plugin. It is worked out for a rectangle or other bed starting at 0,0, and
    believed only if the part is then on it.
"""
import hashlib
import itertools
import math
import threading

_TOL = 0.05      # mm past the edge that is noise, not an overhang
_LINES = 3
_KEPT = 256      # outlines kept; a rotated part is a new one
_STRIDE = 1.2    # 1 + LOGICAL_PART_PLATE_GAP
_ROWS = 100000   # points tested at once by _outer


def _outer(points):
    """The points that can be on the hull: not clearly inside the polygon of the ones reaching
    furthest in 32 directions. Keeps the Python loop below off a big mesh's insides."""
    if len(points) < 1000:
        return points
    a = np.linspace(0, 2 * np.pi, 32, endpoint=False)
    ways = np.c_[np.cos(a), np.sin(a)]
    far = np.zeros(32, dtype=np.intp)
    best = np.full(32, -np.inf)
    for start in range(0, len(points), _ROWS):
        reach = points[start:start + _ROWS] @ ways.T
        i = reach.argmax(axis=0)
        better = reach[i, range(32)] > best
        far[better], best[better] = start + i[better], reach[i, range(32)][better]
    poly = points[far]   # counter-clockwise, as the directions are
    d = np.roll(poly, -1, axis=0) - poly
    length = np.linalg.norm(d, axis=1)
    poly, d, length = poly[length > 1e-9], d[length > 1e-9], length[length > 1e-9]
    if len(poly) < 3:
        return points
    n = np.c_[d[:, 1], -d[:, 0]] / length[:, None]
    c = np.einsum("ij,ij->i", n, poly) - 1e-3   # on or near an edge: kept
    keep = [p[(p @ n.T > c).any(axis=1)]
            for p in (points[s:s + _ROWS] for s in range(0, len(points), _ROWS))]
    return np.concatenate(keep)


def hull(points):
    """Convex hull, counter-clockwise (Andrew's monotone chain)."""
    points = _outer(np.asarray(points, dtype=np.float64).reshape(-1, 2))
    points = np.round(points, 4)
    z = np.unique(points[:, 0] + 1j * points[:, 1])   # sorted by x, then y; each once
    pts = list(zip(z.real.tolist(), z.imag.tolist()))
    if len(pts) < 3:
        return np.array(pts, dtype=np.float64).reshape(-1, 2)
    def half(seq):
        out = []
        for p in seq:
            while len(out) > 1 and ((out[-1][0] - out[-2][0]) * (p[1] - out[-2][1])
                                    - (out[-1][1] - out[-2][1]) * (p[0] - out[-2][0])) <= 0:
                out.pop()
            out.append(p)
        return out[:-1]
    return np.array(half(pts) + half(pts[::-1]), dtype=np.float64)


def parse_area(value):
    """printable_area ("0x0,256x0,...") -> its convex hull, as Orca judges a G-code path, or None."""
    try:
        items = value if isinstance(value, (list, tuple)) else str(value).split(",")
        pts = [[float(v) for v in str(item).strip().split("x")] for item in items]
        if any(len(p) != 2 or not all(map(math.isfinite, p)) for p in pts):
            return None
    except (TypeError, ValueError):
        return None
    area = hull(pts) if len(pts) > 2 else None
    return area if area is not None and len(area) > 2 else None


def _edges(area):
    """Outward unit normals n and offsets c: a point p is on the plate when n @ p <= c."""
    d = np.roll(area, -1, axis=0) - area
    n = np.c_[d[:, 1], -d[:, 0]] / np.linalg.norm(d, axis=1)[:, None]
    return n, np.einsum("ij,ij->i", n, area)


def _room(area, points):
    """Per edge, how far the points may still move toward it (negative: already past)."""
    n, c = _edges(area)
    return n, c - (points @ n.T).max(axis=0)


def plate_origin(area, part):
    """Where the plate holding `part` (world x, y) starts, or None if it can't be told."""
    lo, size = area.min(axis=0), np.ptp(area, axis=0)
    tries = [np.zeros(2)]
    if np.abs(lo).max() < 1e-6:   # else Orca's plate width isn't the bed's
        step = np.floor(size + 1e-6) * _STRIDE   # Orca keeps the width in whole mm
        col, row = np.floor((part.mean(axis=0)) / step)
        if col >= 0 and row <= 0:
            tries.append(np.array([col, row]) * step)
    for origin in tries:
        if _room(area, part - origin)[1].min() >= -_TOL:
            return origin
    return None


def move_for(area, points):
    """The shortest (dx, dy) putting every point on the plate, in whole mm (tenths if only
    that fits); None when no move does."""
    n, room = _room(area, points)
    def fits(t):
        return bool((n @ t <= room + _TOL).all())
    found = [n[i] * room[i] for i in range(len(n))]
    for i, j in itertools.combinations(range(len(n)), 2):
        m = n[[i, j]]
        if abs(np.linalg.det(m)) > 1e-9:
            found.append(np.linalg.solve(m, room[[i, j]]))
    found = [t for t in found if (n @ t <= room + 1e-6).all()]
    if not found:
        return None
    best = min(found, key=np.linalg.norm)
    for unit in (1.0, 0.1):
        whole = np.sign(best) * np.ceil(np.abs(best) / unit - 1e-6) * unit
        near = [whole + np.array([a, b]) * unit for a in range(-2, 3) for b in range(-2, 3)]
        near = [t for t in near if fits(t)]
        if near:
            return min(near, key=np.linalg.norm)
    return None


def _edge_words(area, points):
    n, room = _room(area, points)
    past = n[room < -_TOL]
    if not all(np.abs(e).max() > 1 - 1e-6 for e in _edges(area)[0]):
        return "edge"
    words = [w for w, axis, sign in (("left", 0, -1), ("right", 0, 1), ("front", 1, -1), ("back", 1, 1))
             if (past[:, axis] * sign > 0.5).any()]
    return f"{' and '.join(words)} edge{'s' if len(words) > 1 else ''}"


def _move_words(t):
    ways = ((t[0], "to the right", "to the left"), (t[1], "toward the back", "toward the front"))
    return " and ".join(f"{round(abs(v), 1):g} mm {plus if v > 0 else minus}"
                        for v, plus, minus in ways if abs(v) > 1e-6)


def line_for(area, who, points):
    """The warning for one instance whose outline `points` (on plate 1) leaves the plate."""
    move = move_for(area, points)
    if move is None:
        return (f"the fins, pad or sway braces on {who} don't fit on the plate this way up. "
                "Rotate the part and slice again.")
    return (f"the fins, pad or sway braces on {who} go past the plate's {_edge_words(area, points)}. "
            f"Move it at least {_move_words(move)} and slice again.")


def _digest(trafo, soup_xy):
    return hashlib.sha1(np.round(trafo[:3, :3], 6).tobytes() + np.round(soup_xy, 4).tobytes()).hexdigest()


def _supports(print_object):
    return _truthy(print_object.config_value("enable_support"))


class OffPlate:
    """Each sliced part's outline, kept while Orca is open. A moved part isn't sliced again.

    Orca slices identical objects once and runs no posSlice for the others, so an outline is
    also kept by shape: the posed part and whether its supports are on (Orca doesn't share a
    slice across that). A part's own entry counts only while its shape is still the same."""

    def __init__(self):
        self._lock = threading.Lock()
        self._parts = {}     # PrintObject id -> (shape, (part hull, part + fins hull) or None: no fins)
        self._shapes = {}    # shape -> the hulls
        self._pending = {}   # a plate's model object ids -> its lines, until a slice shows them

    def _keep(self, book, key, value):
        """Under the lock."""
        book.pop(key, None)
        book[key] = value
        while len(book) > _KEPT:
            del book[next(iter(book))]

    def _shape(self, po, soup):
        return _digest(np.asarray(po.trafo()), soup[:, :, :2].reshape(-1, 2)), _supports(po)

    def clear(self, print_object, soup_of):
        """posSlice is about to run for this part: no fins, for it or a copy, until record()."""
        with self._lock:
            self._parts.pop(print_object.id(), None)
            if not self._shapes:
                return
        soup = soup_of(print_object)
        if not len(soup):
            return
        shape = self._shape(print_object, soup)
        with self._lock:
            self._shapes.pop(shape, None)
            self._keep(self._parts, print_object.id(), (shape, None))

    def record(self, print_object, soup, fins):
        """The fins went into the layers. soup and fins: po.trafo() space, x and y."""
        soup = np.asarray(soup)
        part = hull(soup[:, :, :2].reshape(-1, 2))
        outlines = (part, hull(np.r_[part, hull(np.asarray(fins)[:, :, :2].reshape(-1, 2))]))
        shape = self._shape(print_object, soup)
        with self._lock:
            self._keep(self._parts, print_object.id(), (shape, outlines))
            self._keep(self._shapes, shape, outlines)

    def supports_step(self, print_object):
        """posSupportMaterial. Turning supports on or off reruns this and not posSlice, so
        the part keeps its fins under its new shape."""
        supports = _supports(print_object)
        with self._lock:
            entry = self._parts.get(print_object.id())
            if not entry or entry[0][1] == supports:
                return
            shape = (entry[0][0], supports)
            self._keep(self._parts, print_object.id(), (shape, entry[1]))
            if entry[1]:
                self._keep(self._shapes, shape, entry[1])
            else:
                self._shapes.pop(shape, None)

    def _outlines(self, po, soup_of):
        with self._lock:
            if po.id() not in self._parts and not self._shapes:
                return None
        soup = soup_of(po)
        if not len(soup):
            return None
        shape = self._shape(po, soup)
        with self._lock:
            entry = self._parts.get(po.id())
            if entry and entry[0] == shape:
                return entry[1]
            return self._shapes.get(shape)

    def take(self, on_plates):
        """The lines no slice has shown yet, for parts still in the project (None: unknown)."""
        with self._lock:
            pending, self._pending = self._pending, {}
        return list(dict.fromkeys(line for ids, lines in pending.items()
                                  if on_plates is None or ids <= on_plates for line in lines))

    def drop(self):
        with self._lock:
            self._pending = {}

    def check(self, print_, soup_of):
        """psSkirtBrim. Holds the lines for take(), in place of this plate's last ones.
        -> (the lines, what to log or None)."""
        by_model = {}
        for po in print_.objects():
            by_model.setdefault(po.model_object().id(), []).append(po)
        plate = frozenset(by_model)
        with self._lock:
            for ids in [ids for ids in self._pending if ids & plate]:
                del self._pending[ids]
            if not self._shapes and not any(e[1] for e in self._parts.values()):
                return [], None
        area, lines, unread = parse_area(print_.config_value("printable_area")), [], []
        if area is None:
            return [], {"off_plate": "the plate's printable_area could not be read"}
        for objects in by_model.values():
            mo = objects[0].model_object()
            instances = [i for i in mo.instances() if i.is_printable()]
            for instance in instances:
                m = np.asarray(instance.matrix(), dtype=np.float64)
                # the PrintObject this instance is printed from: the same turn and size, but
                # for shrinkage compensation, which scales along the plate's axes
                scale = [np.asarray(po.trafo())[:3, :3] @ np.linalg.inv(m[:3, :3]) for po in objects]
                k = min(range(len(objects)), key=lambda i: np.abs(scale[i] - np.eye(3)).max())
                d = np.diag(scale[k])
                if np.abs(scale[k] - np.diag(d)).max() > 1e-4 or not ((d > 0.9) & (d < 1.1)).all():
                    unread.append(f"{mo.name}: no sliced part matches an instance")
                    continue
                outlines = self._outlines(objects[k], soup_of)
                if outlines is None:
                    continue
                part, all_ = (o + m[:2, 3] for o in outlines[:2])
                origin = plate_origin(area, part)
                if origin is None:
                    unread.append(f"{mo.name}: which plate it is on could not be worked out")
                    continue
                if _room(area, all_ - origin)[1].min() < -_TOL:
                    who = f"a copy of {mo.name}" if len(instances) > 1 else mo.name
                    lines.append(line_for(area, who, all_ - origin))
        lines = list(dict.fromkeys(lines))
        if len(lines) > _LINES:
            lines = lines[:_LINES] + [f"{len(lines) - _LINES} more reach past the plate (see support_fins_log.jsonl)."]
        log = {}
        if lines:
            with self._lock:
                self._keep(self._pending, plate, lines)
            log["off_plate_lines"] = lines
        if unread:
            log["off_plate"] = unread
        return lines, log or None


_OFF_PLATE = OffPlate()
