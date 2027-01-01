/**
 * The phone board's History view (docs/borca-task-store.md, "Board"), inserted into the client
 * IIFE of web-board-client.ts, where el(), pad(), board, selection() and sections() live. Done
 * and cancelled store tasks of one project come from GET /api/history (read-only). The search box
 * and the list are kept as nodes of their own, so typing keeps focus while the board updates.
 *
 * Kept as a raw string like the rest of the client: no backticks or dollar-brace sequences.
 */
export const WEB_BOARD_CLIENT_HISTORY = String.raw`
  var history = { on: false, project: null, q: '', items: null, error: null, input: null, list: null, timer: null, seq: 0 };
  function historyAvailable(projectId) {
    var list = sections();
    for (var i = 0; i < list.length; i += 1) { if (list[i].id === projectId) { return !!list[i].store; } }
    return false;
  }
  function historyShown() { return state.mode === 'bots' && history.on && historyAvailable(selection()); }
  function dateText(ms) {
    if (!ms) { return ''; }
    var d = new Date(ms);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function loadHistory() {
    var seq = (history.seq += 1);
    var url = '/api/history?project=' + encodeURIComponent(history.project) + '&q=' + encodeURIComponent(history.q);
    fetch(url, { credentials: 'same-origin', cache: 'no-store' })
      .then(function (res) {
        if (res.status === 401) { throw new Error('Signed out: open the board link with its token again.'); }
        return res.json();
      })
      .then(function (body) {
        if (seq !== history.seq) { return; }
        if (!body.ok) { throw new Error(body.error || 'Could not load history'); }
        history.items = body.entries;
        history.error = null;
        renderHistoryList();
      })
      .catch(function (error) {
        if (seq !== history.seq) { return; }
        history.error = error.message || String(error);
        renderHistoryList();
      });
  }
  function renderHistoryList() {
    var list = history.list;
    if (!list) { return; }
    list.textContent = '';
    if (history.error) { list.appendChild(el('div', 'err', history.error)); return; }
    if (!history.items) { list.appendChild(el('p', 'empty', 'Loading…')); return; }
    if (history.items.length === 0) {
      list.appendChild(el('p', 'empty', history.q ? 'No finished task matches.' : 'No finished tasks yet.'));
      return;
    }
    history.items.forEach(function (e) {
      var item = el('div', 'card compact history-item');
      item.setAttribute('data-history-id', e.id);
      var row = el('div', 'row');
      row.appendChild(el('span', 'chip', e.id));
      row.appendChild(el('span', 'title', e.title));
      row.appendChild(el('span', 'chip', e.state === 'cancelled' ? 'Cancelled' : 'Done'));
      item.appendChild(row);
      var meta = '@' + e.ownerBot;
      if (e.closedAt) { meta += ' · ' + dateText(e.closedAt); }
      if (e.importedFrom && e.importedFrom !== e.id) { meta += ' · was ' + e.importedFrom; }
      if (e.prs && e.prs.length) { meta += ' · ' + e.prs.length + ' PR'; }
      item.appendChild(el('div', 'meta', meta));
      if (e.summary) { item.appendChild(el('div', 'activity', e.summary)); }
      list.appendChild(item);
    });
  }
  function renderHistory() {
    if (!history.input) {
      history.input = document.createElement('input');
      history.input.type = 'search';
      history.input.className = 'search';
      history.input.placeholder = 'Search id, old Linear key, title, bot';
      history.input.setAttribute('aria-label', 'Search history');
      history.input.addEventListener('input', function () {
        history.q = history.input.value;
        clearTimeout(history.timer);
        history.timer = setTimeout(loadHistory, 250);
      });
      history.list = el('div', 'history');
    }
    if (history.project !== selection()) {
      history.project = selection();
      history.items = null;
      history.q = '';
      history.input.value = '';
      loadHistory();
    }
    board.appendChild(history.input);
    board.appendChild(history.list);
    renderHistoryList();
  }
`
