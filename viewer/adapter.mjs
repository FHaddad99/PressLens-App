import {createReachability, RIR_LABEL, RIR_DEFINITION, RIR_ORIGINS} from '../rir-viewer.mjs';
import {createGoalTimelines} from './goal-timeline.mjs';
import {loadPrimary} from '../registry.mjs';

const $ = id => document.getElementById(id);
const base = new URL('../data/', location.href);
const match = new URLSearchParams(location.search).get('match');
const channels = ['historical', 'anticipatory', 'spatial', 'moving_ball'];

async function get(name) {
  const response = await fetch(new URL(name, base));
  if (!response.ok) throw new Error('Unable to load ' + name);
  return response;
}

async function compressed(name, expected) {
  const bytes = await (await get(name)).arrayBuffer();
  if (expected) {
    const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
      .map(b => b.toString(16).padStart(2, '0')).join('');
    if (sha !== expected) throw new Error('Digest mismatch: ' + name);
  }
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')));
}

async function unpackProfile(spec) {
  const buffer = await compressed(spec.file, spec.sha256).then(r => r.arrayBuffer());
  const types = {'<i4': Int32Array, '<i2': Int16Array, '|u1': Uint8Array, '|i1': Int8Array, '<f8': Float64Array};
  return Object.fromEntries(Object.entries(spec.desc).map(([key, [offset, count, type]]) =>
    [key, new types[type](buffer, offset, count)]));
}

