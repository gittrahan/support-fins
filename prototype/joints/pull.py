#!/usr/bin/env python3
"""Pull a clip out of its slot, and push it in, on the computer: does the hook hold, or slide off?

    pip install numpy scipy shapely triangle
    python3 prototype/joints/pull.py <folder review.js wrote>/outline.json

Reads the outline that gets printed, rounds its corners the way a 0.4 mm nozzle does (0.2 mm on the clip, 0.1 mm on
the slot), shoves the clip hard to one side, and moves it in small steps. One arm and half the core, flat, large
bending, no friction, and a slot that does not flex. A few seconds.

WHAT TO BELIEVE. Whether the hook slides off, and roughly what the push feels like. NOT the breaking load: the plastic
here is a perfect spring that never yields, so a hook that holds is reported at the pull where the arm reaches 50 MPa.

CHECKED AGAINST TWO REAL PRINTS (2026-12-20): clip version 1 slides off at a pull a hand can manage, and it did. The
Luxo ball's pin, whose arm points back at the seam, never slides off (run on an earlier copy of this code, since the
pin has one hook an end and this reads our outline), and its owner cannot get it apart.
"""
import json, sys
from multiprocessing import Pool
import numpy as np, scipy.sparse as sp, scipy.sparse.linalg as sl, shapely, triangle
from shapely.geometry import LineString, Point, Polygon, box

E, NU, STRONG = 3000., .35, 50.                 # PLA along its layers, MPa
D = E / (1 - NU ** 2) * np.array([[1, NU, 0], [NU, 1, 0], [0, 0, (1 - NU) / 2]])
KC = 4e3                                        # contact stiffness, N/mm a node


def rounded(poly, r):
    return poly.buffer(-r).buffer(r)            # outside corners only


def mesh(poly, near):
    pts = []
    c = np.array(poly.exterior.coords)[:-1]
    for a, b in zip(c, np.roll(c, -1, 0)):
        h = .07 if LineString([a, b]).distance(near) < 1.2 else .2
        n = max(1, int(np.ceil(np.hypot(*(b - a)) / h)))
        pts += [a + (b - a) * k / n for k in range(n)]
    n = len(pts)
    t = triangle.triangulate(dict(vertices=np.array(pts), segments=np.c_[np.arange(n), (np.arange(n) + 1) % n]), 'pq28a0.02')
    return t['vertices'], t['triangles'], np.unique(t['segments'])


