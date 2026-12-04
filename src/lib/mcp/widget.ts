/**
 * The mentor-card view the MCP server shows inside the chat (MCP Apps,
 * `ui://` resource rendered by the host in a sandboxed iframe).
 *
 * Self-contained on purpose: no scripts or styles from anywhere, so the only
 * external origin the view needs is the photo CDN. It speaks the MCP Apps
 * postMessage protocol (ui/initialize, ui/notifications/tool-result,
 * ui/open-link, ui/notifications/size-changed) and also reads
 * `window.openai.toolOutput`, so it renders in hosts that implement only one
 * of the two.
 *
 * The tool result's structuredContent is the only input. Text written by
 * mentors is inserted with textContent, never as HTML.
 */

export const WIDGET_URI = 'ui://getmentor/mentor-cards-v1.html'
export const WIDGET_MIME_TYPE = 'text/html;profile=mcp-app'

const STYLES = `
:root {
  color-scheme: light dark;
  --bg: transparent;
  --card: #ffffff;
  --text: #111827;
  --muted: #6b7280;
  --border: #e5e7eb;
  --chip: #f3f4f6;
  --accent: #2563eb;
  --accent-text: #ffffff;
  --radius: 14px;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
}
[data-theme="dark"] {
  --card: #1f2937;
  --text: #f9fafb;
  --muted: #9ca3af;
  --border: #374151;
  --chip: #374151;
  --accent: #3b82f6;
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: var(--bg); color: var(--text); }
.wrap { padding: 4px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 12px; }
.card { background: var(--card); border: 1px solid var(--border); border-radius: var(--radius);
  overflow: hidden; display: flex; flex-direction: column; min-width: 0; }
.photo { width: 100%; aspect-ratio: 3 / 2; object-fit: cover; object-position: center 25%;
  background: var(--chip); display: block; }
.photo-fallback { width: 100%; aspect-ratio: 3 / 2; background: var(--chip); display: flex;
  align-items: center; justify-content: center; font-size: 40px; color: var(--muted); }
.body { padding: 12px 14px 14px; display: flex; flex-direction: column; gap: 6px; flex: 1; }
.name { font-size: 16px; font-weight: 650; margin: 0; line-height: 1.25; }
.job { font-size: 13px; color: var(--muted); margin: 0; line-height: 1.35; }
.meta { display: flex; flex-wrap: wrap; gap: 6px 12px; font-size: 13px; margin-top: 2px; }
.meta b { font-weight: 600; }
.badge { display: inline-block; font-size: 11px; font-weight: 600; padding: 2px 7px; border-radius: 999px;
  background: #dcfce7; color: #166534; vertical-align: middle; margin-left: 6px; }
.tags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 2px; }
.tag { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: var(--chip); color: var(--text); }
.text { font-size: 13px; line-height: 1.45; white-space: pre-line; margin: 4px 0 0; }
.section-title { font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted);
  margin: 10px 0 0; font-weight: 600; }
.actions { display: flex; gap: 8px; margin-top: auto; padding-top: 10px; }
.btn { flex: 1; text-align: center; font-size: 13px; font-weight: 600; padding: 8px 10px; border-radius: 10px;
  text-decoration: none; cursor: pointer; border: 1px solid var(--border); background: transparent; color: var(--text); }
.btn.primary { background: var(--accent); border-color: var(--accent); color: var(--accent-text); }
.footer { display: flex; justify-content: space-between; align-items: center; font-size: 12px;
  color: var(--muted); margin-top: 10px; gap: 8px; }
.footer a { color: var(--accent); text-decoration: none; cursor: pointer; }
.empty { font-size: 14px; color: var(--muted); padding: 12px 4px; }
.profile { max-width: 640px; }
.profile .body { padding: 14px 16px 16px; }
.profile .head { display: flex; gap: 14px; align-items: center; }
.profile .head .photo, .profile .head .photo-fallback { width: 88px; height: 88px; aspect-ratio: 1 / 1;
  border-radius: 50%; flex: none; font-size: 32px; }
.profile .head-text { min-width: 0; display: flex; flex-direction: column; gap: 4px; }
`

