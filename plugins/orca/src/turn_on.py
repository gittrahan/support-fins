"""The "Turn on Support Fins" and "Turn off Support Fins" actions in Orca's Plugins dialog.

Activating the plugin is not enough for fins: the process preset has to list it, at the
bottom of Process > Others > Slicing Pipeline Plugin. These two Script capabilities edit
that list in the current process preset, and keep the other plugins in it.

What Orca does with it (2.5.4, read and tried):
  * The list is names in quotes joined with ";" (ConfigOptionStrings), as a string.
  * A slice finds the plugins through the preset's "plugins" setting ("name;uuid;capability"),
    which Orca works out again when the list is written or the preset saved. A preset saved
    with another install of Support Fins names us but points at that one, and gets no fins.
    So turning on writes the list again when our entry there isn't this install.
  * That rebuild leaves out the reference of any listed plugin that isn't loaded (its name
    stays), so nothing is written when nothing has to change.
  * Taking us out of the list also drops this preset's own Support Fins settings, as taking
    us out by hand does.
  * Orca never saves the preset for us, and only a Script capability may edit it.
  * A Script that raises or returns a failure makes Orca UNLOAD the whole plugin, fins
    included. So run() never does: a problem comes back as "skipped", with its reason.
"""
import os

import orca

CAPABILITY = "Support Fins"   # the name the preset lists: SupportFinsSlicing.get_name()
_LIST_KEY = "slicing_pipeline_plugin"
_OVERRIDES_KEY = "print_plugin_config_overrides"   # plugin settings kept in the preset
_BY_HAND = "Process > Others > Slicing Pipeline Plugin (Advanced settings)"


def split_names(text):
    """Orca's serialized string list -> names, as its unescape_strings_cstyle reads it."""
    text = text or ""
    names, i, n = [], 0, len(text)
    while i < n:
        while i < n and text[i] in " \t":
            i += 1
        if i == n:
            break
        name = []
        if text[i] == '"':
            i += 1
            while True:
                if i >= n:
                    raise ValueError(f"unreadable plugin list: {text}")
                c = text[i]
                i += 1
                if c == '"':
                    break
                if c == "\\":
                    if i >= n:
                        raise ValueError(f"unreadable plugin list: {text}")
                    c = {"n": "\n", "r": "\r"}.get(text[i], text[i])
                    i += 1
                name.append(c)
            while i < n and text[i] in " \t":
                i += 1
            if i < n and text[i] != ";":
                raise ValueError(f"unreadable plugin list: {text}")
        else:
            while i < n and text[i] != ";":
                name.append(text[i])
                i += 1
        names.append("".join(name))
        i += 1   # the ";"
    return names


def join_names(names):
    def quoted(s):
        for raw, escaped in (("\\", "\\\\"), ('"', '\\"'), ("\n", "\\n"), ("\r", "\\r")):
            s = s.replace(raw, escaped)
        return f'"{s}"'
    return ";".join(quoted(n) for n in names)


def _preset():
    return orca.host.preset_bundle().current_process_preset()


def _listed():
    return split_names(_preset().config_value(_LIST_KEY))


def _links():
    """Our references in "plugins", which decide the install a slice runs."""
    return [r for r in split_names(_preset().config_value("plugins")) if r.rsplit(";", 1)[-1] == CAPABILITY]


def _this_install(link):
    """Whether a "name;uuid;capability" reference is this file. Orca finds a cloud plugin
    (_subscribed/<user>/<uuid>/) by its uuid only, and a local one by its file name. A miss
    only means the list is written again; a wrong match would leave the part without fins."""
    name, uuid = (link.rsplit(";", 2) + ["", ""])[:2]
    folder, file = os.path.split(os.path.abspath(__file__))
    if os.path.basename(os.path.dirname(os.path.dirname(folder))) == "_subscribed":
        return uuid == os.path.basename(folder)
    return not uuid and name == os.path.splitext(file)[0]


def _on(value):
    return str(value).strip().lower() in ("1", "true", "yes", "on")


def turn_on(settings):
    """-> (message, needs a look, what happened). `settings` is the plugin's own config."""
    names, links = _listed(), _links()
    listed = CAPABILITY in names
    if not (listed and links and _this_install(links[0])):   # a slice follows the first
        orca.host.preset.process.update(_LIST_KEY, join_names(names if listed else names + [CAPABILITY]))
        if CAPABILITY not in _listed() or not _links():
            raise RuntimeError("Orca did not keep the change")
    preset = _preset()
    if not listed:
        done, lines = "added", [f'Support Fins is on in the process preset "{preset.name}".']
    elif _links() != links:
        done, lines = "relinked", [f'The process preset "{preset.name}" listed Support Fins but was not linked to '
                                   "this install of it. It is now."]
    else:
        done, lines = "already on", [f'Support Fins was already on in the process preset "{preset.name}".']
    look = False
    if not _on(settings.get("enabled", True)):
        look = True
        lines.append("It is turned off in its own settings (Plugins > Support Fins > Config), so parts get no fins "
                     "until you turn it on there.")
    elif settings.get("apply_to") != "all" and _on(preset.config_value("enable_support")):
        look = True
        lines.append("Orca's own supports are on in this preset, and parts that use them get no fins. "
                     "To get fins, turn off Enable support, and rotate any part already sliced with it on "
                     "a little around Z (or Orca keeps its old slice).")
    if preset.is_dirty:
        lines.append("The preset has unsaved changes: save it to keep this on." if done == "already on"
                     else "Save the preset to keep it on.")
    return " ".join(lines), look, done


def turn_off(settings):
    names = _listed()
    if CAPABILITY not in names:
        return f'Support Fins was already off in the process preset "{_preset().name}".', False, "already off"
    settings_here = _preset().config_value(_OVERRIDES_KEY)
    orca.host.preset.process.update(_LIST_KEY, join_names([n for n in names if n != CAPABILITY]))
    if CAPABILITY in _listed():
        raise RuntimeError("Orca did not keep the change")
    preset = _preset()
    text = f'Support Fins is off in the process preset "{preset.name}".'
    if preset.config_value(_OVERRIDES_KEY) != settings_here:
        text += " The Support Fins settings kept in this preset went with it."
    return text + (" Save the preset to keep it off." if preset.is_dirty else ""), False, "removed"


def run(action, settings, write_log):
    """One click: edit the preset, say what happened in a notification and in the Plugins
    dialog's status line, and log it. Never raises and never fails (see the top)."""
    entry = {"action": action.__name__}
    try:
        text, look, entry["done"] = action(settings)
        result = orca.ExecutionResult.success(text)
    except Exception as e:
        entry["error"] = f"{type(e).__name__}: {e}"
        word = "on" if action is turn_on else "off"
        text, look = f"Support Fins could not be turned {word}: {e}. You can do it by hand in {_BY_HAND}.", True
        result = orca.ExecutionResult.skipped(text)
    try:
        ui = orca.host.ui
        level = "WarningNotificationLevel" if look else "ImportantNotificationLevel"
        ui.push_notification(getattr(ui.NotificationLevel, level), text)
    except Exception as e:   # the status line still says it
        entry["notification_error"] = f"{type(e).__name__}: {e}"
    write_log(entry)
    return result
