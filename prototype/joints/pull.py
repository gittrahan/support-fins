#!/usr/bin/env python3
"""Push a clip into its slot and pull it out, on the computer: does it click, does it rattle, does the hook hold?

    pip install numpy scipy shapely triangle
    python3 prototype/joints/pull.py <folder review.js wrote>/outline.json

Reads the outline that gets printed, rounds its corners the way a 0.4 mm nozzle does (0.2 mm on the clip, 0.1 mm on
the slot), shoves the clip to one side as far as the collar lets it go, and moves it in small steps. One arm and half
the core, flat, large bending, and a slot that does not flex. About a minute.

  room   how far short of home the hook's point gets past the step. Pushing the second half on leaves the clip `seat`
         short of home in it, so room has to be more than seat or that side never clicks
  play   how far one half can move before the hook meets the step. The seam opens twice this
  hold   the pull at which the arm reaches 50 MPa, or at which the hook slides off

It repeats all three with the step printed 0.05 mm high and low, and the slot's walls 0.08 wide and 0.05 tight.

FRICTION. The hook's back slopes, so it holds partly on friction. Friction MU on a slope pushes exactly like no friction
on a slope that much shallower, so that is what gets simulated. 0.15 is low for PLA on PLA.

WHAT TO BELIEVE. Whether the hook slides off, and roughly what the push feels like. NOT the breaking load: the plastic
here is a perfect spring that never yields, so a hook that holds is reported at the pull where the arm reaches 50 MPa.

CHECKED AGAINST TWO REAL PRINTS (2026-12-20): clip version 1 slides off at a pull a hand can manage, and it did. The
Luxo ball's pin, whose arm points back at the seam, never slides off (run on an earlier copy of this code, since the
pin has one hook an end and this reads our outline), and its owner cannot get it apart. Version 2 (2026-12-21) held and
rattled: this gives it 0.2 mm of play a side.
"""
import copy, json, sys
from multiprocessing import Pool
import numpy as np, scipy.sparse as sp, scipy.sparse.linalg as sl, shapely, triangle
from shapely.geometry import LineString, Point, Polygon, box

E, NU, STRONG, MU = 3000., .35, 50., .15        # PLA along its layers, MPa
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
        w = sp_['width'] / 2 + sp_['gap']; m = sp_['mouth']                       # the flared mouth is not in the outline
        slot = Polygon(doc['slot']).union(Polygon([(-w - m - 1, -1), (w + m + 1, -1), (w, m), (-w, m)]))
        s.part = rounded(box(-50, 0, 50, 99).difference(slot), .1)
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


def misprint(doc, step, wall):
    """The same clip in a slot whose step printed `step` too high and whose walls printed `wall` too wide, each side."""
    d = copy.deepcopy(doc)
    for p in d['slot']:
        p[1] += step if abs(p[1] - doc['spec']['lip']) < 1e-6 else 0
        p[0] += np.sign(p[0]) * wall
    d['spec']['gap'] += wall
    return d


def eased(doc):
    """The clip with its hooks' backs shallower by the friction angle, turned about where they meet the step."""
    d, s = copy.deepcopy(doc), doc['spec']; arm = s['width'] / 2; at = arm + s['gap'] + s['press']
    t = np.tan(np.radians(s['backDeg']) - np.arctan(MU)); low = s['lip'] + (arm - at) * t
    for p in d['clip']:
        if min(abs(p[1] - s['hookAt']), abs(p[1] - s['hookTip'])) < 1e-6 and p[0] > 0:
            p[1] = max(low, s['lip'] + (p[0] - at) * t)
    return d


def room(doc):
    s, spec = Clip(doc), doc['spec']; off = np.array([-spec['seat'], 0]); was = None
    for d in list(np.linspace(-spec['hookTip'] - spec['land'] - spec['ramp'] - .1, -.5, 9)) + list(np.arange(-.3, .1, .02)):
        s.move(d, off); now = s.swing()
        if was is not None and d > -.5 and now - was > .12:
            return -d
        was = now
    return -1


def pull(doc):
    """(play, hold in N, whether it slid off)"""
    s = Clip(eased(doc)); off = np.array([doc['spec']['seat'], 0]); best = 0; play = None
    for d in np.linspace(.2, 0, 6):             # let the arm spring out from past the step, the way it gets there
        s.move(d, off)
    for d in list(np.arange(0, .3, .01)) + list(np.arange(.3, 1., .04)):
        f = -s.move(-d, off); best = max(best, f)
        if play is None and f >= 1:
            play = d
        if best > 2 and (f < best * .5 or s.mpa() > STRONG):
            return play, best, f < best * .5
    return play, best, True


def push(doc):
    s, spec = Clip(doc), doc['spec']; start = spec['hookTip'] + spec['land'] + spec['ramp'] + .1; most = bend = left = 0
    for d in np.linspace(-start, 0, 24):
        most = max(most, s.move(d, np.array([-spec['seat'], 0]))); bend = max(bend, s.strain()); left = max(left, s.left)
    note = '' if left < .05 else f' (did not settle: {left:.2f} N left over)'
    return f'[push] about {most:.0f} N an end before friction and the rails, arms stretch {bend:.1f}%{note}'


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    doc = json.load(open(sys.argv[1]))
    if 'backDeg' not in doc['spec']:
        sys.exit('pull.py: that outline is from before version 3; use the pull.py committed with it')
    cases = [('as drawn', 0, 0), ('step 0.05 high', .05, 0), ('step 0.05 low', -.05, 0), ('walls 0.08 wide', 0, .08), ('walls 0.05 tight', 0, -.05)]
    with Pool(3) as pool:
        first = pool.apply_async(push, (doc,))
        jobs = [(n, pool.apply_async(room, (d,)), pool.apply_async(pull, (d,))) for n, a, b in cases for d in [misprint(doc, a, b)]]
        print(first.get(), flush=True)
        for name, r, p in jobs:
            r, (play, best, slid) = r.get(), p.get(); need = doc['spec']['seat']
            print(f"[{name:16}] room {r:.2f} {'ok' if r > need else 'TOO LITTLE'} (needs {need}), play {play:.2f}, "
                  f"{'SLIDES OFF' if slid else 'holds, arms at their limit'} at {best:.0f} N a clip ({best / 9.81:.0f} kg)", flush=True)
