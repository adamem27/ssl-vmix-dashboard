'use strict';
// The fans' site: everything on it comes from /api/public/site (read again every few seconds) and /api/public/teams/:code.
{
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const dur = (s) => { const a = Math.max(0, Math.round(s)), h = Math.floor(a / 3600), m = Math.floor(a / 60) % 60; return (h ? `${h}:${pad(m)}` : m) + ':' + pad(a % 60); };
  const img = (u, w) => (u ? `${u}?w=${w}` : '');
  const color = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? c : '#0a2254');
  const grad = (t) => { const c = (t?.colors ?? []).map(color); return c.length > 1 ? `linear-gradient(100deg,${c.join(',')})` : c[0] ?? '#0a2254'; };
  const flag = (t, w = 96) => (t?.flag ? `<img class="flag" src="${esc(img(t.flag, w))}" alt="">` : '<span class="flag"></span>');
  const size = (n) => (n.length > 12 ? 'l' : n.length > 7 ? 'm' : '');
  // "1/32 Finals (19–22 Nov)" → the name and its dates
  const split = (n) => { const m = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(n); return m ? [m[1], m[2]] : [n, '']; };
  const groupName = (g) => (/^(?:QS|Q|R\d+|EF|QF|SF|GR|G)\s*([A-Z])$/i.exec(g.trim()) ? `Group ${g.trim().slice(-1).toUpperCase()}` : g);

  let D = null, key = '', offset = 0, stage = null, query = '', team = null;
  const T = (id) => D.byId.get(id);

  function prepare(d) {
    d.byId = new Map(d.teams.map((t) => [t.id, t]));
    d.races = d.stages.flatMap((s) => s.groups.flatMap((g) => g.races.map((r) => ({ ...r, stage: s, group: g })))).concat(d.otherRaces.map((r) => ({ ...r, stage: null, group: null })));
    d.live = d.races.filter((r) => r.state === 'live' && r.startAt).sort((a, b) => a.startAt - b.startAt);
    d.done = d.races.filter((r) => r.state === 'replay').sort((a, b) => (b.startAt ?? 0) - (a.startAt ?? 0));
    d.next = d.races.filter((r) => r.state === 'upcoming' && r.startAt > d.now).sort((a, b) => a.startAt - b.startAt);
    return d;
  }
  const label = (r) => (r.group ? `${groupName(r.group.name)}, race ${r.no}` : r.name);
  const when = (t) => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: D.event.timezone }).format(t);
  const player = (r) => `/player.html?race=${r.id}`;
  const ranked = (r) => r.order.filter((o) => o.rank).sort((a, b) => a.rank - b.rank);

  function strip() {
    const list = [...D.live, ...D.next.slice(0, 4), ...D.done].slice(0, 24);
    return list.map((r) => `<a href="${player(r)}"><h3><b>${esc(r.group ? groupName(r.group.name) + ' R' + r.no : r.name)}</b>${r.state === 'live' ? '<i class="is-live">Live</i>' : `<span>${esc(r.stage ? split(r.stage.name)[0] : '')}</span>`}</h3><ul>${
      (r.order.length ? [...ranked(r), ...r.order.filter((o) => !o.rank)] : (r.group?.teams ?? []).map((teamId) => ({ teamId }))).slice(0, 4).map((o) => `<li class="${o.rank === 1 ? 'w' : ''}">${flag(T(o.teamId))}<span>${esc(T(o.teamId)?.code)}</span><span>${o.status ? esc(o.status) : o.timeS ? dur(o.timeS) : o.rank > 1 && o.gapS != null ? '+' + dur(o.gapS) : ''}</span></li>`).join('')}</ul></a>`).join('');
  }

  const bars = (r) => {
    const list = [...ranked(r), ...r.order.filter((o) => !o.rank)], lead = list[0]?.timeS;
    return `<div class="board">${list.map((o, i) => { const t = T(o.teamId); return `<a class="bar nation" href="/live/team/${esc(t?.code)}" data-l style="--c:${grad(t)};--i:${i}"><span class="rk">${o.rank ?? '–'}</span><span class="fl">${flag(t, 240)}</span><span class="nm"><span>${esc(t?.name)}</span></span><span class="tm">${o.status ? esc(o.status) : !o.timeS ? (o.rank === 1 ? 'Leader' : o.gapS != null ? '+' + dur(o.gapS) : '') : i && lead ? '+' + dur(o.timeS - lead) : dur(o.timeS)}</span></a>`; }).join('')}</div>`;
  };

  function hero() {
    const lv = D.live[0], nx = D.next[0], dn = D.done.find((r) => r.order.length) ?? null;
    if (lv) {
      const lead = T(ranked(lv)[0]?.teamId), name = lead?.name ?? groupName(lv.group?.name ?? lv.name), before = lv.startAt > Date.now() + offset;
      return `<section class="hero"><div class="ph"></div><p class="kick"><span class="is-live"><i class="live-dot"></i>Live</span>${esc(label(lv))}<span class="clock" data-start="${lv.startAt}"></span></p><h1 class="wide ${size(name)}">${esc(name)}</h1><p class="kick" style="margin-bottom:24px">${before ? 'Boats are on the start area' : lead ? (lv.order.some((o) => o.rank === 1 && o.timeS) ? 'wins the race' : 'is leading') : 'is racing'}</p><a class="cta hot" href="${player(lv)}">Follow the race</a>${bars(lv)}</section>`;
    }
    if (nx && (!dn || nx.startAt - D.now < 36 * 3600e3)) {
      const name = groupName(nx.group?.name ?? nx.name);
      return `<section class="hero"><div class="ph"></div><p class="kick">Next race, ${esc(when(nx.startAt))}</p><h1 class="wide ${size(name)}">${esc(name)}</h1><p class="kick clock" data-start="${nx.startAt}" style="margin-bottom:28px"></p>${bars({ order: (nx.group?.teams ?? []).map((teamId) => ({ teamId })) })}</section>`;
    }
    if (dn) {
      const w = T(ranked(dn)[0]?.teamId), last = dn.stage && dn.stage.id === D.stages.at(-1)?.id;
      const what = dn.group ? (last ? `Winner of the ${/final/i.test(dn.group.name) ? dn.group.name : split(dn.stage.name)[0]}` : `Winner, ${split(dn.stage.name)[0]}, ${label(dn)}`) : `Winner, ${dn.name}`;
      return `<section class="hero"><div class="ph"></div><p class="kick">${esc(what)}</p><h1 class="wide ${size(w?.name ?? '')}">${esc(w?.name ?? dn.name)}</h1><a class="cta" href="${player(dn)}">Watch the replay</a>${bars(dn)}</section>`;
    }
    return `<section class="hero"><div class="ph"></div><h1 class="wide l">${esc(D.event.name)}</h1><p class="kick" style="margin-bottom:48px">The first races appear here as soon as they are on the schedule.</p></section>`;
  }

  function groupCard(g) {
    const races = g.races.filter((r) => r.state !== 'cancelled'), pos = (r, id) => r.order.find((o) => o.teamId === id);
    let ids = g.standings ? g.standings.map((x) => x.teamId) : g.teams.slice();
    if (!g.standings) { const sum = (id) => races.reduce((s, r) => s + (r.order.length ? pos(r, id)?.rank ?? r.order.length + 1 : 0), 0); ids.sort((a, b) => sum(a) - sum(b)); }
    if (!ids.length && !races.length) return '';
    const pts = g.standings && new Map(g.standings.map((x) => [x.teamId, x.points]));
    return `<section class="grp"><h3 class="wide">${esc(groupName(g.name))}</h3><table><thead><tr><th>${races.length ? 'Finishing places' : ''}</th>${races.map((r) => `<th><a class="${r.state === 'live' ? 'is-live' : ''}" href="${player(r)}" title="${r.state === 'live' ? 'Live' : r.state === 'replay' ? 'Replay' : 'Upcoming'}">R${r.no}</a></th>`).join('')}${pts ? '<th>Points</th>' : ''}</tr></thead><tbody>${
      ids.map((id, i) => { const t = T(id); return `<tr><td class="t"><a class="nation" style="--c:${grad(t)}" href="/live/team/${esc(t?.code)}" data-l>${pts ? `<b>${i + 1}</b>` : ''}${flag(t)}<span>${esc(t?.name)}</span></a></td>${races.map((r) => { const o = pos(r, id); return o?.status ? `<td class="s">${esc(o.status)}</td>` : `<td class="${o?.rank === 1 ? 'w' : ''}">${o?.rank ?? ''}</td>`; }).join('')}${pts ? `<td class="p">${esc(pts.get(id) || '')}</td>` : ''}</tr>`; }).join('')}</tbody></table></section>`;
  }
  function results() {
    const has = D.stages.filter((s) => s.groups.some((g) => g.races.length || g.teams.length));
    const cur = has.find((s) => s.id === stage) ?? has.find((s) => s.groups.some((g) => g.races.some((r) => r.state === 'live'))) ?? has.slice().reverse().find((s) => s.groups.some((g) => g.races.some((r) => r.state === 'replay'))) ?? has[0];
    if (!cur) return '<p class="none">Groups and results appear here once the draw is made.</p>';
    return `<div class="stages">${has.map((s) => { const [n, d] = split(s.name); return `<button data-stage="${esc(s.id)}" class="${s === cur ? 'on' : ''}">${esc(n)}<small>${esc(d) || '&nbsp;'}</small></button>`; }).join('')}</div><div class="groups">${cur.groups.map(groupCard).join('')}</div>`;
  }

  const wall = (list) => `<div class="wall">${list.map((t) => `<a href="/live/team/${esc(t.code)}" data-l><span class="pic">${t.emblem ? `<img class="em" loading="lazy" src="${esc(img(t.emblem, 480))}" alt="">` : flag(t, 240)}</span><b class="nation" style="--c:${grad(t)}">${esc(t.name)}</b></a>`).join('')}</div>`;

  function home() {
    const final = D.stages.at(-1), ids = [...new Set((final?.groups ?? []).flatMap((g) => g.teams))];
    return hero()
      + `<section class="band"><div class="hd"><h2 class="wide">Results</h2><a class="more" href="/live/results" data-l>All stages and groups</a></div>${results()}</section>`
      + (ids.length > 3 ? `<section class="band last eight"><div class="hd"><h2 class="wide">The finalists</h2></div>${wall(ids.map(T).filter(Boolean))}</section>` : '')
      + `<section class="crew"><h2 class="wide">One country. One national team.</h2><a class="cta" href="/live/teams" data-l>Meet all ${D.teams.length} teams</a></section>`;
  }
  function teams() {
    const q = query.trim().toLowerCase(), list = D.teams.filter((t) => !q || `${t.name} ${t.code} ${t.nickname}`.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
    return `<section class="page"><div class="hd"><h1 class="wide">Teams</h1><input id="q" type="search" placeholder="Find a country" aria-label="Find a country" value="${esc(query)}"></div>${list.length ? wall(list) : '<p class="none">No team has that name. Try the country in English or its three-letter code.</p>'}</section>`;
  }
  function teamPage(code) {
    const t = D.teams.find((x) => x.code === code);
    if (!t) return `<section class="page"><h1 class="wide">Team not found</h1><p class="none"><a href="/live/teams" data-l><b>See all teams</b></a></p></section>`;
    const runs = [...D.live, ...D.done].map((r) => ({ r, o: r.order.find((x) => x.teamId === t.id) })).filter((x) => x.o);
    const wins = runs.filter((x) => x.r.state === 'replay' && x.o.rank === 1).length;
    if (team?.code !== code) { team = { code, crew: null }; fetch(`/api/public/teams/${encodeURIComponent(code)}`).then((x) => x.json()).then((x) => { if (team.code === code) { team.crew = x.crew ?? []; draw(); } }).catch(() => {}); }
    const crew = team.crew;
    return `<section class="team nation" style="--c:${grad(t)}"><div><p class="sub">${esc(t.nickname || t.code)}</p><h1 class="wide ${size(t.name)}">${esc(t.name)}</h1><dl>${t.ranking ? `<div><dt>World ranking</dt><dd>${esc(t.ranking)}</dd></div>` : ''}<div><dt>Races</dt><dd>${runs.length}</dd></div><div><dt>Wins</dt><dd>${wins}</dd></div></dl></div>${t.emblemOnColour ? `<img class="em" src="${esc(img(t.emblemOnColour, 480))}" alt="Emblem of ${esc(t.name)}">` : ''}</section>`
      + (runs.length ? `<section class="band"><div class="hd"><h2 class="wide">Races</h2></div><ul class="runs">${runs.map(({ r, o }) => `<li class="${o.rank === 1 ? 'w' : ''}"><a href="${player(r)}"><i>${o.rank ?? '–'}</i><span>${esc(r.stage ? split(r.stage.name)[0] : r.name)}<small>${esc(label(r))}</small></span><span>${o.status ? esc(o.status) : o.timeS ? dur(o.timeS) : ''}</span></a></li>`).join('')}</ul></section>` : '')
      + (crew?.length ? `<section class="band" style="padding-top:0"><div class="hd"><h2 class="wide">Squad</h2></div><ul class="squad">${crew.map((c) => `<li>${c.photo ? `<img class="ph" loading="lazy" src="${esc(img(c.photo, 480))}" alt="">` : c.number ? `<i class="n" style="font-style:normal">${esc(c.number)}</i>` : ''}<span>${esc(c.first)}</span><b>${esc(c.last)}</b><span>${esc([c.position, c.captain ? 'Captain' : ''].filter(Boolean).join(', '))}&nbsp;</span></li>`).join('')}</ul></section>` : '');
  }

  let shown = '', shownStrip = '';
  function draw() {
    if (!D) return;
    const [, page = '', arg = ''] = location.pathname.split('/').slice(1);
    const html = page === 'results' ? `<section class="page"><div class="hd"><h1 class="wide">Results</h1></div>${results()}</section>` : page === 'teams' ? teams() : page === 'team' ? teamPage(decodeURIComponent(arg).toUpperCase()) : home();
    if (html !== shown) {
      const st = $('.stages')?.scrollLeft ?? 0, typing = document.activeElement?.id === 'q', again = shown && $('.board');
      shown = html; $('#app').innerHTML = html;
      if (again) document.querySelectorAll('.bar').forEach((b) => { b.style.animation = 'none'; }); // rows slide in once, not on every update
      if ($('.stages')) $('.stages').scrollLeft = st;
      if (typing) { const q = $('#q'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
    }
    const s = strip(); if (s !== shownStrip) { shownStrip = s; $('#strip').innerHTML = s; }
    document.querySelectorAll('#top nav a').forEach((a) => a.classList.toggle('on', location.pathname === a.getAttribute('href') || (page === 'team' && a.getAttribute('href') === '/live/teams')));
    const w = $('#watch'), r = D.live[0] ?? D.done[0];
    w.hidden = !r; if (r) { w.href = player(r); w.textContent = D.live[0] ? 'Watch live' : innerWidth < 760 ? 'Replay' : 'Watch replay'; w.classList.toggle('hot', !!D.live[0]); }
    document.title = page === 'team' ? `${D.teams.find((x) => x.code === decodeURIComponent(arg).toUpperCase())?.name ?? 'Team'}, ${D.event.name}` : D.event.name;
    tick();
  }
  function tick() { document.querySelectorAll('[data-start]').forEach((e) => { const s = (Date.now() + offset - Number(e.dataset.start)) / 1000; e.textContent = s < 0 ? (s < -86400 ? `in ${Math.ceil(-s / 86400)} days` : `Start in ${dur(-s)}`) : dur(s); }); }
  async function load() {
    try {
      const r = await fetch('/api/public/site'); if (!r.ok) throw new Error(String(r.status));
      const d = await r.json(); offset = d.now - Date.now();
      const { now, ...rest } = d, k = JSON.stringify(rest);
      if (k !== key) { key = k; D = prepare(d); draw(); }
      setTimeout(load, d.pending ? 1500 + 4000 * 0.7 : D.live.length ? 5000 : 15000);
    } catch { if (!D) $('#app .wait p').textContent = 'The results are not answering. Trying again.'; setTimeout(load, 5000); }
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-stage]'); if (b) { stage = b.dataset.stage; draw(); return; }
    const a = e.target.closest('a[data-l]'); if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    e.preventDefault(); if (a.href !== location.href) history.pushState(null, '', a.href); shown = ''; draw(); scrollTo(0, 0);
  });
  document.addEventListener('input', (e) => { if (e.target.id === 'q') { query = e.target.value; draw(); } });
  addEventListener('popstate', () => { shown = ''; draw(); });
  setInterval(tick, 1000);
  load();
}
