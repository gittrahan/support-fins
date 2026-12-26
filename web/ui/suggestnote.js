/**
 * What Suggest says about a pose that needs no support, or whose bores need none
 * (ui/suggest.js). Pure: a pose, its measured figure, and what the page knows.
 */
import { t } from './i18n.js';
import { layerVerdict } from '../orient.js';

/**
 * The "best support is no support" verdict for a suggested pose — the product's
 * whole thesis made a first-class outcome instead of a gray "0 fins". Two tiers:
 *   free      — the pose needs NO support fins at all (regions === 0): 0 g added.
 *               A leftover rough sliver (c.holes) is a cosmetic caveat, not a
 *               support cost, so it's mentioned but doesn't disqualify the win.
 *   holeclean — it still needs external fins, but every bore prints support-free,
 *               so there is nothing to pull out of a hole afterwards. This is the
 *               "point the bore up" win. `curBore`: walls the pose it was ranked
 *               from stands inside a bore; with none, there is nothing to win.
 * Null for an ordinary supported pose.
 */
export function supportTier(c, fig, curBore) {
  if (c.seating === 'point') return null;
  // no overhang can still mean a bed pad, or walls under island starts: then it's not free
  if (c.regions === 0 && !(fig && (fig.walls > 0 || fig.volume > 0))) return 'free';
  // bore is null when Suggest ranked without fin builds (a huge part): unknown, no claim
  if (c.regions > 0 && c.bore === 0 && curBore > 0) return 'holeclean';
  return null;
}

/**
 * The line above the rows. It speaks for the row picked; with none picked, for the best
 * pose, by name: the part isn't that way up yet. A pose with no verdict, or whose grams
 * aren't known (`fig` null), gets the plain instruction.
 * `gramsOf(mm3)` is the page's own wording of a weight. { text, good }.
 */
export function suggestNote(poses, picked, { figureOf, curBore, gramsOf }) {
  const turned = picked >= 0, c = poses[turned ? picked : 0];
  const fig = figureOf(c), click = t('Click a pose to turn the part.');
  const tier = fig ? supportTier(c, fig, curBore) : null;
  const lines = [];
  if (tier === 'free') {
    lines.push(turned ? t('This way up it needs no fins, 0 g.') : t('The best pose needs no fins, 0 g.'));
    if (c.holes) lines.push(t('One small spot may print a bit rough.'));
    // The suggester ranks for printability, not strength (it can't know the load).
    // If this pose also stands the part's long axis up the layers, that's the weak
    // print direction, so add a heads-up and point at the Strength arrow.
    if (c.size && layerVerdict(c.size).posture === 'weak') {
      lines.push(t('It prints tall, though, the weaker direction, so check the Strength arrow if it bears a load.'));
    }
  } else if (tier === 'holeclean' && fig.walls > 0) {     // no fins counted: the grams are the pad's, or Draw's unknown walls
    const grams = gramsOf(fig.volume);
    lines.push(turned
      ? t("This way up the bores point up, so there's no support to pull out of a hole ({grams} g of fins, all on the outside).", { grams })
      : t("In the best pose the bores point up, so there's no support to pull out of a hole ({grams} g of fins, all on the outside).", { grams }));
  }
  if (!lines.length) return { text: click, good: false };
  if (!turned) lines.push(click);
  return { text: lines.join(' '), good: true };
}
