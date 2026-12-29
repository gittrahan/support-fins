"""Why parts got no fins, when nothing went wrong with the slice: Orca's supports are on for
them, or numpy is missing. Said once, in the notification shown when slicing completes.

The slicing hook reports here from Orca's slicing worker and must never call Orca's UI
(it can freeze Orca). on_lifecycle_event takes the lines on the UI thread and shows them.

What Orca does (2.5.4, read and tried):
  * Turning Enable support on or off runs only the support step again, not posSlice where
    fins go in (unless the support's top Z distance is 0). So a part skipped for its
    supports still has no fins after they go off, and no supports either. If only those
    held it up, its first layer is empty and Orca refuses the slice, advising supports.
    Rotating it makes a new print object, sliced from the start, and the fins come.
  * An object keeps its id when it is renamed, moved or rotated, and no id is used twice.
    Identical copies share one slice, so the hook hears of only one of them.
  * numpy sits in the "python" folder of Orca's data folder, shared by all plugins. Orca
    refuses to load a plugin whose packages did not install, so a numpy missing here is one
    that looks installed and does not import. Without that folder Orca installs it again.
"""
import threading

_NAMES_SHOWN = 4

NUMPY_MISSING = ("no fins can be made, because numpy, a package Orca installs for this plugin, did not load. "
                 "Close Orca and open it again with the internet on. If this message comes back, open "
                 "Help > Show Configuration Folder, close Orca, delete the folder named python there, "
                 "and open Orca again with the internet on.")


def _name_list(names):
    """Each name once: parts of one name can be copies, which can't all be counted."""
    names = list(dict.fromkeys(names))
    words = names[:_NAMES_SHOWN] + (["more"] if len(names) > _NAMES_SHOWN else [])
    return words[0] if len(words) == 1 else f"{', '.join(words[:-1])} and {words[-1]}"


def supports_on_text(names):
    return (f"no fins on {_name_list(names)}, where Orca's supports are on. To get fins where they are needed, turn off "
            "Enable support, rotate each part a little around Z (or Orca keeps its old slice), and slice again.")


def bare_text(names):
    return (f"no supports and no fins on {_name_list(names)} yet: Orca kept its old slice. Rotate each part "
            "a little around Z and slice again.")


class NoFins:
    """What is waiting to be said, and what was said. A message waits for a slice that
    finishes, so a cancelled one loses nothing, and counts as said once it was shown."""

    def __init__(self):
        self._lock = threading.Lock()
        self._waiting = {}   # part id -> name: skipped for its supports
        self._bare = {}      # part id -> name: skipped, and its supports then went off
        self._said = {}      # part id -> whether its supports were on when last seen
        self._numpy = None   # None, "waiting" or "said"

    def skipped(self, part, name):
        """posSlice left the part to its supports."""
        with self._lock:
            self._bare.pop(part, None)
            if not self._said.get(part):
                self._waiting[part] = name

    def sliced(self, part):
        """posSlice handed the part to the fin engine."""
        with self._lock:
            for known in (self._waiting, self._bare, self._said):
                known.pop(part, None)

    def supports_step(self, part, name, supports):
        """The support step ran, alone when only the supports changed: the one sign of them
        going off and back on for a part nobody rotates. A part with fins is in neither
        _waiting nor _said, and keeps them, so its supports changing is not news."""
        with self._lock:
            if not supports:
                if self._waiting.pop(part, None) is not None or self._said.get(part):
                    self._said[part] = False
                    self._bare[part] = name
            else:
                self._bare.pop(part, None)
                if self._said.get(part) is False:
                    self._waiting[part] = name

    def numpy_missing(self):
        with self._lock:
            self._numpy = self._numpy or "waiting"

    def drop(self):
        """Fins were switched off in the plugin's settings: nothing waits any more."""
        with self._lock:
            self._waiting.clear()
            self._bare.clear()
            if self._numpy == "waiting":
                self._numpy = None

    def lines(self, finished, on_plates):
        """-> (notes for _show_notes, a function to call once they are on screen). on_plates:
        the ids of the parts in the project now (None: not known), so a part deleted or
        closed since a cancelled slice is not named. A slice that failed (finished False)
        leaves the skipped parts for one that finishes, but not the bare ones: they can be
        why it failed."""
        with self._lock:
            if on_plates is not None:
                self._waiting = {p: n for p, n in self._waiting.items() if p in on_plates}
                self._bare = {p: n for p, n in self._bare.items() if p in on_plates}
            numpy = self._numpy == "waiting"
            parts, bare = dict(self._waiting) if finished else {}, dict(self._bare)
        notes = [(None, NUMPY_MISSING, "warning")] if numpy else []
        if bare:
            notes.append((None, bare_text(bare.values()), "warning"))
        if parts:
            notes.append((None, supports_on_text(parts.values()), "info"))

        def shown():
            with self._lock:
                if numpy:
                    self._numpy = "said"
                for part in parts:
                    if self._waiting.pop(part, None) is not None:
                        self._said[part] = True
                for part in bare:
                    self._bare.pop(part, None)
        return notes, shown


_NO_FINS = NoFins()