const SCRIPT = `
(function () {
  var I18N = {
    en: {
      years: 'yrs experience', sessions: function (n) { return n + (n === 1 ? ' session' : ' sessions'); }, free: 'Free', negotiable: 'Price negotiable',
      perSession: '/ session', isNew: 'New', profile: 'Profile', request: 'Request a session',
      about: 'About', helpWith: 'Can help with', skills: 'Skills', more: 'See all on GetMentor',
      found: function (shown, total) { return 'Showing ' + shown + ' of ' + total; },
      empty: 'No mentors match these filters. Try fewer filters or other keywords.',
      loading: 'Loading mentors…'
    },
    ru: {
      years: 'лет опыта', sessions: function (n) { return 'Сессий: ' + n; }, free: 'Бесплатно', negotiable: 'Цена по договорённости',
      perSession: '/ сессия', isNew: 'Новый', profile: 'Профиль', request: 'Оставить заявку',
      about: 'О себе', helpWith: 'С чем может помочь', skills: 'Навыки', more: 'Все менторы на GetMentor',
      found: function (shown, total) { return 'Показано ' + shown + ' из ' + total; },
      empty: 'Нет менторов по этим фильтрам. Попробуйте убрать фильтры или изменить запрос.',
      loading: 'Загружаем менторов…'
    }
  };
  var t = I18N.en;
  var root = document.getElementById('root');
  var nextId = 1;
  var pending = {};
  var rendered = false;

  function setLocale(locale) {
    t = (locale && String(locale).toLowerCase().indexOf('ru') === 0) ? I18N.ru : I18N.en;
  }
  function setTheme(theme) {
    if (theme === 'dark' || theme === 'light') document.documentElement.setAttribute('data-theme', theme);
  }

  function post(msg) { try { window.parent.postMessage(msg, '*'); } catch (e) {} }
  function request(method, params) {
    var id = nextId++;
    post({ jsonrpc: '2.0', id: id, method: method, params: params || {} });
    return new Promise(function (resolve) { pending[id] = resolve; setTimeout(function () {
      if (pending[id]) { delete pending[id]; resolve(null); } }, 4000); });
  }
  function notify(method, params) { post({ jsonrpc: '2.0', method: method, params: params || {} }); }

  function openLink(url) {
    if (window.openai && typeof window.openai.openExternal === 'function') {
      try { window.openai.openExternal({ href: url }); return; } catch (e) {}
    }
    request('ui/open-link', { url: url }).then(function (res) {
      if (!res || res.isError) { try { window.open(url, '_blank', 'noopener'); } catch (e) {} }
    });
  }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function link(cls, text, url) {
    var a = el('a', cls, text);
    a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.addEventListener('click', function (ev) { ev.preventDefault(); openLink(url); });
    return a;
  }
  function priceText(m) {
    if (m.price_type === 'free') return t.free;
    if (m.price_type === 'fixed' && m.price_rub !== null) return m.price_rub.toLocaleString('ru-RU') + ' ₽ ' + t.perSession;
    return t.negotiable;
  }

  function card(m, full) {
    var c = el('div', 'card' + (full ? ' profile' : ''));
    var b = el('div', 'body');
    var photoParent = c;
    var head = b;
    if (full) {
      var row = el('div', 'head');
      head = el('div', 'head-text');
      photoParent = row;
      b.appendChild(row);
    }
    if (m.photo_url) {
      var img = el('img', 'photo');
      img.alt = m.name || ''; img.loading = 'lazy'; img.src = m.photo_url;
      img.onerror = function () { photoParent.replaceChild(el('div', 'photo-fallback', (m.name || '?').charAt(0)), img); };
      photoParent.appendChild(img);
    } else {
      photoParent.appendChild(el('div', 'photo-fallback', (m.name || '?').charAt(0)));
    }
    if (full) photoParent.appendChild(head);
    var name = el('h3', 'name', m.name);
    if (m.is_new) name.appendChild(el('span', 'badge', t.isNew));
    head.appendChild(name);
    head.appendChild(el('p', 'job', [m.job, m.workplace].filter(Boolean).join(' · ')));
    var meta = el('div', 'meta');
    var price = el('span'); price.appendChild(el('b', null, priceText(m))); meta.appendChild(price);
    if (m.experience_years) meta.appendChild(el('span', null, m.experience_years + ' ' + t.years));
    meta.appendChild(el('span', null, t.sessions(m.sessions_count || 0)));
    head.appendChild(meta);
    if (m.tags && m.tags.length) {
      var tags = el('div', 'tags');
      m.tags.slice(0, full ? 30 : 5).forEach(function (tg) { tags.appendChild(el('span', 'tag', tg)); });
      b.appendChild(tags);
    }
    if (full) {
      if (m.help_with) { b.appendChild(el('p', 'section-title', t.helpWith)); b.appendChild(el('p', 'text', m.help_with)); }
      if (m.about) { b.appendChild(el('p', 'section-title', t.about)); b.appendChild(el('p', 'text', m.about)); }
      if (m.skills) { b.appendChild(el('p', 'section-title', t.skills)); b.appendChild(el('p', 'text', m.skills)); }
    }
    var actions = el('div', 'actions');
    actions.appendChild(link('btn', t.profile, m.profile_url));
    actions.appendChild(link('btn primary', t.request, m.request_url));
    b.appendChild(actions);
    c.appendChild(b);
    return c;
  }

  function render(data) {
    if (!data || typeof data !== 'object') return;
    rendered = true;
    root.textContent = '';
    var wrap = el('div', 'wrap');
    if (data.mentor) {
      wrap.appendChild(card(data.mentor, true));
    } else if (Array.isArray(data.mentors)) {
      if (!data.mentors.length) {
        wrap.appendChild(el('div', 'empty', t.empty));
      } else {
        var grid = el('div', 'grid');
        data.mentors.forEach(function (m) { grid.appendChild(card(m, false)); });
        wrap.appendChild(grid);
      }
      if (data.catalog_url) {
        var footer = el('div', 'footer');
        footer.appendChild(el('span', null, typeof data.total === 'number' ? t.found(data.mentors.length, data.total) : ''));
        footer.appendChild(link(null, t.more + ' →', data.catalog_url));
        wrap.appendChild(footer);
      }
    } else {
      return;
    }
    root.appendChild(wrap);
    reportSize();
  }

  function reportSize() {
    var h = Math.ceil(document.documentElement.getBoundingClientRect().height);
    notify('ui/notifications/size-changed', { height: h });
    if (window.openai && typeof window.openai.notifyIntrinsicHeight === 'function') {
      try { window.openai.notifyIntrinsicHeight(h); } catch (e) {}
    }
  }

  function applyHostContext(ctx) {
    if (!ctx) return;
    if (ctx.locale) setLocale(ctx.locale);
    if (ctx.theme) setTheme(ctx.theme);
  }

  window.addEventListener('message', function (ev) {
    if (ev.source !== window.parent) return;
    var msg = ev.data;
    if (!msg || msg.jsonrpc !== '2.0') return;
    if (msg.id !== undefined && pending[msg.id]) {
      var resolve = pending[msg.id]; delete pending[msg.id];
      resolve(msg.error ? null : (msg.result || {}));
      return;
    }
    if (msg.method === 'ui/notifications/tool-result') {
      render(msg.params && msg.params.structuredContent);
    } else if (msg.method === 'ui/notifications/host-context-changed') {
      applyHostContext(msg.params);
    } else if (msg.method === 'ui/resource-teardown' && msg.id !== undefined) {
      post({ jsonrpc: '2.0', id: msg.id, result: {} });
    }
  });

  // ChatGPT-style globals, when present.
  if (window.openai) {
    setLocale(window.openai.locale);
    setTheme(window.openai.theme);
    if (window.openai.toolOutput) render(window.openai.toolOutput);
    window.addEventListener('openai:set_globals', function (ev) {
      var g = ev && ev.detail && ev.detail.globals;
      if (!g) return;
      if (g.locale) setLocale(g.locale);
      if (g.theme) setTheme(g.theme);
      if (g.toolOutput) render(g.toolOutput);
    });
  } else {
    setLocale(navigator.language);
  }
  if (window.matchMedia && !document.documentElement.getAttribute('data-theme')) {
    setTheme(window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  }

  request('ui/initialize', {
    appInfo: { name: 'getmentor-mentor-cards', version: '1.0.0' },
    appCapabilities: {},
    protocolVersion: '2026-01-26'
  }).then(function (res) {
    if (res) {
      applyHostContext(res.hostContext);
      notify('ui/notifications/initialized', {});
    }
    if (!rendered) { root.textContent = ''; root.appendChild(el('div', 'empty', t.loading)); reportSize(); }
  });

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(function () { reportSize(); }).observe(document.body);
  }
})();
`

export function widgetHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>GetMentor mentors</title>
<style>${STYLES}</style>
</head>
<body>
<div id="root"></div>
<script>${SCRIPT}</script>
</body>
</html>`
}
