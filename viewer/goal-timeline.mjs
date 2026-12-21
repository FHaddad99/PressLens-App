const TEAM_COLORS = ['#6cc4ff', '#f2ad72'];
const MARKER_SPACING = 25;
const MARKER_RADIUS = 10;
const BALL = '⚽';

function annotation(value) {
  return typeof value === 'string' ? value.trim().toLowerCase().replace(/[ -]+/g, '_') : '';
}

function goalKind(goal, event) {
  const types = [goal.goal_type, goal.type, goal.source_action, event?.end_type, event?.event_subtype, event?.start_type]
    .map(annotation);
  if (types.some(type => ['own_goal', 'goal_own', 'own_goal_for'].includes(type))) return 'Own goal';
  if (types.some(type => ['penalty', 'penalty_kick', 'penalty_goal', 'penalty_scored', 'scored_penalty'].includes(type))) {
    return 'Penalty goal';
  }
  return 'Goal';
}

function matchClock(seconds) {
  if (!Number.isFinite(seconds)) return '';
  const tenths = Math.round(seconds * 10);
  return String(Math.floor(tenths / 600)).padStart(2, '0') + ':' +
    (tenths % 600 / 10).toFixed(1).padStart(4, '0');
}

function observedScorelines(outcomes, goals) {
  const scorelines = new Map();
  if (outcomes.score_reconciled) return scorelines;
  const compare = (a, b) => a.period - b.period || a.frame - b.frame;
  const observations = [...(outcomes.score_observations ?? [])].sort(compare);
  let prev = {period: 0, frame: -1, score: [0, 0]};
  for (const point of observations) {
    const between = goals.filter(goal => compare(prev, goal) < 0 && compare(goal, point) <= 0);
    if (between.length === 1) {
      const goal = between[0];
      const scored = point.score[goal.team] - prev.score[goal.team] === 1;
      const other = point.score[1 - goal.team] === prev.score[1 - goal.team];
      if (scored && other) scorelines.set(goal, point.score.join('–'));
    }
    prev = point;
  }
  return scorelines;
}

