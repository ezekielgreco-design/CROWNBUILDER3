from pathlib import Path

def patch_file(filename, patches):
    path = Path(filename)
    raw = path.read_bytes()
    nl = "\r\n" if b"\r\n" in raw else "\n"
    text = raw.decode("utf-8").replace("\r\n", "\n")

    changed = False
    for idx, (old, new) in enumerate(patches, 1):
        if new in text:
            continue
        if old not in text:
            raise SystemExit(f"Could not find target block #{idx} in {filename}.")
        text = text.replace(old, new, 1)
        changed = True

    if changed:
        path.write_bytes(text.replace("\n", nl).encode("utf-8"))
        print(f"Patched {filename}.")
    else:
        print(f"{filename} is already patched.")

patch_file("modsbuilder.html", [
    (
        r"""<label for="f-evolves">Evolves from (two IDs joined by +)</label><input id="f-evolves"><label>In-game preview</label><div id="preview"></div></div>""",
        r"""<label for="evo-pick">Evolves from (pick fusion components)</label><div class="row"><select id="evo-pick" class="grow" aria-label="Add fusion component"></select><button type="button" class="btn" id="btn-evo-clear">Clear</button></div><div id="evo-pills"></div><input id="f-evolves" type="hidden"><label>In-game preview</label><div id="preview"></div></div>""",
    ),
    (
        r"""function fill(r = {}) {
  for (const k of FIELDS) $('f-' + k).value = r[k] ?? '';
  $('f-rarity').value = (r.rarity || 'common').toLowerCase(); $('f-weight').value = r.weight ?? 5;
  loadMods(r.mods || '');
}
function listRows() {
  $('up-pick').innerHTML = `<option value="-1">${rows.length ? 'New upgrade' : 'No CSV opened'}</option>` + rows.map((r, i) => `<option value="${i}">${esc(r.name || r.id)}</option>`).join('');
  $('up-pick').value = cur;
}""",
        r"""const evoList = () => $('f-evolves').value.split('+').map(s => s.trim()).filter(Boolean);
function setEvoList(list) {
  $('f-evolves').value = list.join('+');
  renderEvo();
  window.afterOutput?.();
}
function renderEvo() {
  const list = evoList(), selfId = $('f-id').value.trim() || rows[cur]?.id || '';
  const pills = $('evo-pills'); pills.innerHTML = '';
  list.forEach((id, idx) => {
    const match = rows.find(r => r.id === id);
    const pill = document.createElement('span'); pill.className = 'res-pill';
    pill.innerHTML = `<span>${esc(match ? `${match.name || id} (${id})` : id)}</span>`;
    const del = document.createElement('button'); del.type = 'button'; del.textContent = '×';
    del.onclick = () => { const next = [...list]; next.splice(idx, 1); setEvoList(next); };
    pill.appendChild(del); pills.appendChild(pill);
  });
  const avail = rows.filter(r => r.id && r.id !== selfId && !list.includes(r.id));
  const base = avail.filter(r => !r.evolves), evos = avail.filter(r => r.evolves);
  const opt = r => `<option value="${esc(r.id)}">${esc(r.name || r.id)} (${esc(r.id)})</option>`;
  let html = `<option value="">${rows.length ? 'Add fusion component...' : 'Open upgrades.csv first...'}</option>`;
  if (base.length) html += `<optgroup label="Base upgrades">${base.map(opt).join('')}</optgroup>`;
  if (evos.length) html += `<optgroup label="Evolved upgrades">${evos.map(opt).join('')}</optgroup>`;
  const sel = $('evo-pick'); sel.innerHTML = html; sel.value = '';
}
$('evo-pick').onchange = e => {
  const id = e.target.value; if (!id) return;
  const list = evoList(); if (!list.includes(id)) list.push(id);
  setEvoList(list);
};
$('btn-evo-clear').onclick = () => setEvoList([]);
$('f-id').addEventListener('input', renderEvo);
function fill(r = {}) {
  for (const k of FIELDS) $('f-' + k).value = r[k] ?? '';
  $('f-rarity').value = (r.rarity || 'common').toLowerCase(); $('f-weight').value = r.weight ?? 5;
  renderEvo();
  loadMods(r.mods || '');
}
function listRows() {
  $('up-pick').innerHTML = `<option value="-1">${rows.length ? 'New upgrade' : 'No CSV opened'}</option>` + rows.map((r, i) => `<option value="${i}">${esc(r.name || r.id)}</option>`).join('');
  $('up-pick').value = cur;
  renderEvo();
}""",
    ),
])

patch_file("upgrades.js", [
    (
        r"""const evolutionFor = (data, have) => Object.values(data.UPGRADES).find(g =>
  g.evolves && !have.includes(g.id) && g.evolves.split('+').every(x => have.includes(x)));
// ingredients that have merged into an evolution are hidden from tooltips
const shownUps = (data, ids) => {
  const used = ids.flatMap(id => data.UPGRADES[id]?.evolves?.split('+') || []);
  return ids.filter(id => !used.includes(id)).map(id => data.UPGRADES[id]).filter(Boolean);
};

// the oldest pick's options are rolled only when it reaches the front, then locked
export function frontPick(data, state, owner) {
  const q = state.picks?.[owner];
  while (q?.length) {
    const p = q[0];
    if (p.opts) return p;
    const d = data.UNITS[data.CARDS[p.uid]?.unit], have = state.ups?.[p.uid] || [];
    const pool = d ? Object.values(data.UPGRADES).filter(g => !g.evolves &&
      (!g.requires || g.requires === (g.requires === 'ranged' || g.requires === 'melee' ? (d.range > 40 ? 'ranged' : 'melee') : (d.flying ? 'flying' : 'ground'))) &&
      !have.some(h => g.excludes.includes(h) || data.UPGRADES[h]?.excludes.includes(g.id))) : [];
    const evo = d && evolutionFor(data, have);
    p.opts = evo ? [evo.id] : [];""",
        r"""// ingredients that have merged into an evolution are hidden from tooltips
const shownUps = (data, ids) => {
  const used = ids.flatMap(id => data.UPGRADES[id]?.evolves?.split('+') || []);
  return ids.filter(id => !used.includes(id)).map(id => data.UPGRADES[id]).filter(Boolean);
};

// the oldest pick's options are rolled only when it reaches the front, then locked
export function frontPick(data, state, owner) {
  const q = state.picks?.[owner];
  while (q?.length) {
    const p = q[0];
    if (p.opts) return p;
    const d = data.UNITS[data.CARDS[p.uid]?.unit], have = state.ups?.[p.uid] || [];
    const pool = d ? Object.values(data.UPGRADES).filter(g =>
      (!g.evolves || (!have.includes(g.id) && g.evolves.split('+').every(x => have.includes(x)))) &&
      (!g.requires || g.requires === (g.requires === 'ranged' || g.requires === 'melee' ? (d.range > 40 ? 'ranged' : 'melee') : (d.flying ? 'flying' : 'ground'))) &&
      !have.some(h => g.excludes.includes(h) || data.UPGRADES[h]?.excludes.includes(g.id))) : [];
    p.opts = [];""",
    ),
])