async function profileData(spec, track, ids, roles) {
  if (!spec) return {diagnostics: new Uint8Array(0), diagnosticMeta: {des: {}, n: 0, roles: {}}, lanes: {}};
  if (spec.descriptor) {
    const bytes = new Uint8Array(await compressed(spec.file, spec.sha256).then(r => r.arrayBuffer()));
    return {diagnostics: bytes, diagnosticMeta: spec.descriptor, lanes: spec.lanes,
      blockers: spec.blockers.map(entry => [entry[0] + '|' + entry[1], entry])};
  }
  const [core, archived] = await Promise.all([unpackProfile(spec.core), unpackProfile(spec.diagnostics)]);
  const excluded = new Set(spec.excluded);
  const entries = [...archived.index.keys()].filter(j => archived.index[j] >= 0 && !excluded.has(j));
  if (entries.length !== spec.verified_frames) throw new Error('Diagnostic support count mismatch');
  const n = entries.length, size = n * 11, des = {};
  let offset = 0;
  function descriptor(name, type, shape) {
    const width = type === '<f8' ? 8 : type === '<i4' ? 4 : 1;
    offset = Math.ceil(offset / width) * width;
    des[name] = [offset, shape, type];
    offset += shape.reduce((a, b) => a * b, 1) * width;
  }
  descriptor('index', '<i4', [n]);
  descriptor('channel', '|u1', [n]);
  descriptor('actor', '<i4', [n]);
  descriptor('cohort', '|u1', [n]);
  descriptor('player', '<i4', [n, 11]);
  descriptor('values', '<f8', [n, 11, 2]);
  descriptor('extras', '<f8', [n, 11, 4]);
  descriptor('counts', '|u1', [n, 11, 2]);
  const buffer = new ArrayBuffer(offset);
  const arrays = Object.fromEntries(Object.entries(des).map(([key, [start, shape, type]]) => {
    const ctor = type === '<f8' ? Float64Array : type === '<i4' ? Int32Array : Uint8Array;
    return [key, new ctor(buffer, start, shape.reduce((a, b) => a * b, 1))];
  }));
  const byKey = new Map();
  arrays.extras.fill(NaN);
  for (const [i, j] of entries.entries()) {
    const row = track.rows[j], a = archived.index[j], start = a * 11;
    if (core.frame[j] !== row.frame || core.period[j] !== row.period) throw new Error('Diagnostic tracking key mismatch');
    byKey.set(row.period + '|' + row.frame, j);
    arrays.index[i] = j;
    arrays.channel[i] = core.channel[j] - 1;
    const actor = ids[core.carrier[j]] ?? null;
    const explicit = actor !== null && actor === row.actor;
    arrays.actor[i] = explicit ? actor : -1;
    arrays.cohort[i] = explicit ? 1 : 0;
    for (let k = 0; k < 11; k++) {
      const pid = ids[archived.roster[start + k]], out = (i * 11 + k) * 2, src = (start + k) * 13;
      arrays.player[i * 11 + k] = pid;
      arrays.values[out] = explicit ? archived.values[src] : NaN;
      arrays.values[out + 1] = explicit ? archived.values[src + 1] : NaN;
    }
  }
  if (arrays.player.length !== size) throw new Error('Diagnostic roster dimensions differ');
  const roleGroups = {GK:'Goalkeeper', CB:'Defender', LCB:'Defender', RCB:'Defender', LB:'Defender',
    RB:'Defender', RWB:'Defender', LWB:'Defender', DM:'Midfielder', CM:'Midfielder', AM:'Midfielder',
    LDM:'Midfielder', RDM:'Midfielder', LCM:'Midfielder', RCM:'Midfielder', LM:'Midfielder',
    RM:'Midfielder', LW:'Forward', RW:'Forward', LF:'Forward', RF:'Forward', CF:'Forward', ST:'Forward'};
  function profileSlot(key, id) {
    const j = byKey.get(key);
    if (j === undefined) return null;
    const start = 11 * archived.index[j];
    for (let slot = start; slot < start + 11; slot++) {
      if (ids[archived.roster[slot]] === id) return [j, slot];
    }
    return null;
  }
  function lane(key, id) {
    const pos = profileSlot(key, id);
    if (!pos) return undefined;
    const [j, k] = pos, start = 14 * k;
    const pIndex = (j * ids.length + archived.roster[k]) * 2;
    const player = [core.xy[pIndex], core.xy[pIndex + 1]];
    function segment(begin) {
      const [x, y, tx, ty, receiver, , distance] = archived.lanes.subarray(begin, begin + 7);
      if (![x,y,tx,ty,receiver,distance,...player].every(Number.isFinite)) return null;
      const dx = tx - x, dy = ty - y, length2 = dx * dx + dy * dy;
      const t = length2 ? Math.max(0, Math.min(1, ((player[0] - x) * dx + (player[1] - y) * dy) / length2)) : 0;
      const nearest = [x + t * dx, y + t * dy];
      if (Math.abs(Math.hypot(player[0] - nearest[0], player[1] - nearest[1]) - distance) > 1e-7) return null;
      return {origin: [x, y], representation: [null, null, receiver, null, [tx, ty], nearest], distance};
    }
    const closest = segment(start), restricted = segment(start + 7);
    if (!closest) return undefined;
    const sameOrigin = restricted && closest.origin.every((x, i) => x === restricted.origin[i]);
    return {value: closest.distance, nearest: closest.distance,
            lanes: sameOrigin ? [closest.origin, player, closest.representation, restricted.representation] : null};
  }
  const lanes = new Proxy({}, {get: (_, key) => byKey.has(key)
    ? new Proxy({}, {get: (unused, id) => lane(key, Number(id))}) : undefined});
  function archiveRoute(key, id) {
    const pos = profileSlot(key, id);
    if (!pos) return null;
    const off = 13 * pos[1];
    const [involvement, exclusive, , robust, routes] = archived.values.subarray(off + 8, off + 13);
    if (![involvement, exclusive, robust, routes].every(Number.isSafeInteger) ||
        !(0 <= exclusive && exclusive <= involvement && involvement <= robust && robust <= routes)) return null;
    return {involvement, exclusive, consistent: null, robust, routes};
  }
  const usedRoles = new Set(Object.values(roles).map(role => role.acronym));
  return {diagnostics: new Uint8Array(buffer), diagnosticMeta: {des, n, channels,
    cohorts: ['unknown','explicit','conditional_event_actor'],
    roles: Object.fromEntries([...usedRoles].map(role => [role, roleGroups[role] ?? 'Unknown']))},
    lanes, archiveRoute};
}