class Clip:
    def __init__(s, doc):
        sp_, hook = doc['spec'], doc['spec']['width'] / 2 + doc['spec']['hook']
        clip = rounded(Polygon(doc['clip']), .2).intersection(box(0, 0, 50, 99))
        s.part = rounded(box(-50, 0, 50, 99).difference(Polygon(doc['slot'])), .1)
        s.edge = s.part.boundary; shapely.prepare(s.part)
        s.at = np.array([hook - .3, sp_['hookAt']]); s.th = sp_['thick']
        s.X, s.T, s.bd = mesh(clip, Point(s.at)); s.n = len(s.X)
        s.hold = np.where((s.X[:, 0] < 1e-6) | (s.X[:, 1] < 1e-6))[0]            # the middle of the core
        P = s.X[s.T]; J = np.stack([P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]], 2)
        s.w = np.linalg.det(J) / 2 * s.th
        s.G = np.einsum('ij,njk->nik', np.array([[-1, -1], [1, 0], [0, 1.]]), np.linalg.inv(J))
        s.dof = (2 * s.T[:, :, None] + np.arange(2)).reshape(-1, 6)
        free = np.ones((s.n, 2), bool); free[s.hold] = False
        s.free = np.where(free.ravel())[0]; s.U = np.zeros((s.n, 2))

    def state(s, U, off):
        """Energy, force on every node and stiffness, for the plastic plus the contact."""
        F = np.einsum('nki,nkj->nij', U[s.T], s.G) + np.eye(2)
        C = .5 * (np.einsum('nki,nkj->nij', F, F) - np.eye(2)); e = np.stack([C[:, 0, 0], C[:, 1, 1], 2 * C[:, 0, 1]], 1)
        S = e @ D; B = np.zeros((len(F), 3, 6)); G = s.G
        for a in range(3):
            for i in range(2):
                B[:, 0, 2 * a + i] = F[:, i, 0] * G[:, a, 0]
                B[:, 1, 2 * a + i] = F[:, i, 1] * G[:, a, 1]
                B[:, 2, 2 * a + i] = F[:, i, 0] * G[:, a, 1] + F[:, i, 1] * G[:, a, 0]
        K = np.einsum('nki,kl,nlj,n->nij', B, D, B, s.w)
        Sm = np.stack([S[:, [0, 2]], S[:, [2, 1]]], 1); g = np.einsum('nai,nij,nbj,n->nab', G, Sm, G, s.w)
        for i in range(2):
            K[:, i::2, i::2] += g
        R = np.zeros((s.n, 2)); np.add.at(R, s.T.ravel(), np.einsum('nki,nk,n->ni', B, S, s.w).reshape(-1, 2))
        x = s.X[s.bd] + U[s.bd] - off; pts = shapely.points(x); k = np.where(shapely.contains(s.part, pts))[0]
        deep = x[k] - shapely.get_coordinates(shapely.line_interpolate_point(s.edge, shapely.line_locate_point(s.edge, pts[k])))
        s.C, s.stress = C, np.einsum('nij,njk,nlk->nil', F, Sm, F) / np.linalg.det(F)[:, None, None]
        return .5 * ((e * S).sum(1) * s.w).sum() + .5 * KC * (deep ** 2).sum(), R, K, s.bd[k], deep.reshape(-1, 2)

    def move(s, d, off):
        """Slide the middle to d along the slot and let the arm settle. Returns the force it takes."""
        s.U += np.array([0, d]) - s.U[s.hold[0]]; U = s.U; now = s.state(U, off)
        for _ in range(40):
            en, R, K, cn, g = now; r = R.copy(); np.add.at(r, cn, KC * g); r = r.ravel(); s.left = np.abs(r[s.free]).max()
            if s.left < 1e-2:
                break
            I, J, V = [np.repeat(s.dof, 6, 1).ravel()], [np.tile(s.dof, (1, 6)).ravel()], [K.ravel()]
            nn = g / (np.hypot(*g.T)[:, None] + 1e-12)
            for a in range(2):
                for b in range(2):
                    I.append(2 * cn + a); J.append(2 * cn + b); V.append(KC * nn[:, a] * nn[:, b])
            M = sp.csc_matrix((np.concatenate(V), (np.concatenate(I), np.concatenate(J))), (2 * s.n,) * 2)[s.free][:, s.free]
            dU = np.zeros(2 * s.n); dU[s.free] = sl.spsolve(M + 1e-3 * sp.eye(M.shape[0], format='csc'), -r[s.free]); dU = dU.reshape(-1, 2)
            t = min(1, .15 / np.abs(dU).max())
            while (now := s.state(U + t * dU, off))[0] > en + 1e-9 and t > 1e-3:
                t /= 2
            U = U + t * dU
        s.U = U
        return 2 * now[1][s.hold].sum(0)[1]      # both arms

    def swing(s):
        return s.U[np.argmin(np.hypot(*(s.X - s.at).T))][0]

    def strain(s):
        return 100 * np.percentile(np.abs(np.linalg.eigvalsh(s.C)).max(1), 99.5)

    def mpa(s):
        a, b, c = s.stress[:, 0, 0], s.stress[:, 1, 1], s.stress[:, 0, 1]
        return np.percentile(np.sqrt(a * a + b * b - a * b + 3 * c * c), 97)


def pull(doc):
    s, gap = Clip(doc), doc['spec']['gap']; best = 0; swung = 0
    for d in np.arange(.1, 1.5, .04):
        f = -s.move(-d, np.array([gap, 0]))
        if f > best:
            best, swung = f, s.swing()
        elif best > 2 and f < best * .5:
            return f'[pull] the hook SLIDES OFF at about {best:.0f} N a clip ({best / 9.81:.1f} kg), swinging {-swung:.2f} mm in'
        if best > 2 and s.mpa() > STRONG:
            return f'[pull] the hook HOLDS, swung {swung:+.2f} mm out; the arms reach {STRONG:.0f} MPa at about {best:.0f} N a clip ({best / 9.81:.0f} kg)'
    return f'[pull] the hook on the far side NEVER CATCHES the step ({best:.0f} N at most, {s.left:.3f} left over)'


def push(doc):
    s, spec = Clip(doc), doc['spec']; start = spec['hookAt'] + spec['land'] + spec['ramp'] + .1; most = bend = left = 0
    for d in np.linspace(-start, 0, 24):
        most = max(most, s.move(d, np.array([-spec['gap'], 0]))); bend = max(bend, s.strain()); left = max(left, s.left)
    note = '' if left < .05 else f' (did not settle: {left:.2f} N left over)'
    return f'[push] about {most:.0f} N an end before friction, arms stretch {bend:.1f}%; {s.strain():.2f}% once home{note}'


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    doc = json.load(open(sys.argv[1]))
    with Pool(2) as pool:
        jobs = [pool.apply_async(f, (doc,)) for f in (push, pull)]
        for j in jobs:
            print(j.get())
