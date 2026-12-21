import {createDefensiveProfile} from './defensive-profile.mjs';

const REFERENCE = '1899585';
const GROUPS = ['Forwards', 'Midfielders', 'Full-backs / Wing-backs', 'Centre-backs', 'Goalkeepers'];
const COLORS = ['#8bd8b5', '#8eb8e2', '#ffdb78', '#c5a7f3', '#ef9fa7', '#75ccca',
  '#b6d28d', '#d9b699', '#97b5f0', '#e5a8d1', '#d5d4a3', '#9ca6d3'];

function viewRoute(match, options = {}, shared = false) {
  const query = new URLSearchParams();
  const legacy = match === REFERENCE && !shared;
  const path = legacy ? 'viewer/PressLens_R21B_Viewer.html' : 'viewer/match.html';
  if (!legacy) query.set('match', match);
  for (const [key, value] of Object.entries(options)) {
    if (value != null && value !== '') query.set(key, value);
  }
  return path + (query.size ? '?' + query : '');
}

function add(parent, tag, content, attrs = {}) {
  const node = document.createElement(tag);
  if (content != null) node.textContent = content;
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  parent.append(node);
  return node;
}

function tableIndex(rows, matches) {
  const index = new Map();
  for (const row of rows) {
    for (const match of [matches[row.match].population ?? 'all', row.match]) {
      const key = [match, row.framework, row.phase].join('|');
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(row);
    }
  }
  return index;
}

function pool(appearances) {
  const players = new Map();
  for (const row of appearances) {
    const value = players.get(row.player_id) ?? {
      player_id: row.player_id, player: row.player, app: 0, epp: 0, ticks: 0,
      teams: new Map(), positions: new Set(), groups: new Set(), appearances: [], complete: true,
    };
    value.app += row.app;
    value.epp += row.epp;
    value.ticks += Math.round(row.exposure * 10);
    value.teams.set(row.team_id, row.team);
    value.positions.add(row.role);
    value.groups.add(row.group);
    value.appearances.push(row);
    value.complete &&= row.complete;
    players.set(row.player_id, value);
  }
  return [...players.values()].map(value => {
    const exposure_seconds = value.ticks / 10;
    const sae_pp_seconds = value.app - value.epp;
    return {...value, exposure_seconds, sae_pp_seconds, avg_app: value.app / exposure_seconds,
      avg_epp: value.epp / exposure_seconds, avg_sae: sae_pp_seconds / exposure_seconds,
      teamId: value.teams.size === 1 ? value.teams.keys().next().value : null,
      team: [...value.teams.values()].join(' / '),
      group: value.groups.size === 1 ? value.groups.values().next().value : 'Multiple position groups',
      position: value.positions.size === 1 ? value.positions.values().next().value : 'Multiple positions'};
  });
}