function setJSON(id, value) {
  $(id).textContent = JSON.stringify(value);
}

function trackingRows(buffer, meta, overlay, primary, mechanics, danger) {
  const n = meta.frames, width = meta.ids.length + 1;
  if (buffer.byteLength !== n * (6 + width * 4) || overlay.context.clocks.length !== n) {
    throw new Error('Tracking dimensions differ from the certified context');
  }
  const view = new DataView(buffer), clocks = {}, byPeriod = {}, rows = [];
  const flight = new Set(overlay.passGaps), stops = new Set(overlay.interruptions);
  for (let j = 0; j < n; j++) {
    const frame = view.getInt32(j * 4, true), period = view.getInt16(n * 4 + j * 2, true);
    const key = period + '|' + frame, c = primary[key], q = mechanics[c]?.[key] || danger[c]?.[key];
    const xy = [], present = [];
    const position = k => {
      const off = 6 * n + (j * width + k) * 4;
      const x = view.getInt16(off, true), y = view.getInt16(off + 2, true);
      return x === -32768 || y === -32768 ? [null, null] : [x / 10, y / 10];
    };
    for (let k = 0; k < width - 1; k++) {
      const p = position(k);
      xy.push(p);
      present.push(p[0] !== null);
    }
    const ball = position(width - 1), clock = overlay.context.clocks[j];
    clocks[key] = clock;
    (byPeriod['p' + period] ??= []).push([frame, clock]);
    const stopped = stops.has(j), inTransit = flight.has(j);
    const actor = stopped || inTransit ? null : overlay.context.actors[j];
    const original = overlay.rows?.[j];
    if (original && (original.frame !== frame || original.period !== period)) {
      throw new Error('Archived observation key differs');
    }
    rows.push(original ? {...original, ...(q ? {group: 1 - q.team, status: 'supported'} : {})} : {
      frame, period, xy, present, ball: [...ball, null], ball_detected: overlay.context.detected[j],
      actor, cohort: actor == null ? 'unknown' : 'explicit',
      group: q ? 1 - q.team : overlay.context.groups[j], interruption: stopped, pass_gap: inTransit,
      status: q ? 'supported' : 'unsupported', counts: {}, total: 0, selected: [], mechanical_pct: {},
      value_pct: {}, trail_mechanical: {}, trail_value: {}, specific_pct: {}, trail_specific: {}, temporal: null,
    });
  }
  return {rows, clocks, byPeriod: overlay.clocksByPeriod ?? byPeriod};
}