export function timelineGoals(outcomes, events, nav, rows, teams) {
  const byEvent = new Map(events.map(event => [event.period + '|' + event.event_id, event]));
  // Source match outcomes contain scored events keyed to their annotated end frames.
  const ordered = (outcomes?.goals ?? []).filter(goal => {
    const rejected = [goal.type, goal.goal_type, goal.outcome].map(annotation);
    return [0, 1].includes(goal.team) && Number.isInteger(goal.period) && Number.isInteger(goal.frame) &&
      !rejected.some(type => ['missed', 'missed_penalty', 'penalty_missed', 'saved', 'disallowed', 'disallowed_goal'].includes(type));
  }).sort((a, b) => a.period - b.period || a.frame - b.frame);
  const seen = new Set();
  const score = [0, 0];
  const scorelines = outcomes ? observedScorelines(outcomes, ordered) : new Map();
  const goals = [];
  for (const goal of ordered) {
    const key = goal.key || goal.period + '|' + goal.frame + '|' + goal.team;
    if (seen.has(key)) continue;
    seen.add(key);
    score[goal.team]++;
    const periodRows = nav.byPeriod.get(goal.period);
    if (!periodRows?.length) continue;
    const first = periodRows[0], last = periodRows.at(-1);
    if (goal.frame < rows[first].frame || goal.frame > rows[last].frame) continue;
    const row = nav.exact(goal.period, goal.frame);
    // The chart advances 0.1 seconds per source frame within a period, including tracking gaps.
    const t = row === null ? nav.elapsed[first] + (goal.frame - rows[first].frame) / 10 : nav.elapsed[row];
    const event = byEvent.get(key);
    const clock = event?.end === goal.frame && event.time_end ? event.time_end : matchClock(row === null ? NaN : nav.clock(row));
    const type = goalKind(goal, event);
    const team = teams[goal.team];
    const time = 'P' + goal.period + ' · ' + (clock || matchClock(t) + ' elapsed');
    const scoreline = outcomes.score_reconciled ? score.join('–') : scorelines.get(goal);
    const detail = [time, goal.scorer, scoreline].filter(Boolean).join(' · ');
    goals.push({key, team: goal.team, t, row: row ?? nav.lower(t), heading: type + ' · ' + team, detail});
  }
  return goals;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function ball(code, text) {
  const icon = element('span', 'pp-goal-ball', BALL);
  icon.style.setProperty('--pp-goal-color', TEAM_COLORS[code]);
  icon.setAttribute('aria-hidden', 'true');
  if (text === undefined) return icon;
  const label = element('span', 'pp-goal-key-team');
  label.append(icon, document.createTextNode(text));
  return label;
}

function makeGoalChart(canvas, goals, fullDuration, seek) {
  const chart = element('div', 'pp-goal-chart');
  canvas.before(chart);
  chart.append(canvas);
  const tooltip = element('div', 'pp-goal-tooltip');
  const title = element('strong', 'pp-goal-tooltip-title');
  const detail = element('span', 'pp-goal-tooltip-detail');
  tooltip.append(title, detail);
  tooltip.hidden = true;
  tooltip.setAttribute('aria-hidden', 'true'); // The button's accessible name contains these details.
  chart.append(tooltip);

  let active = null, chartWidth = NaN, railHeight = 0;
  function show(marker) {
    active = marker;
    title.textContent = marker.goal.heading;
    detail.textContent = marker.goal.detail;
    tooltip.hidden = false;
    const width = tooltip.offsetWidth;
    const x = marker.x + canvas.clientLeft;
    tooltip.style.left = Math.max(4, Math.min(canvas.clientWidth - width - 4, x - width / 2)) + 'px';
    tooltip.style.top = marker.y + MARKER_RADIUS + 5 + canvas.clientTop + 'px';
  }
  function hide(marker) {
    if (active !== marker) return;
    active = null;
    tooltip.hidden = true;
  }

  const markers = goals.map(goal => {
    const button = element('button', 'pp-goal-marker');
    const marker = {goal, button, x: 0, y: 0, lane: 0};
    button.type = 'button';
    button.hidden = true;
    button.dataset.goal = goal.key;
    button.dataset.team = String(goal.team);
    button.setAttribute('aria-label', goal.heading + ' · ' + goal.detail);
    button.append(ball(goal.team));
    button.addEventListener('pointerenter', () => show(marker));
    button.addEventListener('pointerleave', () => {
      if (document.activeElement !== button) hide(marker);
    });
    button.addEventListener('focus', () => show(marker));
    button.addEventListener('blur', () => hide(marker));
    button.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        hide(marker);
      }
    });
    button.addEventListener('click', () => {
      seek(goal.row);
      if (!button.hidden) show(marker);
    });
    chart.append(button);
    return marker;
  });

  function allocateLanes(width) {
    if (width === chartWidth) return;
    chartWidth = width;
    // Measure overlap on the full timeline so zooming and playback keep the chart height steady.
    const laneEnds = [];
    for (const marker of markers) {
      const x = marker.goal.t / fullDuration * width;
      let lane = laneEnds.findIndex(end => x - end >= MARKER_SPACING);
      if (lane < 0) lane = laneEnds.length;
      laneEnds[lane] = x;
      marker.lane = lane;
    }
    railHeight = laneEnds.length * MARKER_SPACING;
  }

  return {
    position(lo, hi, left, right) {
      allocateLanes(right - left);
      const visible = [];
      for (const marker of markers) {
        const t = marker.goal.t;
        const onChart = t >= lo - 1e-8 && t <= hi + 1e-8;
        marker.button.hidden = !onChart;
        if (!onChart) {
          hide(marker);
          continue;
        }
        marker.x = left + (t - lo) / Math.max(.1, hi - lo) * (right - left);
        marker.y = 12 + MARKER_SPACING * marker.lane;
        marker.button.style.left = marker.x + canvas.clientLeft + 'px';
        marker.button.style.top = marker.y + canvas.clientTop + 'px';
        visible.push(marker);
      }
      if (active) show(active);
      return {
        height: railHeight,
        draw(context, bottom) {
          context.save();
          context.setLineDash([4, 4]);
          context.globalAlpha = .75;
          context.lineWidth = 1.15;
          for (const {goal, x, y} of visible) {
            context.strokeStyle = TEAM_COLORS[goal.team];
            context.beginPath();
            context.moveTo(x, y + MARKER_RADIUS);
            context.lineTo(x, bottom);
            context.stroke();
          }
          context.restore();
        },
      };
    },
  };
}

export function createGoalTimelines({outcomes, events, nav, rows, teams, canvases, legend, seek}) {
  const goals = timelineGoals(outcomes, events, nav, rows, teams);
  const key = element('div', 'pp-goal-key');
  key.append(element('span', 'pp-goal-key-label', 'Goal markers'), ...teams.map((team, code) =>
    ball(code, team + (code === 0 ? ' (home)' : ' (away)'))));
  if (outcomes) legend.after(key);
  const recordedTotal = outcomes?.final?.reduce((sum, goals) => sum + goals, 0);
  const missing = recordedTotal - goals.length;
  if (missing > 0) {
    const note = element('p', 'pp-goal-note', missing === 1
      ? 'The match score includes one goal with no exact event timestamp.'
      : 'The match score includes ' + missing + ' goals with no exact event timestamps.');
    key.after(note);
  }
  const duration = Math.max(.1, nav.elapsed.at(-1));
  return Object.fromEntries(canvases.map(canvas => [canvas.id, makeGoalChart(canvas, goals, duration, seek)]));
}
