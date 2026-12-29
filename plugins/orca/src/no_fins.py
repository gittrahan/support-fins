"""Why parts got no fins, when nothing went wrong with the slice: Orca's supports are on for
them, or numpy is missing. Said once, in the notification shown when slicing completes.

The slicing hook reports here from Orca's slicing worker and must never call Orca's UI
(it can freeze Orca). on_lifecycle_event takes the lines on the UI thread and shows them.

What Orca does (2.5.4, read and tried):
  * Turning Enable support on or off runs only the support step again, not posSlice where
    fins go in (unless the support's top Z distance is 0). So a part skipped for its
    supports still has no fins after they go off. Rotating it makes a new print object,
    which is sliced from the start, and the fins come.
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


def supports_on_text(names):
    """Each name once: parts of one name can be copies, which can't all be counted."""
    names = list(dict.fromkeys(names))
    words = names[:_NAMES_SHOWN] + (["more"] if len(names) > _NAMES_SHOWN else [])
    listed = words[0] if len(words) == 1 else f"{', '.join(words[:-1])} and {words[-1]}"
    return (f"no fins on {listed}, where Orca's supports are on. To get fins where they are needed, turn off "
            "Enable support, rotate each part a little around Z (or Orca keeps its old slice), and slice again.")


class NoFins:
    """What is waiting to be said, and what was said. A message waits for a slice that
    finishes, so a cancelled one loses nothing, and counts as said once it was shown."""

    def __init__(self):
        self._lock = threading.Lock()
        self._waiting = {}   # part id -> name
        self._said = {}      # part id -> whether its supports were on when last seen
        self._numpy = None   # None, "waiting" or "said"

    def skipped(self, part, name):
        """posSlice left the part to its supports."""
        with self._lock:
            if not self._said.get(part):
                self._waiting[part] = name

    def sliced(self, part, supports):
        """posSlice handed the part to the fin engine."""
        with self._lock:
            self._waiting.pop(part, None)
            if not supports:
                self._said.pop(part, None)

    def supports_step(self, part, name, supports, skip):
        """The support step ran, alone when only the supports changed: the one sign of them
        going off and back on for a part nobody rotates. A part with fins is not in _said,
        and keeps them, so its supports going on is not a skip."""
        with self._lock:
            if not supports:
                if self._waiting.pop(part, None) is not None or part in self._said:
                    self._said[part] = False
            elif skip and self._said.get(part) is False:
                self._waiting[part] = name

    def numpy_missing(self):
        with self._lock:
            self._numpy = self._numpy or "waiting"

    def drop(self):
        """Fins were switched off in the plugin's settings: nothing waits any more."""
        with self._lock:
            self._waiting.clear()
            if self._numpy == "waiting":
                self._numpy = None

    def lines(self, finished, on_plates):
        """-> (notes for _show_notes, a function to call once they are on screen). on_plates:
        the ids of the parts in the project now (None: not known), so a part deleted or
        closed since a cancelled slice is not named. A slice that failed (finished False)
        leaves the skipped parts for one that finishes."""
        with self._lock:
            if on_plates is not None:
                self._waiting = {p: n for p, n in self._waiting.items() if p in on_plates}
            numpy = self._numpy == "waiting"
            parts = dict(self._waiting) if finished else {}
        notes = [(None, NUMPY_MISSING, "warning")] if numpy else []
        if parts:
            notes.append((None, supports_on_text(parts.values()), "info"))

        def shown():
            with self._lock:
                if numpy:
                    self._numpy = "said"
                for part in parts:
                    if self._waiting.pop(part, None) is not None:
                        self._said[part] = True
        return notes, shown


_NO_FINS = NoFins()
