/**
 * The banner for what didn't load: files that couldn't be read (ui/io.js) and a
 * translation that didn't arrive (ui/i18n.js). Lines add up -- in an import of
 * several files the next one must not wipe the last one's error -- until the user
 * clicks it away or starts another import.
 */
export function importBanner(node) {
  const clear = () => {
    if (!node) return;
    node.textContent = '';
    node.hidden = true;
  };
  const show = (msg) => {
    if (!node) { console.error(msg); return; }
    node.textContent = node.hidden || !node.textContent ? msg : `${node.textContent}\n${msg}`;
    node.hidden = false;
  };
  node?.addEventListener('click', clear);
  return { show, clear };
}
