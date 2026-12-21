export const RIR_LABEL = 'Robust Interception Reachability';
export const RIR_DEFINITION = 'Percentage of eligible constructed passing trajectories that the defender can individually reach under all four frozen physical assumptions.';
export const RIR_ORIGINS = {
  historical: 'Routes start at the tracked ball during qualified historical-carrier possession.',
  anticipatory: 'Each qualified reception origin is weighted by its archived probability.',
  spatial: 'Routes start from the original weighted set of hypothetical attacking locations.',
  moving_ball: 'Routes start at the tracked ball position during moving-ball comparator frames. Delivery timing comes from the constructed passes.',
};

export function createReachability(payload, metadata, mechanical, danger, primary) {
  const v = (registry, channel, key, player) => {
    const row = registry[channel]?.[key];
    const entry = payload?.channels[channel]?.[key];
    if (!row || !entry) return null;
    const slot = row.players.indexOf(Number(player));
    return slot < 0 ? null : {value: entry[0][slot], entries: entry[0], routes: entry[1], slot};
  };

  function current(key, player, basis) {
    const channel = primary[key];
    const registry = basis === 'danger' ? danger : mechanical;
    return {channel, point: v(registry, channel, key, player),
      comparator: v(mechanical, 'moving_ball', key, player),
      reason: metadata[channel]?.reason ?? (payload
        ? 'No qualified measurement for this player, frame and support.'
        : 'Qualified reachability data are unavailable for this match.')};
  }

  function recent(key, player, basis, seconds = 2) {
    const channel = primary[key];
    const registry = basis === 'danger' ? danger : mechanical;
    const [period, frame] = key.split('|').map(Number);
    let area = 0, ticks = 0;
    for (let f = frame; f > frame - Math.round(seconds * 10); f--) {
      const end = period + '|' + f;
      const start = period + '|' + (f - 1);
      if (primary[end] !== channel || primary[start] !== channel || !registry[channel]?.[end]?.edge) continue;
      const a = v(registry, channel, end, player), b = v(registry, channel, start, player);
      if (a && b) {
        area += (a.value + b.value) / 2;
        ticks++;
      }
    }
    return ticks ? {value: area / ticks, seconds: ticks / 10} : null;
  }

  return {current, recent};
}