function archiveEvidence(samples) {
  const evidence = new Map(samples.map(s => [s.period + '|' + s.frame, s]));
  window.plShowArchivedEvidence = (root, row, id, score, mode) => {
    const sample = evidence.get(row.period + '|' + row.frame);
    const j = sample?.players.indexOf(Number(id)) ?? -1;
    const isActual = mode === 'actual';
    const basis = r13dBasis;
    const exact = j >= 0 && score?.c === 'spatial' &&
      (isActual ? Math.abs(sample[basis][j] - score.a) <= 1e-10
        : basis === 'danger' && Math.abs(sample.expected[j] - score.e) <= 1e-10);
    const historical = score?.c === 'historical' && j >= 0 ? sample.historical?.[basis] : null;
    const section = document.createElement('details');
    section.className = 'r13d-box';
    const summary = document.createElement('summary');
    summary.textContent = isActual ? 'Match-specific route computation' : 'Match-specific model terms';
    section.append(summary);
    if (historical && Math.abs(historical[j][0] - score.a) <= 1e-10 &&
        Math.abs(historical[j][1] - score.e) <= 1e-10) {
      section.dataset.evidence = 'historical';
      const label = isActual ? 'APP' : 'EPP';
      const column = isActual ? 0 : 1;
      const note = document.createElement('p');
      note.textContent = 'Player ' + label + ' ' + historical[j][column].toFixed(4) + ' PP · Collective ' +
        label + ' ' + historical.reduce((n, values) => n + values[column], 0).toFixed(4) +
        ' PP · ' + sample.routes + ' eligible routes.';
      section.append(note);
      if (isActual && basis === 'danger' && sample.positive_mass > 0) {
        const support = document.createElement('p');
        support.textContent = sample.supported_routes + ' value-supported routes · ' +
          (100 * sample.restricted_mass / sample.positive_mass).toFixed(4) + '% restricted positive value mass.';
        section.append(support);
      }
    } else if (!exact) {
      const note = document.createElement('p');
      note.textContent = 'Qualified computational evidence is unavailable for this player, framework and frame.';
      section.append(note);
    } else {
      const entries = isActual
        ? sample.origins.map(o => [o.origin, o[basis][j], o.routes, o.restricted])
        : sample.feature_names.map((name, i) => [name, sample.terms[j][i], sample.team_terms[i]]);
      const table = document.createElement('table');
      const head = table.createTHead().insertRow();
      const columns = isActual ? ['Origin', 'APP contribution (PP)', 'Routes', 'Restricted']
        : ['Feature', 'Individual raw term', 'Collective raw term'];
      for (const col of columns) {
        const cell = document.createElement('th');
        cell.textContent = col;
        head.append(cell);
      }
      const body = table.createTBody();
      const fmt = v => Number(v).toFixed(4);
      for (const [label, ...values] of entries) {
        const tr = body.insertRow();
        tr.insertCell().textContent = isActual ? (names[label] || String(label)) : label;
        for (const [i, value] of values.entries()) tr.insertCell().textContent = isActual && i > 0 ? value : fmt(value);
      }
      section.append(table);
    }
    root.append(section);
  };
}

