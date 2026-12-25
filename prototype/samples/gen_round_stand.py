"""The part behind "Try a sample model" (web/samples/round-stand.stl): our own design, so
the site can ship it. Needs numpy and trimesh.

    python3 prototype/samples/gen_round_stand.py web/samples/round-stand.stl

A small round display stand: a tray with a lip on a post and a foot. It is meant to print the
way it loads: the tray's underside is a plain overhang, upside down the lip leaves the
whole tray floor in the air, and tipped over onto the two rims it still needs most of the
supports. So the page's tip that another way up is better stays quiet
(tests/sample_model.test.js).
"""
import math
import sys

import numpy as np
import trimesh

FOOT, POST, TRAY = 24, 12, 32       # radii, mm
HEIGHT, PLATE, LIP, LIP_W, FILLET = 22, 4, 4, 2.4, 4
SECTIONS = 96


def outline():
    """(radius, height) points up the outside and back in over the tray floor."""
    p = [(0, 0), (FOOT - 1, 0), (FOOT, 1), (FOOT, PLATE - 1), (FOOT - 1, PLATE)]
    for i in range(7):              # foot into post
        a = math.radians(270 - 15 * i)
        p.append((POST + FILLET + FILLET * math.cos(a), PLATE + FILLET + FILLET * math.sin(a)))
    p += [(POST, HEIGHT - PLATE), (TRAY - 0.6, HEIGHT - PLATE), (TRAY, HEIGHT - PLATE + 0.6)]
    top, inner = HEIGHT + LIP, TRAY - LIP_W
    p += [(TRAY, top - 0.8), (TRAY - 0.8, top), (inner + 0.8, top), (inner, top - 0.8)]
    p += [(inner, HEIGHT + 1.5), (inner - 1.5, HEIGHT), (0, HEIGHT)]
    return np.array(p, float)


if __name__ == '__main__':
    mesh = trimesh.creation.revolve(outline(), sections=SECTIONS)
    assert mesh.is_watertight and mesh.volume > 0
    mesh.export(sys.argv[1])
    print(len(mesh.faces), 'faces', mesh.extents, 'mm')
