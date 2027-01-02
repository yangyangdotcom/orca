/**
 * The phone board's Overview (borca.16, docs/borca-bots-view.md "Overview"), inserted into the
 * client IIFE of web-board-client.ts, where el(), board, state, findCard(), renderCard(),
 * renderLane(), renderAvatar(), selection() and sections() live. The data is computed on Borca's
 * side (WebBoardBots.overview, per project); this only renders it, with textContent.
 *
 * Kept as a raw string like the rest of the client: no backticks or dollar-brace sequences.
 */
export const WEB_BOARD_CLIENT_OVERVIEW = String.raw`
  var LIVENESS = { 'needs-you': 'Needs you', blocked: 'Blocked', working: 'Working', idle: 'Idle',
    check: 'Check session', 'no-session': 'No open session' };
  var STEPS = ['plan', 'build', 'review', 'done'];
  var STEP_LABEL = { plan: 'Plan', build: 'Build', review: 'Review', done: 'Done', 'needs-you': 'Needs you' };
  var overview = { focus: null, sessions: {}, q: '', input: null, results: null };
  var PR_URL = /^https?:\/\//i;

  function ago(ms) {
    if (ms === null || ms === undefined) { return ''; }
    var m = Math.floor(Math.max(0, serverNow() - ms) / 60000);
    if (m < 1) { return '<1m ago'; }
    if (m < 60) { return m + 'm ago'; }
    var h = Math.floor(m / 60);
    if (h < 24) { return h + 'h ago'; }
    return Math.floor(h / 24) + 'd ago';
  }
  function clockText(ms) {
    var d = new Date(ms);
    var now = new Date(serverNow());
    var time = pad(d.getHours()) + ':' + pad(d.getMinutes());
    if (d.toDateString() === now.toDateString()) { return time; }
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return months[d.getMonth()] + ' ' + d.getDate() + ', ' + time;
  }
  function sourceText(source) {
    if (!source) { return { text: '', stale: false }; }
    if (source.kind === 'mirror') {
      var pending = source.pending > 0 ? ' · ' + source.pending + ' waiting to send' : '';
      if (source.staleSince !== null && source.staleSince !== undefined) {
        return { text: (source.syncedAt ? 'Mirror from ' + clockText(source.syncedAt) : 'No mirror yet') + ' · central store unreachable' + pending, stale: true };
      }
      return { text: source.syncedAt ? 'Synced ' + clockText(source.syncedAt) + pending : 'Waiting for the first mirror', stale: false };
    }
    if (source.kind === 'central') { return { text: (source.machine ? source.machine + ' · ' : '') + 'central store', stale: false }; }
    return { text: source.machine ? 'This computer: ' + source.machine : '', stale: false };
  }
  function renderSource() {
    var node = document.getElementById('source');
    if (!node) { return; }
    var bots = state.view && state.view.bots;
    var s = sourceText(bots && bots.source);
    node.textContent = s.text;
    node.setAttribute('data-stale', s.stale ? 'true' : 'false');
  }

  function pill(liveness) {
    var node = el('span', 'live live-' + liveness);
    node.setAttribute('data-liveness', liveness);
    node.appendChild(el('span', 'dot'));
    node.appendChild(document.createTextNode(LIVENESS[liveness] || liveness));
    return node;
  }
  function stageBar(stage, needsYou, mini) {
    var current = STEPS.indexOf(stage);
    var wrap = el('div', mini ? 'mini-bar' : 'stage-bar');
    wrap.setAttribute('data-stage', stage || '');
    var segs = el('div', 'sbs');
    for (var i = 0; i < STEPS.length; i += 1) {
      var tone = current === -1 ? (needsYou ? 'sb-nyall' : '') : i === current ? 'sb-now' : i < current ? 'sb-past' : '';
      segs.appendChild(el('span', 'sb ' + tone + (needsYou ? ' ny' : '')));
    }
    wrap.appendChild(segs);
    if (!mini) {
      var labels = el('div', 'sb-labels');
      for (var j = 0; j < STEPS.length; j += 1) {
        labels.appendChild(el('span', j === current ? 'now' + (needsYou ? ' ny' : '') : '', STEP_LABEL[STEPS[j]]));
      }
      wrap.appendChild(labels);
      if (current === -1) { wrap.appendChild(el('div', 'sb-ny', STEP_LABEL['needs-you'])); }
    }
    return wrap;
  }
  function stageWord(stage) { return STEP_LABEL[stage] || stage || ''; }
  function prChips(chips, parent) {
    (chips || []).slice(0, 4).forEach(function (chip) {
      if (!chip || typeof chip.url !== 'string' || !PR_URL.test(chip.url)) { return; }
      var a = el('a', 'pr pr-' + chip.kind, chip.label + ' ↗');
      a.href = chip.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.title = chip.title || chip.url;
      a.setAttribute('data-pr', chip.kind);
      parent.appendChild(a);
    });
  }

  function summaryStrip(summary) {
    var grid = el('div', 'summary');
    var items = [
      ['needs-you', summary.needsYou, 'Need you'],
      ['working', summary.working, 'Working'],
      ['check', summary.check, 'Check'],
      ['no-session', summary.noSession, 'No session']
    ];
    items.forEach(function (it) {
      var cell = el('div', 'sum sum-' + it[0] + (it[1] > 0 ? ' on' : ''));
      cell.setAttribute('data-summary', it[0]);
      cell.appendChild(el('span', 'sum-n', it[1]));
      cell.appendChild(el('span', 'sum-l', it[2]));
      grid.appendChild(cell);
    });
    return grid;
  }

  function attentionItem(item) {
    var wrap = el('div', 'attn-item attn-' + item.kind);
    wrap.setAttribute('data-attention', item.kind);
    var head = el('button', 'attn-head');
    head.type = 'button';
    head.setAttribute('data-ov-card', item.card);
    head.appendChild(renderAvatar(item.avatar));
    var body = el('span', 'attn-body');
    if (item.kind === 'check') {
      body.appendChild(el('span', 'attn-title', 'Check ' + (item.taskId || item.title)));
      var n = item.sessionCount;
      body.appendChild(el('span', 'attn-meta', n + ' ' + (item.machines.join(', ') || '') + (n === 1 ? ' session' : ' sessions') + ' · status unknown'));
    } else {
      body.appendChild(el('span', 'attn-title', (item.kind === 'blocked' ? 'Blocked · ' : '') + item.botName + ' · ' + (item.taskId ? item.taskId + ' ' : '') + item.title));
      body.appendChild(el('span', 'attn-text', item.text));
      body.appendChild(el('span', 'attn-meta', [item.projectName, item.machines.join(', '), ago(item.since)].filter(function (x) { return !!x; }).join(' · ')));
    }
    head.appendChild(body);
    wrap.appendChild(head);
    if (state.open[item.card]) {
      var card = findCard(item.card);
      if (card) { wrap.appendChild(renderCard(card, true, false)); }
    }
    return wrap;
  }

  function activeCard(bot) {
    var wrap = el('section', 'ocard ocard-' + bot.liveness);
    wrap.setAttribute('data-active-bot', bot.id);
    var head = el('div', 'ocard-head');
    head.appendChild(renderAvatar(bot.avatar));
    var names = el('button', 'ocard-names');
    names.type = 'button';
    names.setAttribute('data-ov-lane', bot.id);
    names.appendChild(el('span', 'ocard-name', bot.name));
    names.appendChild(el('span', 'ocard-project', bot.projectName || ''));
    head.appendChild(names);
    head.appendChild(pill(bot.liveness));
    wrap.appendChild(head);
    var card = bot.current ? findCard(bot.current) : null;
    if (!card) { wrap.appendChild(el('p', 'lane-empty', 'No open task.')); return wrap; }
    var store = card.store || null;
    var task = el('button', 'ocard-task');
    task.type = 'button';
    task.setAttribute('data-ov-card', card.key);
    if (card.taskKey) { task.appendChild(el('span', 'tid', card.taskKey)); }
    task.appendChild(el('span', 'ttl', store ? card.task : card.task.replace(card.taskKey || '', '').replace(/^[-_ ]+/, '') || card.task));
    wrap.appendChild(task);
    if (store && store.needsYou) { wrap.appendChild(el('div', 'needs', store.needsYou)); }
    wrap.appendChild(stageBar(bot.stage, bot.needsYou, false));
    var facts = el('div', 'ocard-facts');
    if (store && store.prChips && store.prChips.length > 0) { prChips(store.prChips, facts); }
    else { facts.appendChild(el('span', 'muted', 'No PR linked')); }
    bot.machines.forEach(function (m) { facts.appendChild(el('span', 'chip', m)); });
    if (bot.sessions.length > 0) { facts.appendChild(el('span', 'muted', bot.sessions.length + (bot.sessions.length === 1 ? ' open session' : ' open sessions'))); }
    wrap.appendChild(facts);
    if (bot.sessions.length > 0) {
      var open = !!overview.sessions[bot.id];
      var toggle = el('button', 'ocard-sessions', bot.sessionSummary + ' · ' + (open ? 'hide sessions' : 'view sessions') + ' ›');
      toggle.type = 'button';
      toggle.setAttribute('data-ov-sessions', bot.id);
      wrap.appendChild(toggle);
      if (open) {
        var list = el('div', 'schips');
        bot.sessions.forEach(function (s) {
          var chip = el('span', 'schip schip-' + s.kind, [s.label, s.role, s.state].filter(function (x) { return !!x; }).join(' · '));
          chip.setAttribute('data-session-chip', s.state);
          list.appendChild(chip);
        });
        wrap.appendChild(list);
      }
    }
    if (bot.others.length === 1) {
      var other = findCard(bot.others[0]);
      if (other) {
        var also = el('button', 'ocard-also');
        also.type = 'button';
        also.setAttribute('data-ov-card', other.key);
        also.appendChild(document.createTextNode('Also open: '));
        if (other.taskKey) { also.appendChild(el('b', '', other.taskKey)); also.appendChild(document.createTextNode(' ')); }
        also.appendChild(document.createTextNode((other.store ? other.task : other.task) + ' · ' + stageWord(other.store ? other.store.recordedStage : other.stage)));
        wrap.appendChild(also);
      }
    } else if (bot.others.length > 1) {
      var more = el('button', 'ocard-also', '+' + bot.others.length + ' other open ›');
      more.type = 'button';
      more.setAttribute('data-ov-lane', bot.id);
      wrap.appendChild(more);
    }
    [bot.current].concat(bot.others).forEach(function (key) {
      if (state.open[key]) { var c = findCard(key); if (c) { wrap.appendChild(renderCard(c, true, false)); } }
    });
    return wrap;
  }

  function tile(bot) {
    var b = el('button', 'tile');
    b.type = 'button';
    b.setAttribute('data-ov-lane', bot.id);
    b.setAttribute('data-bot-tile', bot.id);
    b.appendChild(renderAvatar(bot.avatar));
    var body = el('span', 'tile-body');
    var top = el('span', 'tile-top');
    top.appendChild(el('span', 'tile-name', bot.name));
    var count = bot.openCount > 0 ? bot.openCount + ' open' + (bot.unassignedCount > 0 ? ' (' + bot.unassignedCount + ' unassigned)' : '') : 'no open task';
    top.appendChild(el('span', 'tile-count', count + ' ›'));
    body.appendChild(top);
    var card = bot.current ? findCard(bot.current) : null;
    if (card) {
      body.appendChild(el('span', 'tile-task', (card.taskKey ? card.taskKey + ' · ' : '') + (card.store ? card.task : card.task)));
      var line = el('span', 'tile-line');
      line.appendChild(stageBar(bot.stage, bot.needsYou, true));
      line.appendChild(el('span', 'muted', stageWord(bot.stage) + (card.store && card.store.updatedAt ? ' · ' + ago(card.store.updatedAt) : '')));
      body.appendChild(line);
    }
    if (bot.liveness !== 'no-session') { body.appendChild(pill(bot.liveness)); }
    b.appendChild(body);
    return b;
  }

  function findLane(id) {
    var bots = state.view && state.view.bots;
    if (!bots) { return null; }
    if (bots.unassigned.id === id) { return bots.unassigned; }
    for (var i = 0; i < bots.sections.length; i += 1) {
      var lanes = bots.sections[i].lanes;
      for (var j = 0; j < lanes.length; j += 1) { if (lanes[j].id === id) { return lanes[j]; } }
    }
    return null;
  }

  function searchText(card, botName) {
    var store = card.store || {};
    return [card.taskKey || '', card.task, botName, (store.aliases || []).join(' '), store.importedFrom || ''].join('\n').toLowerCase();
  }
  function renderSearchResults(o) {
    var list = overview.results;
    if (!list) { return; }
    list.textContent = '';
    var words = overview.q.trim().toLowerCase().split(/\s+/).filter(function (w) { return !!w; });
    if (words.length === 0) { return; }
    var found = 0;
    o.active.concat(o.others).forEach(function (bot) {
      [bot.current].concat(bot.others).forEach(function (key) {
        var card = key ? findCard(key) : null;
        if (!card || found >= 100) { return; }
        var hay = searchText(card, bot.name);
        if (!words.every(function (w) { return hay.indexOf(w) !== -1; })) { return; }
        found += 1;
        list.appendChild(el('div', 'result-bot', bot.name));
        list.appendChild(renderCard(card, true, !state.open[card.key]));
      });
    });
    if (found === 0) { list.appendChild(el('p', 'empty', 'No open task matches.')); }
  }

  function overviewOf(view) {
    var map = view.bots && view.bots.overview;
    if (!map) { return null; }
    var current = selection();
    return map[current] || map.all || null;
  }

  function renderOverview(view) {
    var o = overviewOf(view);
    if (!o) { return false; }
    if (overview.focus) {
      var lane = findLane(overview.focus);
      if (lane) {
        var back = el('button', 'btn back', '← Overview');
        back.type = 'button';
        back.setAttribute('data-ov-back', '1');
        board.appendChild(back);
        state.laneOpen[lane.id] = true;
        renderLane(lane, board);
        return true;
      }
      overview.focus = null;
    }
    var input = overview.input || el('input', 'search');
    input.type = 'search';
    input.placeholder = 'Search tasks or bots…';
    input.setAttribute('data-ov-search', '1');
    if (input !== document.activeElement) { input.value = overview.q; }
    overview.input = input;
    board.appendChild(input);
    overview.results = el('div', 'results');
    board.appendChild(overview.results);
    if (overview.q.trim()) { renderSearchResults(o); return true; }
    board.appendChild(summaryStrip(o.summary));
    board.appendChild(el('h2', 'ov-h', 'Needs you right now'));
    if (o.attention.length === 0) {
      var empty = el('div', 'attn-empty');
      empty.setAttribute('data-needs-you-empty', '1');
      empty.appendChild(el('span', 'ok-mark', '✓'));
      var t = el('span', 'attn-body');
      t.appendChild(el('span', 'attn-title', 'Nothing needs your answer'));
      t.appendChild(el('span', 'attn-meta', 'Questions and approvals will appear here.'));
      empty.appendChild(t);
      board.appendChild(empty);
    } else {
      o.attention.forEach(function (item) { board.appendChild(attentionItem(item)); });
    }
    o.check.forEach(function (item) { board.appendChild(attentionItem(item)); });
    if (o.active.length > 0) {
      var h = el('h2', 'ov-h', 'Active bots ');
      h.appendChild(el('span', 'count', o.active.length));
      board.appendChild(h);
      o.active.forEach(function (bot) { board.appendChild(activeCard(bot)); });
    }
    if (o.others.length > 0) {
      var h2 = el('h2', 'ov-h', (o.active.length > 0 ? 'Other bots ' : 'Bots '));
      h2.appendChild(el('span', 'count', o.others.length));
      board.appendChild(h2);
      o.others.forEach(function (bot) { board.appendChild(tile(bot)); });
    }
    return true;
  }

  function overviewClick(target) {
    if (target.hasAttribute('data-ov-back')) { overview.focus = null; render(); window.scrollTo(0, 0); return true; }
    if (target.hasAttribute('data-ov-lane')) { overview.focus = target.getAttribute('data-ov-lane'); render(); window.scrollTo(0, 0); return true; }
    if (target.hasAttribute('data-ov-sessions')) {
      var id = target.getAttribute('data-ov-sessions');
      overview.sessions[id] = !overview.sessions[id];
      render();
      return true;
    }
    if (target.hasAttribute('data-ov-card')) {
      var key = target.getAttribute('data-ov-card');
      state.open[key] = !state.open[key];
      render();
      return true;
    }
    return false;
  }
  board.addEventListener('input', function (event) {
    if (event.target && event.target.hasAttribute && event.target.hasAttribute('data-ov-search')) {
      overview.q = event.target.value;
      if (overview.q.trim()) {
        var o = state.view && overviewOf(state.view);
        // Keep the input (and its focus): drop the rest of the overview, show the results.
        var node = overview.input.nextSibling;
        while (node && node !== overview.results) { var next = node.nextSibling; board.removeChild(node); node = next; }
        while (overview.results && overview.results.nextSibling) { board.removeChild(overview.results.nextSibling); }
        if (o) { renderSearchResults(o); }
      } else {
        render();
      }
    }
  });
`