async function init() {
  if (!/^\d{7}$/.test(match ?? '')) throw new Error('Select a development match from the match list');
  const [matchIndex, explanationIndex] = await Promise.all([
    get('matches.json').then(r => r.json()),
    get('explain_index.json').then(r => r.json()),
  ]);
  const meta = matchIndex[match], explanation = explanationIndex[match];
  if (!meta) throw new Error('Unknown development match');
  const [overlay, tracking, mechanical, danger, samples, rirInput, outcomes] = await Promise.all([
    compressed(match + '_viewer.json.gz').then(r => r.json()),
    compressed(meta.tracking, meta.sha256).then(r => r.arrayBuffer()),
    loadPrimary(base, match, 'mechanical'),
    loadPrimary(base, match, 'danger'),
    explanation ? get(explanation.file).then(r => r.json()) : [],
    get('rir_index.json').then(r => r.json()).then(async index => {
      if (index.schema !== 'presslens.rir.v1' || !index.matches[match]) throw Error('Invalid RIR index');
      const meta = index.matches[match];
      const payload = meta.file ? await compressed(meta.file, meta.sha256).then(r => r.json()) : null;
      if (payload && payload.match !== match) throw Error('Reachability match identity mismatch');
      return {meta: meta.channels, payload};
    }).catch(() => ({meta: {}, payload: null})),
    meta.outcomes ? compressed(meta.outcomes.file, meta.outcomes.sha256).then(r => r.json()).catch(() => null) : null,
  ]);
  if (overlay.match !== match) throw new Error('Match context identity mismatch');
  if (samples.some(s => String(s.match) !== match)) throw new Error('Explanation match identity mismatch');
  const primary = {...mechanical.primary};
  for (const [key, channel] of Object.entries(danger.primary)) {
    if (primary[key] && primary[key] !== channel) throw new Error('Primary channel mismatch: ' + key);
    primary[key] = channel;
  }
  for (const registry of [mechanical, danger]) {
    for (const c of channels) {
      const records = registry.registry[c] ??= {};
      for (const row of Object.values(records)) row.population_provenance = registry.provenance[c];
    }
  }
  const track = trackingRows(tracking, meta, overlay, primary, mechanical.registry, danger.registry);
  const ids = meta.ids.map(Number);
  const diagnostics = await profileData(overlay.diagnostic, track, ids, overlay.roles);
  window.PLFULL = {
    D: {match: Number(match), ids, teams: meta.teams, bounds: [meta.length / 2, meta.width / 2], rows: track.rows,
      names: ids.map(id => meta.players[id]?.name ?? String(id)), home: meta.home, away: meta.away, complete: true},
    Q: {channels: mechanical.registry, primary}, DW: danger.registry, clocks: track.clocks,
    events: overlay.events, roles: overlay.roles, scores: overlay.scores,
    chartGoals: (nav, canvases, legend, seek) => createGoalTimelines({
      outcomes, events: overlay.events, teams: [meta.home, meta.away], rows: track.rows, nav, canvases, legend, seek,
    }),
    teams: {home_name: meta.home, away_name: meta.away}, roster: overlay.roster, phases: overlay.phases,
    ...diagnostics,
    rir: createReachability(rirInput.payload, rirInput.meta, mechanical.registry, danger.registry, primary),
    rirLabel: RIR_LABEL, rirDefinition: RIR_DEFINITION, rirOrigins: RIR_ORIGINS,
  };
  setJSON('data', track.byPeriod);
  setJSON('pl-owner-actions', overlay.owner);
  setJSON('provenance-json', overlay.provenance);
  setJSON('action-flags-json', overlay.actionFlags ?? overlay.owner.flags);
  setJSON('pl-term-data', overlay.terms ?? {channels: {}, labels: []});
  for (const id of ['rank-team', 'lr-team', 'pp-team', 'card-team']) {
    for (const option of $(id).options) {
      if (option.value === '0') option.textContent = meta.home;
      if (option.value === '1') option.textContent = meta.away;
    }
  }
  $('seek').max = String(meta.frames - 1);
  $('pl-match-provenance').textContent = `${meta.frames.toLocaleString()} source tracking frames. Frozen primary registries and certified temporal edges. Match-specific diagnostics appear where archive support is available.`;
  if (!$('pl-analytics-nav')) throw new Error('Canonical navigation element missing');
  if (meta.provenance) {
    $('pl-match-provenance').textContent = meta.frames.toLocaleString() + ' source tracking frames. ' + meta.provenance;
  }
  $('pl-analytics-nav').href = '../analytics.html?match=' + match;
  document.title = `PressLens | ${meta.home} vs ${meta.away}`;
  const q = new URLSearchParams(location.search);
  const earlier = new URLSearchParams(location.hash.slice(1));
  const returnState = new URLSearchParams();
  const period = q.get('period'), frame = q.get('frame');
  if (period && frame) {
    const index = track.rows.findIndex(r => String(r.period) === period && String(r.frame) === frame);
    if (index >= 0) returnState.set('frame', String(index));
  } else if (q.has('row') || earlier.has('frame')) {
    const row = Number(q.get('row') ?? earlier.get('frame'));
    if (Number.isInteger(row) && row >= 0 && row < meta.frames) returnState.set('frame', String(row));
  }
  const players = q.get('players') ?? q.get('player') ?? earlier.get('players');
  if (players) returnState.set('players', players);
  if (returnState.size) history.replaceState(null, '', location.pathname + location.search + '#' + returnState);
  archiveEvidence(samples);
  for (const source of document.querySelectorAll('script[type="text/presslens-core"]')) {
    const script = document.createElement('script');
    script.textContent = source.textContent;
    document.body.append(script);
  }
  if (!window.presslensQualifiedSnapshot) throw new Error('Canonical core did not initialize');
  if (q.get('framework') === 'danger' && $('r13d-basis')) {
    $('r13d-basis').value = 'danger';
    $('r13d-basis').dispatchEvent(new Event('change'));
  }
  document.documentElement.dataset.match = match;
}

init().catch(error => {
  console.error(error);
  $('heading').textContent = 'Full-match initialization failed: ' + error.message;
});
