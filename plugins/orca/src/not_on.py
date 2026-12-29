"""The process preset doesn't list Support Fins, so parts slice with no fins and no word: say so.

Ticking the plugin in Orca's Plugins dialog is not enough (see turn_on.py), and another
preset may not list it either. A notification says so when a part is added, or else when a
slice finishes (the part was there before the plugin loaded). Once per preset, remembered
across restarts; Turn off Support Fins silences its preset for good, Turn on forgets it.

It only reads the preset: Orca supports editing one from a running Script action alone.
A preset that names us with no reference in "plugins" gets its fins: at slice time Orca
resolves the name to the loaded plugin (2.5.4, execute_capabilities_from_refs). One with a
reference runs that install and no other. That install can't be us if it isn't ours, and no
other copy of Support Fins is loaded beside us: Orca refuses to load a second plugin with a
capability of the same name ("Capability collision"), so an old copy still on disk runs
nothing either.

Orca sends both events on its UI thread, and to every loaded capability whether or not the
preset lists it (2.5.4, PluginManager::dispatch_lifecycle_event).

What is remembered sits in support_fins_notice.json in the orca_plugins folder, where Orca
keeps plugin settings, not in the plugin's own folder: an Orca Cloud update replaces that
folder, and the log with it. Presets are known by name, so one saved under a new name is a
new preset. A file that can't be read or written costs no more than the message once more
per Orca session.
"""
import json
import os
import threading

import orca

_MEMORY_FILE = "support_fins_notice.json"


def _memory_path():
    """In the nearest orca_plugins folder above this file, else beside it."""
    here = os.path.dirname(os.path.abspath(__file__))
    folder = here
    while os.path.dirname(folder) != folder:
        if os.path.basename(folder) == "orca_plugins":
            return os.path.join(folder, _MEMORY_FILE)
        folder = os.path.dirname(folder)
    return os.path.join(here, _MEMORY_FILE)


class Memory:
    """Preset name -> "told" (the message was shown) or "off" (Turn off was run on it).
    What this session changed wins over the file, so it holds if the file can't be written."""

    def __init__(self, path=None):
        self.path = path or _memory_path()
        self._changed = {}   # name -> "told", "off" or None (forgotten)
        self._lock = threading.Lock()   # a Script runs off the UI thread

    def _read(self):
        try:
            with open(self.path, encoding="utf-8") as f:
                data = json.load(f)
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    def get(self, name):
        with self._lock:
            return self._changed[name] if name in self._changed else self._read().get(name)

    def set(self, name, value):
        with self._lock:
            self._changed[name] = value
            data = self._read()
            if data.get(name) == value:
                return
            if value is None:
                data.pop(name, None)
            else:
                data[name] = value
            try:
                part = self.path + ".part"
                with open(part, "w", encoding="utf-8") as f:
                    json.dump(data, f)
                os.replace(part, self.path)   # never a half-written file
            except Exception:
                pass


_TOLD = Memory()


def not_on_text(preset_name, listed):
    """listed: the preset names Support Fins, but points at another install of it."""
    start = (f'The process preset "{preset_name}" lists Support Fins but is not linked to this install of it.'
             if listed else f'Support Fins is not on in the process preset "{preset_name}".')
    return start + " To get fins, open Plugins, click the play button next to Turn on Support Fins, then slice."


def say_not_on(settings):
    """Show the message if the current preset would slice with no fins and hasn't been told.
    -> the preset's name if it was shown. UI thread only. `settings` is the plugin's config."""
    if not _on(settings.get("enabled", True)) or not hasattr(orca.host, "preset_bundle"):
        return None
    printer = getattr(orca.host.preset_bundle(), "current_printer_preset", None)
    if printer and printer().config_value("printer_technology") == "SLA":   # resin: no fins
        return None
    preset = _preset()
    text = preset.config_value(_LIST_KEY)
    if text is None:   # no such setting: not a preset that could list us
        return None
    listed = CAPABILITY in split_names(text)
    if listed:
        links = _links()
        if not links or _this_install(links[0]):
            return None
    name = preset.name
    if _TOLD.get(name):
        return None
    ui = orca.host.ui
    ui.push_notification(ui.NotificationLevel.WarningNotificationLevel, not_on_text(name, listed))
    _TOLD.set(name, "told")
    return name


def remember_click(entry):
    """A Turn on / Turn off click, as run() logs it."""
    if "done" not in entry:   # it failed: the preset is as it was
        return
    try:
        _TOLD.set(_preset().name, "off" if entry["action"] == "turn_off" else None)
    except Exception:
        pass
