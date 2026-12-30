(() => {
  const cfg = window.CDL_LAB || { apiBase: '' };
  const $ = (id) => document.getElementById(id);

  const el = {
    nRunning: $('nRunning'),
    nTotal: $('nTotal'),
    uptimePill: $('uptimePill'),
    autoRefresh: $('autoRefresh'),
    btnRefresh: $('btnRefresh'),
    filter: $('filter'),
    jobList: $('jobList'),
    listEmpty: $('listEmpty'),
    viewTitle: $('viewTitle'),
    viewMeta: $('viewMeta'),
    tailN: $('tailN'),
    follow: $('follow'),
    btnClearView: $('btnClearView'),
    output: $('output'),
    viewHint: $('viewHint'),
    apiBaseLabel: $('apiBaseLabel'),
    connState: $('connState'),
  };

  el.apiBaseLabel.textContent = cfg.apiBase || '(не задан)';

  let selectedId = null;
  let logCursor = 0;
  let jobsCache = [];
  let pollTimer = null;

  async function publicGet(path) {
    const res = await fetch(`${cfg.apiBase}${path}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    let data = null;
    try { data = await res.json(); } catch { /* ignore */ }
    if (!res.ok) {
      const err = new Error(data?.error || res.statusText || String(res.status));
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function setConn(ok, msg) {
    el.connState.textContent = ok ? `· online${msg ? ' ' + msg : ''}` : `· offline${msg ? ': ' + msg : ''}`;
    el.connState.className = 'conn ' + (ok ? 'ok' : 'err');
  }

  function appendOut(text, cls = '') {
    if (text == null || text === '') return;
    const span = document.createElement('span');
    if (cls) span.className = cls;
    span.textContent = String(text).endsWith('\n') ? text : text + '\n';
    el.output.appendChild(span);
    if (el.follow.checked) el.output.scrollTop = el.output.scrollHeight;
  }

  function clearView() {
    el.output.textContent = '';
  }

  function renderList() {
    const f = el.filter.value;
    const filtered = jobsCache.filter((j) => f === 'all' || j.status === f);
    el.jobList.textContent = '';
    el.listEmpty.classList.toggle('hidden', filtered.length > 0);
    for (const j of filtered) {
      const li = document.createElement('li');
      if (j.job_id === selectedId) li.classList.add('active');
      const badge = document.createElement('span');
      badge.className = 'badge ' + (j.status === 'running' ? 'running' : j.status === 'exited' ? 'exited' : 'other');
      badge.textContent = j.status || '?';
      const id = document.createElement('div');
      id.className = 'id';
      id.textContent = j.name ? `${j.name}` : j.job_id;
      if (j.name) {
        id.title = j.job_id;
        const sub = document.createElement('div');
        sub.className = 'meta';
        sub.style.gridColumn = '2';
        sub.textContent = j.job_id;
        // append after meta below — store for later
        li._jobIdSub = sub;
      }
      const meta = document.createElement('div');
      meta.className = 'meta';
      const bits = [j.lang || '?', j.started_at ? j.started_at.replace('T', ' ').slice(0, 19) : ''];
      if (j.exit_code != null) bits.push('exit ' + j.exit_code);
      if (j.log_lines != null) bits.push(j.log_lines + ' lines');
      if (j.user_port) bits.push('port ' + j.user_port);
      meta.textContent = bits.filter(Boolean).join(' · ');
      li.append(badge, id, meta);
      if (li._jobIdSub) li.appendChild(li._jobIdSub);
      if (j.http_path && j.status === 'running') {
        const a = document.createElement('a');
        a.className = 'http-link';
        a.href = cfg.apiBase + j.http_path;
        a.target = '_blank';
        a.rel = 'noopener';
        a.textContent = 'открыть HTTP';
        a.addEventListener('click', (ev) => ev.stopPropagation());
        li.appendChild(a);
      }
      li.addEventListener('click', () => selectJob(j.job_id));
      el.jobList.appendChild(li);
    }
  }

  async function refreshStats() {
    try {
      const d = await publicGet('/v1/public/stats');
      el.nRunning.textContent = String(d.running ?? 0);
      el.nTotal.textContent = String(d.total ?? 0);
      el.uptimePill.textContent = d.uptime_s != null ? `uptime ${d.uptime_s}s` : 'uptime —';
      jobsCache = Array.isArray(d.jobs) ? d.jobs : [];
      // свежие сверху
      jobsCache.sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || '')));
      renderList();
      setConn(true, '');
      if (selectedId && !jobsCache.some((j) => j.job_id === selectedId)) {
        el.viewMeta.textContent = 'задание исчезло из памяти';
        el.viewMeta.className = 'status muted';
      }
    } catch (e) {
      setConn(false, e.message);
    }
  }

  async function pollLog(reset) {
    if (!selectedId) return;
    try {
      const tail = Number(el.tailN.value) || 0;
      let q = reset && tail > 0 ? `?since=0&tail=${tail}` : `?since=${logCursor}`;
      if (reset && !(tail > 0)) q = '?since=0';
      const d = await publicGet(`/v1/public/jobs/${encodeURIComponent(selectedId)}${q}`);
      if (reset) clearView();
      if (Array.isArray(d.log)) {
        for (const line of d.log) {
          appendOut(line.text || '', line.stream === 'stderr' ? 'stderr' : '');
          if (typeof line.i === 'number') logCursor = Math.max(logCursor, line.i + 1);
        }
      }
      if (typeof d.cursor === 'number') logCursor = Math.max(logCursor, d.cursor);
      const st = d.status || '—';
      el.viewMeta.textContent = `${st}` + (d.exit_code != null ? ` · exit ${d.exit_code}` : '') +
        (d.truncated_lines ? ` · truncated ${d.truncated_lines}` : '');
      el.viewMeta.className = 'status ' + (st === 'running' ? 'run' : d.exit_code === 0 ? 'ok' : st === 'exited' ? 'err' : 'muted');
      el.viewHint.classList.add('hidden');
      setConn(true, '');
    } catch (e) {
      appendOut(`[view] ${e.message}\n`, 'stderr');
      setConn(false, e.message);
    }
  }

  function selectJob(id) {
    selectedId = id;
    logCursor = 0;
    const j = jobsCache.find((x) => x.job_id === id);
    el.viewTitle.textContent = (j && j.name) ? j.name : id;
    el.viewMeta.textContent = 'загрузка…';
    el.viewMeta.className = 'status run';
    renderList();
    pollLog(true);
  }

  el.btnClearView.addEventListener('click', () => {
    clearView();
    logCursor = 0;
  });
  el.btnRefresh.addEventListener('click', () => {
    refreshStats();
    if (selectedId) pollLog(false);
  });
  el.filter.addEventListener('change', renderList);
  el.tailN.addEventListener('change', () => {
    if (selectedId) {
      logCursor = 0;
      pollLog(true);
    }
  });

  function tick() {
    if (!el.autoRefresh.checked) return;
    refreshStats();
    if (selectedId) pollLog(false);
  }

  function armPoll() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(tick, 1500);
  }

  el.autoRefresh.addEventListener('change', () => {
    if (el.autoRefresh.checked) tick();
  });

  refreshStats();
  armPoll();
})();