export async function createDashboard($) {
  const result = await fetch(new URL('data/dashboard_r21b.json.gz', location.href));
  if (!result.ok) throw new Error('Qualified player analytics could not be loaded');
  const data = await new Response(result.body.pipeThrough(new DecompressionStream('gzip'))).json();
  const matchRoute = (match, options) => viewRoute(match, options, data.sharedViewer === true);
  const params = new URLSearchParams(location.search);
  const legacy = new URLSearchParams(location.hash.slice(1));
  const originMatch = data.matches[params.get('match')] ? params.get('match') : legacy.size ? REFERENCE : null;
  const origin = {
    match: originMatch,
    players: (params.get('players') || params.get('player') || legacy.get('players') || '')
      .split(',').filter(id => /^\d+$/.test(id)),
    period: params.get('period'), frame: params.get('frame'), row: legacy.get('frame'),
    context: params.get('context'),
    framework: ['mechanical', 'danger'].includes(params.get('framework')) ? params.get('framework') : null,
  };
  const incoming = origin.players[0] ?? null;
  const population = {native: tableIndex(data.native, data.matches), matched: tableIndex(data.matched, data.matches)};
  const populations = data.populations ?? {all: {label: 'All development matches'}};
  const matchControl = $('dashboard-match'), supportControl = $('dashboard-support');
  const qualified = new Map(), seqById = new Map(), explanationById = new Map(), teams = new Map();
  const unqualified = new Map();
  for (const [id, m] of Object.entries(data.matches)) {
    for (const [team, name] of [[m.home_id, m.home], [m.away_id, m.away]]) teams.set(team, name);
    for (const pid of m.ids) {
      const player = m.players[pid];
      if (player) unqualified.set(id + '|' + pid, player);
    }
  }
  for (const row of data.native) {
    if (row.phase === 'All phases') qualified.set(row.match + '|' + row.player_id, row);
  }
  for (const row of data.sequences) {
    if (!seqById.has(row.player_id)) seqById.set(row.player_id, []);
    seqById.get(row.player_id).push(row);
  }
  for (const [match, samples] of Object.entries(data.explanations)) {
    for (const sample of samples) {
      for (const id of sample.players.map(String)) {
        if (!explanationById.has(id)) explanationById.set(id, []);
        explanationById.get(id).push({...sample, match});
      }
    }
  }
  const matchLabel = match => {
    const m = data.matches[match];
    return m.home + ' vs ' + m.away;
  };
  matchControl.replaceChildren();
  for (const [id, cohort] of Object.entries(populations)) {
    if (cohort.pooled !== false) matchControl.add(new Option(cohort.label, id));
  }
  for (const [id, cohort] of Object.entries(populations)) {
    const group = add(matchControl, 'optgroup', null, {label: cohort.group ?? cohort.label});
    for (const match of Object.keys(data.matches).filter(m => (data.matches[m].population ?? 'all') === id)) {
      group.append(new Option(matchLabel(match), match));
    }
  }
  const requestedPopulation = params.get('population');
  if (origin.match) matchControl.value = origin.match;
  else if (Object.hasOwn(populations, requestedPopulation) && populations[requestedPopulation].pooled !== false) {
    matchControl.value = requestedPopulation;
  }
  if (origin.framework) $('basis').value = origin.framework;
  let retainIncoming = incoming !== null;
  let activeMatch;
  const isSingle = () => Object.hasOwn(data.matches, matchControl.value);
  const currentMatch = () => data.matches[matchControl.value];
  const currentPopulation = () => populations[currentMatch()?.population ?? (isSingle() ? 'all' : matchControl.value)];
  const scopedMatches = () => isSingle() ? [currentMatch()] :
    Object.values(data.matches).filter(m => (m.population ?? 'all') === matchControl.value);
  const profileScope = () => isSingle() ? (currentMatch().measurementScope ?? 'full loaded match') :
    currentPopulation().label + ' · pooled player identity';
  const visibleTeams = () => {
    if (isSingle()) {
      const m = data.matches[matchControl.value];
      return [[m.home_id, m.home], [m.away_id, m.away]];
    }
    const scoped = new Map();
    for (const match of scopedMatches()) {
      scoped.set(match.home_id, match.home);
      scoped.set(match.away_id, match.away);
    }
    return [...scoped].sort((a, b) => a[1].localeCompare(b[1]));
  };
  const colorIndex = () => new Map(visibleTeams().map(([team], i) => [team, COLORS[i % COLORS.length]]));
  let colors = colorIndex();
  const teamLabel = () => $('team').value === 'all' ? (isSingle() ? 'Both teams' : 'All teams') : teams.get(Number($('team').value));
  const minimum = () => Math.max(0, Number($('min').value) || 0);
  const sourceRows = (basis, phase) => population[supportControl.value]
    .get([matchControl.value, basis, phase].join('|')) ?? [];
  const unmeasured = () => currentMatch()?.measurements === 'unavailable';
  const visibleRoles = () => [...new Set((unmeasured() ? Object.values(currentMatch().players) :
    data.native.filter(r => isSingle() ? r.match === matchControl.value :
      (data.matches[r.match].population ?? 'all') === matchControl.value))
    .filter(r => $('group').value === 'all' || r.group === $('group').value).map(r => r.role))].sort();
  const teamFilter = row => $('team').value === 'all' || String(row.team_id) === $('team').value;
  let cached = {key: '', values: new Map()};
  function pooled(basis, phase, group, role) {
    const filterKey = [matchControl.value, supportControl.value, $('team').value, $('group').value,
      $('position').value, minimum()].join('|');
    if (filterKey !== cached.key) cached = {key: filterKey, values: new Map()};
    const key = [basis, phase, group, role].join('|');
    if (cached.values.has(key)) return cached.values.get(key);
    const rows = pool(sourceRows(basis, phase).filter(r => teamFilter(r) &&
      (group == null || group === 'all' || r.group === group) &&
      (role == null || role === 'all' || r.role === role)));
    const result = {rows, byId: new Map(rows.map(r => [r.player_id, r]))};
    cached.values.set(key, result);
    return result;
  }
  const activePool = (basis, phase) => pooled(basis, phase, $('group').value, $('position').value);
  function positionOptions() {
    const old = $('position').value;
    const choices = visibleRoles();
    $('position').replaceChildren(new Option('All positions','all'), ...choices.map(role => new Option(role, role)));
    if (choices.includes(old)) $('position').value = old;
  }
  function originLink(ids = origin.players, match = origin.match) {
    const destination = match || (isSingle() ? matchControl.value :
      Object.keys(data.matches).find(id => (data.matches[id].population ?? 'all') === matchControl.value) || REFERENCE);
    return matchRoute(destination, match && match === origin.match ? {
      period: origin.period, frame: origin.frame, row: origin.row, players: ids.join(','),
      context: ids.join(',') === origin.players.join(',') ? origin.context : null, framework: origin.framework,
    } : {players: ids.join(',')});
  }
  function changeScope(initial = false) {
    if (!initial) retainIncoming = false;
    if (matchControl.value !== activeMatch) {
      $('sort').value = 'avg_sae';
      activeMatch = matchControl.value;
    }
    const requiresMatched = !isSingle() && Boolean(currentPopulation().requiresMatched);
    supportControl.options[0].disabled = requiresMatched;
    if (requiresMatched) supportControl.value = 'matched';
    const teamsToShow = visibleTeams(), old = $('team').value;
    $('team').replaceChildren(new Option(isSingle() ? 'Both teams' : 'All teams', 'all'),
      ...teamsToShow.map(([team, name]) => new Option(name, team)));
    if ([...$('team').options].some(option => option.value === old)) $('team').value = old;
    const previous = $('group').value;
    const groups = [...GROUPS, ...new Set(data.native.map(r => r.group).filter(g => !GROUPS.includes(g)))];
    $('group').replaceChildren(new Option('All groups','all'), ...groups.map(group => new Option(group, group)));
    if (groups.includes(previous)) $('group').value = previous;
    positionOptions();
    colors = colorIndex();
    const provenance = currentMatch()?.provenance ?? currentPopulation().provenance;
    $('dashboard-context').textContent = isSingle()
      ? matchLabel(matchControl.value) + ' · SkillCorner match ' + matchControl.value + ' · ' +
        (provenance ?? 'retrospective development prototype')
      : (currentPopulation().description ?? '13 SkillCorner development matches · retrospective development prototype');
    const legend = $('dashboard-legend');
    legend.replaceChildren();
    if (isSingle()) {
      for (const [team, name] of teamsToShow) {
        const span = add(legend, 'span');
        add(span, 'i', null, {class: 'dot', style: 'background:' + colors.get(team)});
        span.append(name);
      }
    } else {
      add(legend, 'span', 'Colour indicates team. Players with multiple teams use a neutral colour.');
    }
    add(legend, 'span', 'Bubble area ≈ certified exposure');
    $('dashboard-footer').textContent = isSingle() && matchControl.value === REFERENCE
      ? 'Research prototype · frozen valuations unchanged · one development match · no league-wide percentiles or independent validation claims. Tactical replay uses the qualified archive.'
      : 'Research prototype · frozen valuations unchanged · measurements reflect certified defensive exposure in the development population.';
    $('dashboard-dual-note').textContent = supportControl.value === 'native'
      ? 'Only players with positive certified exposure in both frameworks are plotted. Framework supports may differ; this is not a paired-edge causal comparison.'
      : 'Both frameworks use the same archived certified intervals, channels, defending teams and rosters.';
    if (provenance) $('dashboard-footer').textContent = provenance;
    $('back-viewer').href = originLink();
    $('return-context').textContent = origin.frame !== null || origin.row !== null
      ? 'Return to original match frame and selection' : 'Open match viewer';
  }
  changeScope(true);
  $('back-viewer').addEventListener('click', event => {
    if (!origin.context || !document.referrer || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const previous = new URL(document.referrer);
    if (previous.origin === location.origin && /\/viewer\/(match|PressLens_R21B_Viewer)\.html$/.test(previous.pathname) &&
        (previous.searchParams.get('match') ?? REFERENCE) === origin.match && history.length > 1) {
      event.preventDefault();
      history.back();
    }
  });
  function viewerLink(row) {
    const match = isSingle() ? matchControl.value : row.appearances.some(a => a.match === origin.match) ? origin.match : row.appearances[0]?.match;
    return originLink([row.player_id], match);
  }
  function benchmark(d, key, basis = $('basis').value) {
    const label = d[key];
    if (label.startsWith('Multiple ')) return null;
    const {rows, byId} = pooled(basis, $('phase').value, key === 'group' ? label : null, key === 'position' ? label : null);
    const selected = byId.get(d.player_id);
    if (!selected || selected.exposure_seconds < minimum()) return null;
    const eligible = rows.filter(r => r.exposure_seconds >= minimum());
    const above = eligible.filter(r => r.avg_sae > selected.avg_sae).length;
    const tied = eligible.filter(r => r.avg_sae === selected.avg_sae).length;
    const count = eligible.length;
    return {rank: above + 1, count, percentile: count > 1 ? 100 * (count - above - tied + (tied - 1) / 2) / (count - 1) : null};
  }
  function incomingProfile(id) {
    if (id === null || !retainIncoming || !origin.match) return null;
    const archive = qualified.get(origin.match + '|' + id);
    const meta = unqualified.get(origin.match + '|' + id);
    if (!archive && !meta) return null;
    return archive ? {player: archive.player, team: archive.team, player_id: id}
      : {player: meta.name, team: teams.get(meta.team) || 'Archived team unavailable', player_id: id};
  }
  function contextual(active, selected, basis = $('basis').value) {
    const details = $('dashboard-contextual'), root = $('dashboard-evidence');
    details.hidden = !active;
    root.replaceChildren();
    if (!active) return;
    const phase = $('phase').value, scope = matchControl.value;
    const appearances = active.appearances ?? [];
    const ids = new Set(appearances.map(r => r.match));
    if (isSingle()) ids.add(scope);
    if (!appearances.length && !isSingle() && origin.match) ids.add(origin.match);
    add(root, 'p', 'Match appearances');
    const links = add(root, 'ul');
    for (const mid of [...ids].sort()) {
      const item = add(links, 'li');
      const measured = appearances.find(r => r.match === mid);
      add(item, 'a', matchLabel(mid), {href: originLink([selected], mid)});
      item.append(measured ? ' · ' + measured.exposure.toFixed(1) + ' certified s' : ' · Qualified exposure unavailable in this view');
    }
    add(root, 'p', 'Tactical examples');
    const tactical = (seqById.get(selected) ?? []).filter(s => ids.has(s.match) && (basis === 'both' || s.framework === basis) &&
      (phase === 'All phases' || phase === s.phase) && (supportControl.value === 'native' || s.matched === true));
    for (const direction of [1, -1]) {
      const examples = tactical.filter(s => direction * s.sae > 0).sort((a, b) => direction * (b.sae - a.sae)).slice(0, 3);
      if (!examples.length) continue;
      const list = add(root, 'ul');
      for (const s of examples) {
        const item = add(list, 'li');
        add(item, 'a', `${s.framework === 'danger' ? 'Danger-weighted' : 'Mechanical'} · ${s.phase} · P${s.period} · ${s.start}–${s.end} · ${s.sae > 0 ? '+' : ''}${s.sae.toFixed(2)} PP·s`,
          {href: matchRoute(s.match, {players: selected, period: s.period, frame: s.start, end: s.end, framework: s.framework}),
            'data-replay': s.match});
        item.append(' · ' + matchLabel(s.match));
      }
    }
    if (!tactical.length) add(root, 'p', 'Qualified tactical replays are unavailable for this selection.');
    add(root, 'p', 'Computational explanations');
    const samples = (explanationById.get(selected) ?? []).filter(s => ids.has(s.match));
    if (!samples.length) add(root, 'p', 'Match-specific computational evidence is unavailable for this selection.');
    else {
      const list = add(root, 'ul');
      for (const s of samples) add(add(list, 'li'), 'a', `${matchLabel(s.match)} · P${s.period} · frame ${s.frame}`,
        {href: matchRoute(s.match, {players: selected, period: s.period, frame: s.frame, framework: basis === 'both' ? undefined : basis, evidence: 'actual'}),
          'data-explanation': s.match});
    }
  }
  const resolveDefensive = (id, basis, cohort) => {
    const phase = $('phase').value;
    const player = activePool(basis, phase).byId.get(id);
    const scope = [isSingle() ? matchLabel(matchControl.value) : currentPopulation().label, phase,
      supportControl.value === 'matched' ? 'Matched support' : 'Native support'].join(' · ');
    if (!player || player.exposure_seconds < minimum()) return {scope, player: null, peers: []};

    const group = cohort === 'group' && player.groups.size === 1 ? player.group : null;
    const position = cohort === 'position' && player.positions.size === 1 ? player.position : null;
    if ((cohort === 'group' && !group) || (cohort === 'position' && !position)) {
      return {scope, player, peers: [], cohortNote: 'This player has multiple roles in the selected scope.'};
    }
    const teamAppearances = new Set(player.appearances.map(row => row.match + '|' + row.team_id));
    const peers = pooled(basis, phase, group, position).rows.flatMap(peer => {
      if (peer.player_id === id) return [];
      const appearances = cohort === 'team'
        ? peer.appearances.filter(row => teamAppearances.has(row.match + '|' + row.team_id))
        : peer.appearances;
      return appearances.length && appearances.reduce((sum, row) => sum + Math.round(row.exposure * 10), 0) >= minimum() * 10
        ? [appearances] : [];
    });
    return {scope, player, peers};
  };
  const defensive = createDefensiveProfile($, resolveDefensive);
  const dangerDefensive = createDefensiveProfile(id => $(id + '-dw'), resolveDefensive);
  for (const suffix of ['', '-dw']) {
    const other = suffix ? '' : '-dw';
    $('defensive-cohort'+suffix).addEventListener('change', e => {
      const peer = $('defensive-cohort'+other);
      if(peer.value !== e.target.value){peer.value=e.target.value;peer.dispatchEvent(new Event('change'));}
    });
    for(const button of $('defensive-view'+suffix).querySelectorAll('button'))button.addEventListener('click',()=>{const peer=[...$('defensive-view'+other).querySelectorAll('button')].find(b=>b.value===button.value);if(peer&&peer.getAttribute('aria-pressed')!=='true')peer.click();});
  }

  return {
    selected: incoming, isSingle, profileScope, positionOptions, changeScope, teamLabel, viewerLink,
    benchmark, contextual, incomingProfile,
    defensiveProfile: active => {defensive(active, 'mechanical', supportControl.value);dangerDefensive(active, 'danger', supportControl.value);},
    keepIncoming: id => retainIncoming && id === incoming && incoming !== null,
    releaseIncoming: () => {retainIncoming = false;},
    teamColor: id => colors.get(id) ?? '#a9b9be',
    rosterRows: () => {
      if (!unmeasured() || minimum() > 0) return [];
      const match = currentMatch();
      return Object.entries(match.players)
        .filter(([, p]) => ($('team').value === 'all' || $('team').value === String(p.team)) &&
          ($('group').value === 'all' || $('group').value === p.group) &&
          ($('position').value === 'all' || $('position').value === p.role))
        .map(([player_id, p]) => ({player_id, player: p.name, team: teams.get(p.team),
          group: p.group, position: p.role, appearances: []}))
        .sort((a,b) => a.player.localeCompare(b.player));
    },
    lookup: (id, basis, phase) => activePool(basis, phase).byId.get(id),
    selectedRows: (basis = $('basis').value) => activePool(basis, $('phase').value).rows.filter(row =>
      row.exposure_seconds >= minimum()).sort((a,b) => b[$('sort').value] - a[$('sort').value] || a.player.localeCompare(b.player)),
  };
}
