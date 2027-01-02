import { BOT_MARK_PATH, BOT_MARK_VIEWBOX } from '../../../shared/task-stages/task-stages-bot-avatar'
import { WEB_BOARD_CLIENT_HISTORY } from './web-board-client-history'
import { WEB_BOARD_CLIENT_OVERVIEW } from './web-board-client-overview'

/**
 * The phone board's script, served as /app.js. Plain ES5-ish JavaScript so old mobile browsers
 * run it; it builds the DOM with textContent only (no innerHTML), so card text cannot inject
 * markup. Read-only: the only requests are GET /events (SSE) and GET /api/tab. The Stages | Bots
 * view and the Bots project filter are remembered in localStorage (docs/borca-bots-view.md).
 *
 * Kept as a raw string: no backticks or dollar-brace sequences may appear in it. The bot avatar's
 * robot mark comes from the shared task-stages-bot-avatar.ts, passed in as the IIFE's argument;
 * initials, colours and the icon URL arrive per lane in the board data (WebBotLane.avatar).
 */
const BOT_MARK_JSON = JSON.stringify({ viewBox: BOT_MARK_VIEWBOX, path: BOT_MARK_PATH })

const CLIENT_IIFE = String.raw`(function (BOT_MARK) {
  'use strict';
  var STORE = 'borca.board.showHidden';
  var VIEW_STORE = 'borca.board.view';
  var PROJECT_STORE = 'borca.board.project';
  var BOTS_MODE_STORE = 'borca.board.botsMode';
  var OUTPUT_LINES = 12;
  var LANE_STATE = { 'needs-you': 'Needs you', working: 'Working', idle: 'Idle', 'no-task': 'No task' };
  // borca.16: a lane's pill says what its sessions do (the same words as the desktop).
  var LANE_LIVENESS = { 'needs-you': 'Needs you', blocked: 'Blocked', working: 'Working', idle: 'Idle',
    check: 'Check session', 'no-session': 'No open session' };
  var state = { view: null, offset: 0, open: {}, selected: {}, output: {}, showHidden: false,
    mode: 'bots', project: null, laneOpen: {}, botsMode: 'overview' };
  try {
    state.showHidden = localStorage.getItem(STORE) === '1';
    state.mode = localStorage.getItem(VIEW_STORE) === 'stages' ? 'stages' : 'bots';
    state.project = localStorage.getItem(PROJECT_STORE);
    state.botsMode = localStorage.getItem(BOTS_MODE_STORE) === 'detailed' ? 'detailed' : 'overview';
  } catch (e) {}

  var board = document.getElementById('board');
  var conn = document.getElementById('conn');
  var toggle = document.getElementById('toggle-hidden');
  var controls = document.getElementById('controls');
  var viewToggle = document.getElementById('view-toggle');
  var projectsNav = document.getElementById('projects');

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) { node.className = cls; }
    if (text !== undefined && text !== null) { node.textContent = String(text); }
    return node;
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function elapsed(ms) {
    var s = Math.floor(Math.max(0, isFinite(ms) ? ms : 0) / 1000);
    if (s < 60) { return s + 's'; }
    var m = Math.floor(s / 60);
    if (m < 60) { return m + 'm ' + pad(s % 60) + 's'; }
    var h = Math.floor(m / 60);
    if (h < 24) { return h + 'h ' + pad(m % 60) + 'm'; }
    return Math.floor(h / 24) + 'd ' + (h % 24) + 'h';
  }
  function serverNow() { return Date.now() + state.offset; }
  function flagText(flag) {
    if (!flag) { return null; }
    if (flag.kind === 'permission') { return flag.trust ? 'Trust folder?' : 'Needs permission'; }
    if (flag.kind === 'stalled') { return 'Stalled ' + (flag.minutes || 0) + 'm'; }
    if (flag.kind === 'offline') { return 'Offline'; }
    return null;
  }
  function setConn(value, label) {
    conn.setAttribute('data-state', value);
    conn.textContent = label || value;
  }
  function stageLabel(id) {
    var stages = (state.view && state.view.stages) || [];
    for (var i = 0; i < stages.length; i += 1) { if (stages[i].id === id) { return stages[i].label; } }
    return id;
  }
  function sinceSpan(state0, since, word) {
    var span = el('span', 'state-' + (state0 || 'unknown'));
    var label = word || state0 || '';
    span.setAttribute('data-since', String(since));
    span.setAttribute('data-state-name', label);
    span.textContent = label + ' ' + elapsed(serverNow() - since);
    return span;
  }

  function renderOutput(detail, terminal) {
    var out = state.output[terminal];
    var bar = el('div', 'row');
    bar.appendChild(el('span', 'meta', 'Last output'));
    var spacer = el('span', 'title'); bar.appendChild(spacer);
    var refresh = el('button', 'btn', 'Refresh');
    refresh.type = 'button';
    refresh.setAttribute('data-refresh', terminal);
    bar.appendChild(refresh);
    detail.appendChild(bar);
    if (out && out.status === 'error') {
      detail.appendChild(el('div', 'err', out.message));
    } else {
      detail.appendChild(el('pre', 'out', out && out.status === 'ready' ? (out.text || '(no output)') : 'Loading…'));
    }
  }

  function localMachine() {
    var bots = state.view && state.view.bots;
    return (bots && bots.localMachine) || 'desktop';
  }

  function renderCard(card, inAttention, compact) {
    var wrap = el('div', 'card' + (card.attention ? ' attn' : '') + (card.hidden ? ' dim' : '') + (compact ? ' compact' : ''));
    wrap.setAttribute('data-key', card.key);
    var head = el('button', 'head');
    head.type = 'button';
    head.setAttribute('data-card', card.key);
    head.setAttribute('aria-expanded', state.open[card.key] ? 'true' : 'false');
    var row = el('div', 'row');
    var store = card.store || null;
    if (store || card.game) { row.appendChild(el('span', 'chip', store ? store.id : card.game)); }
    row.appendChild(el('span', 'title', card.task));
    row.appendChild(el('span', 'chip', store ? 'Borca' : (card.machine || localMachine())));
    var flag = flagText(card.flag);
    if (flag) { row.appendChild(el('span', 'flag' + (card.flag.kind === 'offline' ? ' offline' : ''), flag)); }
    head.appendChild(row);
    if (store && store.needsYou) { head.appendChild(el('div', 'needs', 'Needs you: ' + store.needsYou)); }
    if (store && store.prChips && store.prChips.length > 0) {
      var prRow = el('div', 'prs');
      prChips(store.prChips, prRow);
      head.appendChild(prRow);
    }
    // Borca sessions (docs/borca-rollout.md): title, Borca badge, exact live state, machine. Read-only.
    var borcaSessions = (store && store.sessions) || [];
    for (var bs = 0; bs < borcaSessions.length; bs += 1) {
      var sess = borcaSessions[bs];
      var line = el('div', 'session');
      line.setAttribute('data-borca-session', sess.id);
      line.appendChild(el('span', 'chip borca', 'Borca'));
      line.appendChild(el('span', 'stitle', sess.title));
      line.appendChild(el('span', 'chip', sess.machine));
      line.appendChild(el('span', 'state-' + sess.coarse + ' bstate', sess.state));
      if (sess.state === 'trust') { line.appendChild(el('span', 'meta', 'trust prompt: Ben answers it on ' + sess.machine)); }
      head.appendChild(line);
    }
    if (store && store.unassigned) { head.appendChild(el('div', 'meta', 'Unassigned: imported without a bot')); }
    if (card.activity && (!compact || state.open[card.key])) { head.appendChild(el('div', 'activity', card.activity)); }
    var meta = el('div', 'meta');
    var parts = [];
    if (inAttention) { parts.push(document.createTextNode(stageLabel(card.stage))); }
    if (card.since !== null && card.since !== undefined) { parts.push(sinceSpan(card.state, card.since, card.stateWord)); }
    else if (card.state) { parts.push(el('span', 'state-' + card.state, card.state)); }
    if (card.turns !== null && card.turns !== undefined) { parts.push(document.createTextNode('turn ' + card.turns)); }
    if (card.steps) { parts.push(document.createTextNode(card.steps.done + '/' + card.steps.total + ' steps')); }
    if (card.hidden) { parts.push(document.createTextNode(card.hidden === 'done' ? 'finished' : 'idle')); }
    for (var i = 0; i < parts.length; i += 1) {
      if (i > 0) { meta.appendChild(document.createTextNode(' · ')); }
      meta.appendChild(parts[i]);
    }
    head.appendChild(meta);
    wrap.appendChild(head);
    if (state.open[card.key]) {
      var detail = el('div', 'detail');
      var tabs = el('div', 'tabs');
      var selected = state.selected[card.key];
      for (var t = 0; t < card.tabs.length; t += 1) {
        var tab = card.tabs[t];
        var b = el('button', 'btn tab');
        b.type = 'button';
        b.setAttribute('data-tab', tab.terminal);
        b.setAttribute('data-for', card.key);
        b.setAttribute('aria-pressed', tab.terminal === selected ? 'true' : 'false');
        b.appendChild(document.createTextNode(tab.tab + ' '));
        b.appendChild(el('span', 'state-' + tab.state, tab.state));
        tabs.appendChild(b);
      }
      detail.appendChild(tabs);
      if (store && card.tabs.length === 0 && borcaSessions.length === 0) { detail.appendChild(el('div', 'meta', 'No Herdr tab linked yet.')); }
      if (selected) { renderOutput(detail, selected); }
      wrap.appendChild(detail);
    }
    return wrap;
  }

  function sections() { return (state.view && state.view.bots && state.view.bots.sections) || []; }
  function selection() {
    var list = sections();
    var p = state.project;
    if (p === 'all' || p === 'unassigned') { return p; }
    for (var i = 0; i < list.length; i += 1) { if (list[i].id === p) { return p; } }
    return list.length > 0 ? list[0].id : 'all';
  }
  function segButton(label, attr, value, pressed, badge) {
    var b = el('button', 'btn seg-btn', label);
    b.type = 'button';
    b.setAttribute(attr, value);
    b.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    if (badge) { b.appendChild(el('span', 'badge', badge)); }
    return b;
  }
  function renderControls() {
    var bots = state.view && state.view.enabled && state.view.bots;
    controls.hidden = !bots;
    if (!bots) { return; }
    viewToggle.textContent = '';
    viewToggle.appendChild(segButton('Stages', 'data-view', 'stages', state.mode === 'stages'));
    viewToggle.appendChild(segButton('Bots', 'data-view', 'bots', state.mode === 'bots'));
    if (state.mode === 'bots') {
      viewToggle.appendChild(segButton('Overview', 'data-bots-mode', 'overview', state.botsMode === 'overview'));
      viewToggle.appendChild(segButton('Detailed', 'data-bots-mode', 'detailed', state.botsMode === 'detailed'));
    }
    projectsNav.textContent = '';
    projectsNav.hidden = state.mode !== 'bots';
    if (state.mode !== 'bots') { return; }
    var current = selection();
    projectsNav.appendChild(segButton('All', 'data-project', 'all', current === 'all'));
    bots.sections.forEach(function (section) {
      projectsNav.appendChild(segButton(section.name, 'data-project', section.id, current === section.id, section.needsYou > 0 ? String(section.needsYou) : null));
    });
    if (bots.unassigned.total > 0 || current === 'unassigned') {
      projectsNav.appendChild(segButton('Unassigned ' + bots.unassigned.total, 'data-project', 'unassigned', current === 'unassigned'));
    }
    if (historyAvailable(current) && state.botsMode === 'detailed') {
      projectsNav.appendChild(segButton('Live', 'data-history', '0', !history.on));
      projectsNav.appendChild(segButton('History', 'data-history', '1', history.on));
    }
  }

  // Bot avatar (docs/borca-bots-view.md): same markup as the desktop BotAvatar. Colours are set
  // through CSSOM (the CSP forbids inline style attributes) and only as #rrggbb. A bot's real
  // icon is an img from this server's own /bot-avatar/ route (CSP img-src 'self'); if it fails
  // to load, the initials badge takes its place.
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var HEX = /^#[0-9a-f]{6}$/;
  var AVATAR_URL = /^\/bot-avatar\/[a-z0-9][a-z0-9_.-]*\.png\?v=[0-9a-z]+$/;
  function renderAvatar(look) {
    if (!look || typeof look.image !== 'string' || !AVATAR_URL.test(look.image)) {
      return renderInitials(look);
    }
    var node = el('span', 'avatar avatar-image');
    node.setAttribute('aria-hidden', 'true');
    if (typeof look.initials === 'string') { node.setAttribute('data-avatar', look.initials); }
    var img = document.createElement('img');
    img.alt = '';
    img.draggable = false;
    img.decoding = 'async';
    img.addEventListener('error', function () {
      var badge = { initials: look.initials, background: look.background, foreground: look.foreground, mark: true };
      if (node.parentNode) { node.parentNode.replaceChild(renderInitials(badge), node); }
    });
    img.src = look.image;
    node.appendChild(img);
    return node;
  }
  function renderInitials(look) {
    var safe = !!look && typeof look.initials === 'string' && look.initials.length > 0 &&
      look.initials.length <= 6 && HEX.test(look.background) && HEX.test(look.foreground);
    var node = el('span', 'avatar' + (safe && look.initials.length > 2 ? ' long' : ''), safe ? look.initials : '?');
    node.setAttribute('aria-hidden', 'true');
    if (!safe) { return node; }
    node.setAttribute('data-avatar', look.initials);
    node.style.backgroundColor = look.background;
    node.style.color = look.foreground;
    if (look.mark) {
      var mark = el('span', 'avatar-mark');
      var svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('viewBox', BOT_MARK.viewBox);
      svg.setAttribute('width', '8');
      svg.setAttribute('height', '8');
      svg.setAttribute('fill', 'currentColor');
      var path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('fill-rule', 'evenodd');
      path.setAttribute('d', BOT_MARK.path);
      svg.appendChild(path);
      mark.appendChild(svg);
      node.appendChild(mark);
    }
    return node;
  }

  function renderLane(lane, parent) {
    var urgent = lane.state === 'needs-you' || lane.state === 'working';
    var open = state.laneOpen[lane.id] === undefined ? urgent : state.laneOpen[lane.id];
    var wrap = el('section', 'lane lane-' + lane.state);
    wrap.setAttribute('data-lane-id', lane.id);
    var head = el('button', 'lane-head');
    head.type = 'button';
    head.setAttribute('data-lane', lane.id);
    head.setAttribute('aria-expanded', open ? 'true' : 'false');
    head.appendChild(renderAvatar(lane.avatar));
    head.appendChild(el('span', 'lane-name', lane.name));
    var laneWord = lane.liveness ? LANE_LIVENESS[lane.liveness] : LANE_STATE[lane.state];
    var laneState = el('span', 'lane-state' + (lane.liveness ? ' live-' + lane.liveness : ''), laneWord || lane.state);
    if (lane.liveness) { laneState.setAttribute('data-liveness', lane.liveness); }
    head.appendChild(laneState);
    var meta = el('span', 'lane-meta');
    var cards = state.showHidden ? lane.all : lane.visible;
    var count = cards.current.length + cards.others.length;
    var parts = [];
    if (lane.since !== null && lane.since !== undefined && lane.state !== 'no-task') {
      var since = el('span', '');
      since.setAttribute('data-since', String(lane.since));
      since.setAttribute('data-state-name', '');
      since.textContent = elapsed(serverNow() - lane.since);
      parts.push(since);
    }
    if (count > 0) { parts.push(document.createTextNode(count + (count === 1 ? ' task' : ' tasks'))); }
    if (cards.hiddenCount > 0) { parts.push(document.createTextNode(cards.hiddenCount + ' hidden')); }
    for (var i = 0; i < parts.length; i += 1) {
      if (i > 0) { meta.appendChild(document.createTextNode(' · ')); }
      meta.appendChild(parts[i]);
    }
    head.appendChild(meta);
    wrap.appendChild(head);
    if (open) {
      var body = el('div', 'lane-body');
      cards.current.forEach(function (key) { var c = findCard(key); if (c) { body.appendChild(renderCard(c, true, false)); } });
      cards.others.forEach(function (key) { var c = findCard(key); if (c) { body.appendChild(renderCard(c, true, true)); } });
      if (count === 0) {
        body.appendChild(el('p', 'lane-empty', lane.total > 0 ? 'Only finished or idle tasks (hidden).' : 'No open task.'));
      }
      wrap.appendChild(body);
    }
    parent.appendChild(wrap);
  }

  function renderBots(view) {
    var current = selection();
    var bots = view.bots;
    var list = current === 'all' ? bots.sections : current === 'unassigned' ? [] : bots.sections.filter(function (s) { return s.id === current; });
    var hidden = 0;
    list.forEach(function (section) {
      if (current === 'all') {
        board.appendChild(el('h2', 'section' + (section.needsYou > 0 ? ' attn' : ''), section.name + (section.needsYou > 0 ? ' · ' + section.needsYou + ' need you' : '')));
      } else if (section.needsYou > 0) {
        board.appendChild(el('h2', 'section attn', section.needsYou + ' need you'));
      }
      section.lanes.forEach(function (lane) { hidden += lane.visible.hiddenCount; renderLane(lane, board); });
    });
    if ((current === 'all' && bots.unassigned.total > 0) || current === 'unassigned') {
      board.appendChild(el('h2', 'section', 'Unassigned (no project)'));
      hidden += bots.unassigned.visible.hiddenCount;
      renderLane(bots.unassigned, board);
    }
    return hidden;
  }

  /*HISTORY*/
  /*OVERVIEW*/
  function render() {
    var view = state.view;
    var scrollY = window.scrollY;
    // Typing in the History search: keep the input (and its focus); only the controls update.
    if (view && view.enabled && historyShown() && document.activeElement === history.input) { renderControls(); return; }
    // Typing in the Overview search: keep the input and its focus; only the results update.
    if (view && view.enabled && state.mode === 'bots' && state.botsMode === 'overview' && overview.input && document.activeElement === overview.input) {
      renderControls();
      renderSource();
      var typing = overviewOf(view);
      if (typing && overview.q.trim()) { renderSearchResults(typing); return; }
    }
    board.textContent = '';
    renderControls();
    renderSource();
    if (!view) { board.appendChild(el('p', 'empty', 'Loading…')); return; }
    if (!view.enabled) { board.appendChild(el('p', 'empty', 'Task stages are turned off on the desktop.')); return; }
    if (view.bots && historyShown()) { toggle.hidden = true; renderHistory(); return; }
    if (state.mode === 'bots' && view.bots && state.botsMode === 'overview' && selection() !== 'unassigned') {
      toggle.hidden = true;
      if (renderOverview(view)) { window.scrollTo(0, scrollY); return; }
    }
    toggle.hidden = false;
    if (state.mode === 'bots' && view.bots) {
      var hiddenBots = renderBots(view);
      toggle.textContent = state.showHidden ? 'Hide finished' : (hiddenBots > 0 ? 'Show ' + hiddenBots + ' hidden' : 'Show hidden');
      toggle.setAttribute('aria-pressed', state.showHidden ? 'true' : 'false');
      window.scrollTo(0, scrollY);
      return;
    }
    var visible = [];
    var hiddenCount = 0;
    for (var i = 0; i < view.cards.length; i += 1) {
      var card = view.cards[i];
      if (card.hidden && !state.showHidden) { hiddenCount += 1; continue; }
      visible.push(card);
    }
    toggle.textContent = state.showHidden ? 'Hide finished' : (hiddenCount > 0 ? 'Show ' + hiddenCount + ' hidden' : 'Show hidden');
    toggle.setAttribute('aria-pressed', state.showHidden ? 'true' : 'false');
    var attention = visible.filter(function (c) { return c.attention; });
    if (attention.length > 0) {
      board.appendChild(el('h2', 'section attn', 'Needs you (' + attention.length + ')'));
      attention.forEach(function (c) { board.appendChild(renderCard(c, true)); });
    }
    view.stages.forEach(function (stage) {
      var cards = visible.filter(function (c) { return !c.attention && c.stage === stage.id; });
      if (cards.length === 0) { return; }
      board.appendChild(el('h2', 'section', stage.label + ' (' + cards.length + ')'));
      cards.forEach(function (c) { board.appendChild(renderCard(c, false)); });
    });
    if (visible.length === 0) {
      board.appendChild(el('p', 'empty', hiddenCount > 0 ? 'Everything is finished or idle.' : 'No Herdr tasks right now.'));
    }
    window.scrollTo(0, scrollY);
  }

  function findCard(key) {
    var cards = (state.view && state.view.cards) || [];
    for (var i = 0; i < cards.length; i += 1) { if (cards[i].key === key) { return cards[i]; } }
    return null;
  }
  function primaryTab(card) {
    var rank = { permission: 0, working: 1, done: 2, idle: 3, unknown: 4, exited: 5 };
    var best = null;
    card.tabs.forEach(function (t) { if (!best || rank[t.state] < rank[best.state]) { best = t; } });
    return best ? best.terminal : null;
  }

  function loadOutput(terminal) {
    state.output[terminal] = { status: 'loading' };
    render();
    fetch('/api/tab?terminal=' + encodeURIComponent(terminal), { credentials: 'same-origin', cache: 'no-store' })
      .then(function (res) {
        if (res.status === 429) { throw new Error('Too many reads; try again in a moment.'); }
        if (res.status === 401) { throw new Error('Signed out: open the board link with its token again.'); }
        return res.json();
      })
      .then(function (body) {
        if (!body.ok) { throw new Error(body.error || 'Could not read the tab'); }
        var lines = String(body.output || '').split('\n');
        state.output[terminal] = { status: 'ready', text: lines.slice(-OUTPUT_LINES).join('\n') };
        render();
      })
      .catch(function (error) {
        state.output[terminal] = { status: 'error', message: error.message || String(error) };
        render();
      });
  }

  board.addEventListener('click', function (event) {
    var target = event.target;
    while (target && target !== board && !target.hasAttribute('data-card') && !target.hasAttribute('data-tab') && !target.hasAttribute('data-refresh') && !target.hasAttribute('data-lane') && !target.hasAttribute('data-ov-card') && !target.hasAttribute('data-ov-lane') && !target.hasAttribute('data-ov-back') && !target.hasAttribute('data-ov-sessions') && !(target.tagName === 'A')) {
      target = target.parentNode;
    }
    if (!target || target === board || target.tagName === 'A') { return; }
    if (overviewClick(target)) { return; }
    if (target.hasAttribute('data-lane')) {
      state.laneOpen[target.getAttribute('data-lane')] = target.getAttribute('aria-expanded') !== 'true';
      render();
      return;
    }
    if (target.hasAttribute('data-refresh')) { loadOutput(target.getAttribute('data-refresh')); return; }
    if (target.hasAttribute('data-tab')) {
      var key = target.getAttribute('data-for');
      state.selected[key] = target.getAttribute('data-tab');
      loadOutput(state.selected[key]);
      return;
    }
    var cardKey = target.getAttribute('data-card');
    state.open[cardKey] = !state.open[cardKey];
    if (state.open[cardKey]) {
      var card = findCard(cardKey);
      var terminal = card && (state.selected[cardKey] || primaryTab(card));
      if (terminal) { state.selected[cardKey] = terminal; loadOutput(terminal); return; }
    }
    render();
  });

  controls.addEventListener('click', function (event) {
    var target = event.target;
    while (target && target !== controls && !target.hasAttribute('data-view') && !target.hasAttribute('data-project') && !target.hasAttribute('data-history') && !target.hasAttribute('data-bots-mode')) {
      target = target.parentNode;
    }
    if (!target || target === controls) { return; }
    overview.focus = null;
    if (target.hasAttribute('data-bots-mode')) {
      state.botsMode = target.getAttribute('data-bots-mode') === 'detailed' ? 'detailed' : 'overview';
      try { localStorage.setItem(BOTS_MODE_STORE, state.botsMode); } catch (e) {}
    } else if (target.hasAttribute('data-history')) {
      history.on = target.getAttribute('data-history') === '1';
    } else if (target.hasAttribute('data-view')) {
      state.mode = target.getAttribute('data-view') === 'stages' ? 'stages' : 'bots';
      try { localStorage.setItem(VIEW_STORE, state.mode); } catch (e) {}
    } else {
      state.project = target.getAttribute('data-project');
      try { localStorage.setItem(PROJECT_STORE, state.project); } catch (e) {}
    }
    render();
    window.scrollTo(0, 0);
  });

  toggle.addEventListener('click', function () {
    state.showHidden = !state.showHidden;
    try { localStorage.setItem(STORE, state.showHidden ? '1' : '0'); } catch (e) {}
    render();
  });

  setInterval(function () {
    var spans = board.querySelectorAll('[data-since]');
    for (var i = 0; i < spans.length; i += 1) {
      var since = Number(spans[i].getAttribute('data-since'));
      var name = spans[i].getAttribute('data-state-name');
      spans[i].textContent = (name ? name + ' ' : '') + elapsed(serverNow() - since);
    }
  }, 1000);

  var source = null;
  function connect() {
    if (source) { source.close(); }
    source = new EventSource('/events');
    source.addEventListener('board', function (event) {
      var view = JSON.parse(event.data);
      state.offset = view.now - Date.now();
      state.view = view;
      setConn('live');
      render();
    });
    source.onerror = function () {
      if (source.readyState === 2) {
        fetch('/api/ping', { credentials: 'same-origin', cache: 'no-store' }).then(function (res) {
          if (res.status === 401) { setConn('expired', 'signed out'); return; }
          setConn('reconnecting');
          setTimeout(connect, 5000);
        }, function () { setConn('reconnecting'); setTimeout(connect, 5000); });
      } else {
        setConn('reconnecting');
      }
    };
  }
  connect();
})`

export const WEB_BOARD_CLIENT_JS = `${CLIENT_IIFE.replace('/*HISTORY*/', () => WEB_BOARD_CLIENT_HISTORY).replace('/*OVERVIEW*/', () => WEB_BOARD_CLIENT_OVERVIEW)}(${BOT_MARK_JSON});\n`
