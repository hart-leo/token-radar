const R = window.RADAR, rows = R.rows, $ = (id) => document.getElementById(id);
const money = (v) => v >= 1e9 ? '$' + (v / 1e9).toFixed(2) + 'B'
  : v >= 1e6 ? '$' + (v / 1e6).toFixed(1) + 'M' : '$' + Math.round(v / 1e3) + 'K';
$('stats').innerHTML = [
  [R.stats.rows, 'protocols ranked'], [R.stats.watchlist + '/' + R.stats.watchlist, 'watchlist covered'],
  [R.stats.live_comparables, 'live comparables pricing the board'],
  [R.stats.global_multiple + 'x', 'global median mcap/TVL'], [R.stats.as_of, 'snapshot date'],
].map(([v, l]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`).join('');
$('top3').innerHTML = rows.slice(0, 3).map((r) =>
  `<button class="podium" data-slug="${r.slug}"><span>#${r.rank} ${r.category}</span>
   <b>${r.name}</b><strong>${money(r.implied_value_usd)}</strong>
   <small>range ${money(r.value_low_usd)}–${money(r.value_high_usd)} · TVL ${money(r.tvl_usd)}</small></button>`).join('');
$('method').textContent = R.stats.method;
if (R.stats.backtest_tested) $('stats').innerHTML +=
  `<div class="stat"><b>${R.stats.backtest_hit}/${R.stats.backtest_tested}</b><span>live protocols inside their IQR range (backtest)</span></div>`;
// Interval strip: top 10 ranges on a log scale.
(() => { const top = rows.slice(0, 10);
  const lo = Math.log10(Math.min(...top.map((r) => r.value_low_usd)));
  const hi = Math.log10(Math.max(...top.map((r) => r.value_high_usd)));
  const x = (v) => ((Math.log10(v) - lo) / (hi - lo) * 100).toFixed(1) + '%';
  $('strip').innerHTML = top.map((r) => `<div class="srow" data-slug="${r.slug}">
    <span class="sname">#${r.rank} ${r.name}</span><span class="strack">
    <i class="sbar ${r.quality_adj < 1 ? 'disc' : ''}" style="left:${x(r.value_low_usd)};width:calc(${x(r.value_high_usd)} - ${x(r.value_low_usd)})"></i>
    <i class="sdot" style="left:${x(r.implied_value_usd)}"></i></span>
    <span class="sval">${money(r.value_low_usd)}–${money(r.value_high_usd)}</span></div>`).join('');
  document.querySelectorAll('.srow').forEach((el) => el.onclick =
    () => detail(rows.find((r) => r.slug === el.dataset.slug)));
})();
const fill = (id, vals) => { $(id).innerHTML += vals.map((c) => `<option>${c}</option>`).join(''); };
fill('cat', [...new Set(rows.map((r) => r.category))].sort());
fill('chain', [...new Set(rows.flatMap((r) => r.chains))].sort());
let selected = null, sortK = 'rank', sortDir = 1;
function detail(r) {
  selected = r.slug;
  $('detail').innerHTML = `<h2>${r.name}</h2><div class="cat">${r.category} · rank #${r.rank} · ${r.confidence}</div>
  <p>${r.thesis}</p>
  <div class="kv"><span>Implied value</span><b>${money(r.implied_value_usd)}</b></div>
  <div class="kv"><span>Range (IQR multiples)</span><b>${money(r.value_low_usd)}–${money(r.value_high_usd)}</b></div>
  <div class="kv"><span>TVL</span><b>${money(r.tvl_usd)}</b></div>
  <div class="kv"><span>Base multiple</span><b>${r.base_multiple}x from ${r.comparables} comparables</b></div>
  <div class="kv"><span>Adjustments</span><b>momentum ${r.momentum_adj} · age ${r.age_adj} · breadth ${r.breadth_adj} · TVL quality ${r.quality_adj}</b></div>
  <div class="kv"><span>Size-bucket multiple</span><b>${r.size_multiple}x</b></div>
  <h3>How the number is built</h3><div class="water">
  ${[['TVL', money(r.tvl_usd)], ['x blended multiple', r.base_multiple + 'x'],
     ['x momentum (half)', r.momentum_adj], ['x age', r.age_adj],
     ['x breadth', r.breadth_adj], ['x TVL quality', r.quality_adj],
     ['= implied value', money(r.implied_value_usd)]]
    .map(([k, v]) => `<div class="kv"><span>${k}</span><b>${v}</b></div>`).join('')}</div>
  <div class="kv"><span>7d TVL change</span><b>${r.change_7d ?? '—'}%</b></div>
  <div class="kv"><span>Age, no token</span><b>${r.age_days ?? '—'} days</b></div>
  <div class="kv"><span>Chains</span><b>${r.chains.join(', ')}</b></div>
  <h3>Farm plan — cost and time included</h3>
  <ol>${r.farm_steps.map((s) => `<li>${s}</li>`).join('')}</ol>`;
  render();
}
function render() {
  const q = $('q').value.toLowerCase(), cat = $('cat').value, chain = $('chain').value,
    conf = $('conf').value, gain = $('gainers').checked;
  const list = rows.filter((r) =>
    (!q || (r.name + r.category + r.chains.join(' ')).toLowerCase().includes(q)) &&
    (!cat || r.category === cat) && (!chain || r.chains.includes(chain)) &&
    (!conf || r.confidence === conf) && (!gain || (r.change_7d ?? -1) > 0));
  const val = (r) => sortK === 'chains' ? r.chains.length : r[sortK];
  list.sort((a, b) => {
    const x = val(a), y = val(b);
    return (typeof x === 'string' ? x.localeCompare(y) : (x ?? -1e18) - (y ?? -1e18)) * sortDir;
  });
  $('count').textContent = list.length + ' shown';
  $('rows').innerHTML = list.map((r) => `<tr data-slug="${r.slug}" class="${r.slug === selected ? 'sel' : ''}">
    <td>${r.rank}</td><td><span class="name">${r.name}</span><br><span class="cat">${r.category}</span></td>
    <td><b>${money(r.implied_value_usd)}</b><br><span class="cat">${money(r.value_low_usd)}–${money(r.value_high_usd)}</span></td>
    <td>${money(r.tvl_usd)}</td>
    <td class="${(r.change_7d ?? 0) >= 0 ? 'pos' : 'neg'}">${r.change_7d ?? '—'}%</td>
    <td>${r.multiple}x</td><td>${r.chains.length}</td>
    <td><span class="tier ${r.confidence}">${r.confidence}</span></td></tr>`).join('')
    || '<tr><td colspan="8">No protocols match this filter.</td></tr>';
  document.querySelectorAll('#rows tr[data-slug]').forEach((tr) =>
    tr.onclick = () => detail(rows.find((r) => r.slug === tr.dataset.slug)));
}
document.querySelectorAll('th[data-k]').forEach((th) => th.onclick = () => {
  if (sortK === th.dataset.k) sortDir *= -1; else { sortK = th.dataset.k; sortDir = 1; }
  render();
});
document.querySelectorAll('.podium').forEach((b) =>
  b.onclick = () => detail(rows.find((r) => r.slug === b.dataset.slug)));
['q', 'cat', 'chain', 'conf', 'gainers'].forEach((id) => $(id).addEventListener('input', render));
render();
if (rows[0]) detail(rows[0]);
