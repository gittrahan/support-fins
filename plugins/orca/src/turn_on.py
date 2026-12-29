"""The "Turn on Support Fins" and "Turn off Support Fins" actions in Orca's Plugins dialog.

Activating the plugin is not enough for fins: the process preset has to list it, at the
bottom of Process > Others > Slicing Pipeline Plugin. These two Script capabilities edit
that list in the current process preset, and leave the other plugins in it alone.

What Orca does with it (2.5.4, read and tried):
  * The list is names in quotes joined with ";" (ConfigOptionStrings), as a string.
  * A slice finds the plugins through the preset's "plugins" setting ("name;uuid;capability"),
    which Orca rebuilds only when the list is written. A preset saved with another install of
    Support Fins names us but points at that one, and gets no fins. So turning on writes the
    list even when we are in it already.
  * Orca never saves the preset for us, and only a Script capability may edit it.
  * A Script that raises or returns a failure makes Orca UNLOAD the whole plugin, fins
    included. So run() never does: a problem comes back as "skipped", with its reason.
"""
import orca

CAPABILITY = "Support Fins"   # the name the preset lists: SupportFinsSlicing.get_name()
_LIST_KEY = "slicing_pipeline_plugin"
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


def _on(value):
    return str(value).strip().lower() in ("1", "true", "yes", "on")


def turn_on(settings):
    """-> (message, needs a look, what happened). `settings` is the plugin's own config."""
    names, resolved = _listed(), _preset().config_value("plugins")
    listed = CAPABILITY in names
    orca.host.preset.process.update(_LIST_KEY, join_names(names if listed else names + [CAPABILITY]))
    preset = _preset()
    if CAPABILITY not in _listed():
        raise RuntimeError("Orca did not keep the change")
    if not listed:
        done, lines = "added", [f'Support Fins is on in the process preset "{preset.name}".']
    elif preset.config_value("plugins") != resolved:
        done, lines = "relinked", [f'The process preset "{preset.name}" pointed at another install of Support Fins. '
                                   "It uses this one now."]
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
                     "Turn off Enable support to get fins.")
    if preset.is_dirty:
        lines.append("Save the preset to keep it on.")
    return " ".join(lines), look, done


def turn_off(settings):
    names = _listed()
    if CAPABILITY not in names:
        return f'Support Fins was already off in the process preset "{_preset().name}".', False, "already off"
    orca.host.preset.process.update(_LIST_KEY, join_names([n for n in names if n != CAPABILITY]))
    if CAPABILITY in _listed():
        raise RuntimeError("Orca did not keep the change")
    preset = _preset()
    text = f'Support Fins is off in the process preset "{preset.name}".'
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
