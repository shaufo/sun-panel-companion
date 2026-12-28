/**
 * Sun-Panel 伴侣 — content script
 * 职责：
 *  1) 自动配对：在 Sun-Panel 页面上扫 localStorage 里的 OpenAPI token，交给后台校验并绑定
 *  2) token 读取：设置页「从已打开的面板页读取」时返回候选 token
 *  3) 卡片索引：面板页把页面上已有的卡片抓成 {title,url} 给后台，弥补 OpenAPI 没有列表接口
 *  4) 页面内收藏浮层
 */
(function () {
  'use strict';

  if (window.__SUN_PANEL_COMPANION__) return;
  window.__SUN_PANEL_COMPANION__ = true;

  const send = (msg) =>
    new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError) return resolve({ ok: false, error: chrome.runtime.lastError.message });
          resolve(res || { ok: false, error: 'empty response' });
        });
      } catch (err) {
        resolve({ ok: false, error: err.message });
      }
    });

  /* ------------------------------ token 读取 ------------------------------ */

  const TOKEN_RE = /^[a-z0-9]{24,64}$/i;
  /* 面板登录态可能是 JWT（含 . - _），比 OpenAPI token 宽松 */
  const LOOSE_RE = /^[A-Za-z0-9._~+/=-]{12,512}$/;
  const KEY_RE = /token|openapi|auth/i;

  function collectFrom(storage) {
    const out = [];
    let keys = [];
    try {
      keys = Object.keys(storage);
    } catch (err) {
      return out;
    }
    for (const key of keys) {
      let value = '';
      try {
        value = String(storage.getItem(key) || '');
      } catch (err) {
        continue;
      }
      if (!value) continue;
      if (TOKEN_RE.test(value)) {
        out.push(value);
        continue;
      }
      if (value.length > 4000) continue;
      if (!/^[{"[]/.test(value)) continue;
      // 结构化存储：递归找形似 token 的字符串
      let parsed;
      try {
        parsed = JSON.parse(value);
      } catch (err) {
        continue;
      }
      const walk = (node, depth) => {
        if (!node || depth > 4 || out.length > 24) return;
        if (typeof node === 'string') {
          if (TOKEN_RE.test(node)) out.push(node);
          return;
        }
        if (typeof node !== 'object') return;
        for (const key of Object.keys(node)) {
          if (KEY_RE.test(key) && typeof node[key] === 'string' && TOKEN_RE.test(node[key])) out.push(node[key]);
          walk(node[key], depth + 1);
        }
      };
      walk(parsed, 0);
    }
    return out;
  }

  function tokenCandidates() {
    const all = []
      .concat(collectFrom(window.localStorage))
      .concat(collectFrom(window.sessionStorage));
    const login = loginToken();
    if (login) all.unshift(login);
    return Array.from(new Set(all)).slice(0, 16);
  }

  /* 面板登录态（不是 OpenAPI token）：用来调 /api/openApi/getTokenStatusInfo、/api/file/uploadImg */
  function loginToken() {
    try {
      const sources = [window.localStorage.getItem('AUTH_TOKEN'), window.sessionStorage.getItem('AUTH_TOKEN')];
      for (const raw of sources) {
        if (!raw) continue;
        let parsed = raw;
        try {
          parsed = JSON.parse(raw);
        } catch (err) {
          parsed = raw;
        }
        const pick = (node, depth) => {
          if (!node || depth > 4) return '';
          if (typeof node === 'string') {
            const v = node.trim().replace(/^Bearer\s+/i, '');
            return LOOSE_RE.test(v) ? v : '';
          }
          if (typeof node !== 'object') return '';
          for (const key of ['token', 'accessToken', 'access_token', 'authToken']) {
            if (typeof node[key] === 'string') {
              const v = node[key].trim().replace(/^Bearer\s+/i, '');
              if (LOOSE_RE.test(v)) return v;
            }
          }
          for (const key of Object.keys(node)) {
            const hit = pick(node[key], depth + 1);
            if (hit) return hit;
          }
          return '';
        };
        const hit = pick(parsed, 0);
        if (hit) return hit;
      }
      return '';
    } catch (err) {
      return '';
    }
  }

  /* 兜底：面板把 token 藏在「显示」按钮后，脚本点一下读文本，再点回去收回 */
  async function tokenFromSettingsDom() {
    const bodyText = (document.body && (document.body.innerText || document.body.textContent)) || '';
    if (!/openapi/i.test(bodyText)) return '';
    const candidates = Array.from(document.querySelectorAll('button, [role="button"]')).filter((el) => {
      const t = (el.textContent || '').trim();
      return /^(显示|查看|show|reveal)$/i.test(t);
    });
    for (const btn of candidates) {
      let box = btn.parentElement;
      for (let i = 0; i < 4 && box; i++, box = box.parentElement) {
        const text = box.textContent || '';
        if (/token/i.test(text) && text.length < 400) break;
      }
      if (!box) continue;
      try {
        btn.click();
        await new Promise((r) => setTimeout(r, 180));
        // 逐个子节点取文本，避免把「Token」标签和值粘成一个长串
        const texts = [];
        box.querySelectorAll('*').forEach((el) => {
          if (!el.children.length) texts.push(el.textContent || '');
        });
        const found = texts
          .flatMap((t) => t.match(/[A-Za-z0-9._~+/=-]{16,256}/g) || [])
          .filter((s) => /[A-Za-z]/.test(s) && /\d/.test(s) && !/^[*]+$/.test(s) && !/^(token|openapi)$/i.test(s))
          .sort((a, b) => b.length - a.length);
        btn.click(); // 恢复隐藏
        if (found.length) return found[0];
      } catch (err) {
        /* 读不到就继续下一个 */
      }
    }
    return '';
  }

  /* 面板「设置 → OpenAPI」里的真实 token：登录态下可以直接读 */
  async function openApiFromPanel() {
    if (!looksLikePanel()) return { ok: false, error: 'not-panel' };
    const url = location.origin + '/api/openApi/getTokenStatusInfo';
    const values = authValues();
    const diag = {
      authToken: hasKey(window.localStorage, 'AUTH_TOKEN') ? 'localStorage' : hasKey(window.sessionStorage, 'AUTH_TOKEN') ? 'sessionStorage' : 'none',
      values: values.length,
      tried: []
    };

    // 面板内部接口认的是 token 头（实测 Authorization: Bearer 会被判「not logged in yet」）
    const attempts = [];
    for (const v of values.slice(0, 2)) {
      attempts.push({ label: 'token-header', headers: { token: v } });
      attempts.push({ label: 'bearer', headers: { Authorization: 'Bearer ' + v } });
    }
    attempts.push({ label: 'cookie', headers: {} });

    for (const attempt of attempts) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          credentials: 'include',
          headers: Object.assign({ 'Content-Type': 'application/json' }, attempt.headers),
          body: '{}'
        });
        let data = null;
        try {
          data = await res.json();
        } catch (err) {
          diag.tried.push(attempt.label + ':http' + res.status);
          continue;
        }
        if (data && data.code === 0 && data.data && data.data.token) {
          return {
            ok: true,
            token: data.data.token,
            enabled: Boolean(data.data.status),
            address: location.origin + '/openapi/v1',
            via: attempt.label
          };
        }
        const code = data && data.code !== undefined ? data.code : 'http' + res.status;
        diag.tried.push(attempt.label + ':' + code);
        if (res.status === 404) {
          diag.tried.push('route-missing');
          break;
        }
      } catch (err) {
        diag.tried.push(attempt.label + ':err');
      }
    }

    // 接口拿不到时，若用户正开着面板的 OpenAPI 设置页，就从页面「显示」后的明文里读
    const domToken = await tokenFromSettingsDom();
    if (domToken) {
      return {
        ok: true,
        token: domToken,
        enabled: true,
        address: location.origin + '/openapi/v1',
        via: 'settings-dom'
      };
    }
    return {
      ok: false,
      error: '读不到 OpenAPI token（登录态来源 ' + diag.authToken + '，尝试结果 ' + (diag.tried.join(' / ') || '无') + '）',
      diag
    };
  }

  function hasKey(storage, key) {
    try {
      return Boolean(storage && storage.getItem(key));
    } catch (err) {
      return false;
    }
  }

  /* 登录态可能是明文/JWT、也可能被 JSON 再包一层，全部摊平成候选 */
  function authValues() {
    const out = [];
    const push = (v) => {
      if (!v) return;
      let value = String(v).trim().replace(/^Bearer\s+/i, '');
      for (let i = 0; i < 3; i++) {
        if (!/^[{[]/.test(value)) break;
        try {
          const parsed = JSON.parse(value);
          value = typeof parsed === 'string' ? parsed.trim() : '';
        } catch (err) {
          break;
        }
        if (!value) break;
      }
      if (LOOSE_RE.test(value) && value.length >= 12) out.push(value);
    };
    const sources = [window.localStorage, window.sessionStorage];
    for (const storage of sources) {
      try {
        const raw = storage.getItem('AUTH_TOKEN');
        if (!raw) continue;
        push(raw);
        let parsed = null;
        try {
          parsed = JSON.parse(raw);
        } catch (err) {
          parsed = null;
        }
        if (parsed && typeof parsed === 'object') {
          const walk = (node, depth) => {
            if (!node || depth > 3) return;
            if (typeof node === 'string') {
              push(node);
              return;
            }
            if (typeof node !== 'object') return;
            for (const key of ['token', 'accessToken', 'access_token', 'authToken', 'value']) {
              if (typeof node[key] === 'string') push(node[key]);
            }
            for (const key of Object.keys(node)) {
              if (typeof node[key] === 'object') walk(node[key], depth + 1);
            }
          };
          walk(parsed, 0);
        }
      } catch (err) {
        /* 换下一个存储 */
      }
    }
    const login = loginToken();
    if (login) out.unshift(login);
    return Array.from(new Set(out)).slice(0, 6);
  }

  function looksLikePanel() {
    try {

      if (window.localStorage.getItem('AUTH_TOKEN')) return true;
      for (const key of Object.keys(window.localStorage)) {
        if (/openapi|sun-?panel|appSetting/i.test(key)) return true;
      }
    } catch (err) {
      return false;
    }
    return /sun-?panel/i.test(document.title || '');
  }

  /* ------------------------------- 自动配对 ------------------------------- */

  let pairTried = false;

  async function tryAutoPair() {
    if (pairTried) return;
    if (!looksLikePanel()) return;
    // 登录态顺手交给后台，收藏时就能把图标直接传进面板图库
    const login = loginToken();
    if (login) send({ type: 'loginToken', host: location.origin, token: login });
    const candidates = tokenCandidates();
    if (!candidates.length) return;
    pairTried = true;
    const res = await send({ type: 'autoPair', host: location.origin, candidates });
    if (res && res.ok && res.panel && !res.skipped) {
      showPairToast('已自动连接浏览器扩展 · 面板 v' + (res.panel.version || '?'));
    }
  }

  /* 面板页顶部浮一条提示，跟视频里「已自动连接」的反馈一致 */
  function showPairToast(text) {
    try {
      const host = document.createElement('div');
      host.style.all = 'initial';
      const shadow = host.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent =
        '.t{position:fixed;left:50%;top:18px;transform:translateX(-50%);z-index:2147483647;' +
        'display:flex;gap:8px;align-items:center;padding:9px 14px;border-radius:12px;' +
        'background:#1f2a30;color:#e6edf1;font:13px/1.5 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;' +
        'box-shadow:0 12px 30px rgba(0,0,0,.28)}' +
        '.d{width:7px;height:7px;border-radius:50%;background:#36AD6A;box-shadow:0 0 0 3px rgba(54,173,106,.22)}';
      const box = document.createElement('div');
      box.className = 't';
      const dot = document.createElement('span');
      dot.className = 'd';
      const label = document.createElement('span');
      label.textContent = text;
      box.appendChild(dot);
      box.appendChild(label);
      shadow.appendChild(style);
      shadow.appendChild(box);
      (document.body || document.documentElement).appendChild(host);
      setTimeout(() => host.remove(), 4200);
    } catch (err) {
      /* 提示失败不影响配对 */
    }
  }

  tryAutoPair();
  let ticks = 0;
  const timer = setInterval(() => {
    ticks += 1;
    tryAutoPair();
    if (pairTried || ticks > 12) clearInterval(timer);
  }, 2500);

  /* ------------------------------ 卡片索引 ------------------------------- */

  function panelCards() {
    const cards = [];
    const seen = new Set();
    const origin = location.origin;
    const nodes = document.querySelectorAll('a[href]');
    for (const node of nodes) {
      const href = node.getAttribute('href') || '';
      if (!href || href.startsWith('#') || /^(javascript|mailto|tel):/i.test(href)) continue;
      let abs;
      try {
        abs = new URL(href, location.href);
      } catch (err) {
        continue;
      }
      if (!/^https?:$/i.test(abs.protocol)) continue;
      if (abs.origin === origin) continue; // 面板自己的站内链接不算卡片
      const title = String(node.getAttribute('title') || node.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
      if (!title) continue;
      const key = abs.href;
      if (seen.has(key)) continue;
      seen.add(key);
      cards.push({ title, url: key });
      if (cards.length >= 300) break;
    }
    return cards;
  }

  /* -------------------------------- 浮层 UI ------------------------------- */

  let overlayRoot = null;
  let overlayHost = null;

  function pageIconUrl() {
    const list = pageIconCandidates();
    return list.length ? list[0].url : '';
  }

  /* 页面自己声明的所有图标，大的排前面，最后补一个 /favicon.ico */
  function pageIconCandidates() {
    const out = [];
    const seen = new Set();
    const links = Array.from(document.querySelectorAll('link[rel~="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"], link[rel="mask-icon"]'));
    for (const link of links) {
      const href = link.getAttribute('href');
      if (!href || /^data:/i.test(href)) continue;
      let abs;
      try {
        abs = new URL(href, location.href).href;
      } catch (err) {
        continue;
      }
      if (seen.has(abs)) continue;
      seen.add(abs);
      out.push({ url: abs, size: Number((link.getAttribute('sizes') || '').split('x')[0]) || 0, rel: link.getAttribute('rel') || '' });
    }
    out.sort((a, b) => b.size - a.size);
    try {
      const fallback = new URL('/favicon.ico', location.origin).href;
      if (!seen.has(fallback)) out.push({ url: fallback, size: 0, rel: 'favicon.ico' });
    } catch (err) {
      /* ignore */
    }
    return out.slice(0, 12);
  }

  function trimTitle(text) {
    return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 20);
  }

  function hostOf(url) {
    try {
      return new URL(url).hostname.replace(/^www\./i, '');
    } catch (err) {
      return '';
    }
  }

  function prefixOf(url) {
    return hostOf(url).split('.')[0] || '';
  }

  /* 标题去掉「- 站点名 / | 站点名」这类尾巴 */
  function cleanTitle(raw, url) {
    let text = String(raw || '').replace(/\s+/g, ' ').trim();
    for (const sep of [' - ', ' | ', ' — ', ' – ', ' · ', '_']) {
      const idx = text.lastIndexOf(sep);
      if (idx > 1 && text.length - idx <= 24) {
        text = text.slice(0, idx).trim();
        break;
      }
    }
    return trimTitle(text || prefixOf(url) || hostOf(url) || '未命名');
  }

  function rootUrl(url) {
    try {
      return new URL(url).origin + '/';
    } catch (err) {
      return url;
    }
  }

  function isDark() {
    const html = document.documentElement;
    if (html.classList.contains('dark') || html.classList.contains('theme-dark')) return true;
    if (document.body && document.body.classList.contains('dark')) return true;
    return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }

  function el(tag, props, children) {
    const node = document.createElement(tag);
    if (props) {
      for (const key of Object.keys(props)) {
        if (key === 'class') node.className = props[key];
        else if (key === 'text') node.textContent = props[key];
        else if (key.startsWith('on')) node.addEventListener(key.slice(2).toLowerCase(), props[key]);
        else if (props[key] !== undefined && props[key] !== null) node.setAttribute(key, props[key]);
      }
    }
    (children || []).forEach((child) => child && node.appendChild(child));
    return node;
  }

  function logoUrl() {
    try {
      return chrome.runtime.getURL('icons/icon48.png');
    } catch (err) {
      return '';
    }
  }

  function styleText(dark) {
    return `
      :host { all: initial; }
      .mask {
        position: fixed; inset: 0; background: rgba(8,14,18,${dark ? '.62' : '.42'});
        display: flex; align-items: flex-start; justify-content: center;
        padding: 8vh 16px 16px; z-index: 2147483647;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
        backdrop-filter: blur(2px);
      }
      .card {
        width: min(470px, 100%); border-radius: 18px; overflow: hidden;
        background: ${dark ? '#232a2e' : '#ffffff'};
        color: ${dark ? '#e6edf1' : '#1f2a30'};
        box-shadow: 0 24px 60px rgba(0,0,0,${dark ? '.55' : '.22'});
        border: 1px solid ${dark ? 'rgba(255,255,255,.08)' : 'rgba(15,40,50,.06)'};
        animation: spIn .16s ease-out;
      }
      @keyframes spIn { from { opacity: 0; transform: translateY(-8px) scale(.99); } to { opacity: 1; transform: none; } }
      .head { display: flex; align-items: center; gap: 10px; padding: 16px 18px 10px; }
      .head .logo {
        width: 26px; height: 26px; border-radius: 7px;
        background: url("${logoUrl()}") center/contain no-repeat;
      }
      .head h1 { font-size: 15px; font-weight: 600; margin: 0; flex: 1; letter-spacing: .2px; }
      .head .close {
        border: 0; background: transparent; color: ${dark ? '#8e9aa2' : '#8b979e'}; font-size: 18px;
        cursor: pointer; line-height: 1; padding: 4px; border-radius: 8px;
      }
      .body { padding: 4px 18px 6px; display: flex; flex-direction: column; gap: 12px; }
      .row { display: flex; gap: 10px; align-items: center; }
      .row > .grow { flex: 1; min-width: 0; }
      label.field { display: flex; flex-direction: column; gap: 6px; font-size: 12px; color: ${dark ? '#93a2aa' : '#7a878e'}; }
      input[type=text], select, textarea {
        width: 100%; box-sizing: border-box; font: inherit; font-size: 13px;
        padding: 9px 11px; border-radius: 10px; outline: none;
        border: 1px solid ${dark ? 'rgba(255,255,255,.12)' : 'rgba(15,40,50,.14)'};
        background: ${dark ? 'rgba(255,255,255,.04)' : '#f7f9fa'};
        color: inherit;
      }
      input[type=text]:focus, select:focus, textarea:focus { border-color: #18A058; }
      textarea { resize: vertical; min-height: 54px; }
      .hint { font-size: 11px; color: ${dark ? '#7b888f' : '#9aa6ac'}; }
      .counter { text-align: right; font-size: 11px; color: ${dark ? '#7b888f' : '#9aa6ac'}; }
      .seg { display: inline-flex; padding: 3px; gap: 2px; border-radius: 10px; background: ${dark ? 'rgba(255,255,255,.06)' : '#eef2f4'}; }
      .seg button {
        border: 0; background: transparent; color: inherit; font: inherit; font-size: 12px;
        padding: 6px 10px; border-radius: 8px; cursor: pointer; opacity: .7;
      }
      .seg button.active { background: ${dark ? 'rgba(24,160,88,.24)' : '#fff'}; color: #18A058; opacity: 1; font-weight: 600; }
      .icon-box {
        width: 44px; height: 44px; border-radius: 12px; flex: 0 0 auto; overflow: hidden;
        background: ${dark ? 'rgba(255,255,255,.06)' : '#eef2f4'}; display: grid; place-items: center;
        border: 1px solid ${dark ? 'rgba(255,255,255,.1)' : 'rgba(15,40,50,.08)'};
      }
      .icon-box img { width: 24px; height: 24px; object-fit: contain; }
      .icon-box .letter { color: #18A058; font-weight: 700; font-size: 18px; }
      .linkbtn { border: 0; background: transparent; color: #18A058; cursor: pointer; font: inherit; font-size: 12px; padding: 2px 0; }
      .chips { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 4px; }
      .chip {
        border: 1px solid ${dark ? 'rgba(255,255,255,.14)' : 'rgba(15,40,50,.14)'};
        background: transparent; color: ${dark ? '#93a2aa' : '#7a878e'};
        font: inherit; font-size: 11px; padding: 4px 8px; border-radius: 7px; cursor: pointer;
      }
      .chip:hover { color: #18A058; border-color: #18A058; }
      .chip.active { color: #18A058; border-color: #18A058; background: ${dark ? 'rgba(24,160,88,.16)' : 'rgba(24,160,88,.08)'}; }
      .row > input[type=text] { flex: 1; min-width: 0; }
      .seg.small button { padding: 4px 9px; font-size: 11px; }
      .btn.small { flex: 0 0 auto; padding: 8px 14px; font-size: 12px; border-radius: 9px; }
      .picker {
        display: flex; flex-direction: column; gap: 8px; padding: 10px; border-radius: 12px;
        background: ${dark ? 'rgba(255,255,255,.04)' : '#f7f9fa'};
        border: 1px solid ${dark ? 'rgba(255,255,255,.08)' : 'rgba(15,40,50,.08)'};
      }
      .icons-grid {
        display: grid; grid-template-columns: repeat(auto-fill, minmax(46px, 1fr)); gap: 6px;
        max-height: 170px; overflow-y: auto; padding: 2px;
      }
      .icon-item {
        display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
        border: 1px solid ${dark ? 'rgba(255,255,255,.1)' : 'rgba(15,40,50,.1)'};
        background: ${dark ? 'rgba(255,255,255,.05)' : '#fff'};
        border-radius: 10px; padding: 6px 4px; cursor: pointer; min-height: 46px; font: inherit;
      }
      .icon-item:hover { border-color: #18A058; }
      .icon-item.on { border-color: #18A058; box-shadow: 0 0 0 2px ${dark ? 'rgba(24,160,88,.3)' : 'rgba(24,160,88,.18)'}; }
      .icon-item img { width: 22px; height: 22px; object-fit: contain; }
      .icon-item .cap { font-size: 10px; color: ${dark ? '#7b888f' : '#9aa6ac'}; line-height: 1; }
      .banner {
        display: flex; gap: 8px; align-items: center; padding: 9px 11px; border-radius: 10px;
        font-size: 12px; line-height: 1.5;
        background: ${dark ? 'rgba(240,160,32,.14)' : '#fff7e8'}; color: ${dark ? '#f0c07a' : '#b06a00'};
      }
      .banner.err { background: ${dark ? 'rgba(208,48,80,.16)' : '#fdecef'}; color: ${dark ? '#f19aa9' : '#b3253f'}; }
      .banner .act { margin-left: auto; white-space: nowrap; }
      .foot { display: flex; gap: 10px; padding: 14px 18px 18px; }
      .btn {
        flex: 1; border: 0; border-radius: 11px; padding: 10px 14px; font: inherit; font-size: 13px;
        cursor: pointer; font-weight: 600;
      }
      .btn.primary { background: #18A058; color: #fff; }
      .btn.primary:hover { background: #159753; }
      .btn.primary:disabled { opacity: .6; cursor: not-allowed; }
      .btn.ghost { background: ${dark ? 'rgba(255,255,255,.07)' : '#f1f4f6'}; color: inherit; font-weight: 500; }
      .toast {
        position: fixed; left: 50%; bottom: 32px; transform: translateX(-50%);
        background: ${dark ? '#e6edf1' : '#1f2a30'}; color: ${dark ? '#1f2a30' : '#fff'};
        padding: 9px 16px; border-radius: 10px; font-size: 12px; z-index: 2147483647;
        font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
      }
    `;
  }

  function showToast(text) {
    if (!overlayRoot) return;
    const node = el('div', { class: 'toast', text });
    overlayRoot.appendChild(node);
    setTimeout(() => node.remove(), 2200);
  }

  function closeOverlay() {
    if (overlayHost && overlayHost.parentNode) overlayHost.parentNode.removeChild(overlayHost);
    overlayHost = null;
    overlayRoot = null;
    document.removeEventListener('keydown', onKeydown, true);
  }

  function onKeydown(event) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      closeOverlay();
    }
  }

  async function openOverlay(preset) {
    if (overlayRoot) return;
    const source = preset && preset.url ? preset : { url: location.href, title: document.title };

    const init = await send({ type: 'overlayInit', url: source.url, title: source.title });
    if (!init.ok) {
      if (init.error === 'not-paired') {
        alert('还没有连接 Sun-Panel。\n\n点扩展图标，在设置里填面板地址和 OpenAPI token（面板「设置 → OpenAPI」里可以复制）。');
        chrome.runtime.sendMessage({ type: 'openOptions' });
      } else {
        alert('无法连接 Sun-Panel：' + init.error);
      }
      return;
    }

    const dark = isDark();
    const host = document.createElement('div');
    host.style.all = 'initial';
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.appendChild(el('style', { text: styleText(dark) }));

    const settings = init.settings || {};

    const closeBtn = el('button', { class: 'close', title: '关闭（Esc）', text: '×', onClick: closeOverlay });
    const head = el('div', { class: 'head' }, [
      el('div', { class: 'logo' }),
      el('h1', { text: '收藏到 Sun-Panel' }),
      closeBtn
    ]);

    const banner = el('div', { class: 'banner', style: 'display:none' });

    const groupSelect = el('select');
    for (const group of init.groups || []) {
      groupSelect.appendChild(el('option', { value: String(group.id), text: group.title }));
    }
    function groupFor() {
      const pick = settings.navGroupId || settings.defaultGroupId;
      return pick ? String(pick) : '';
    }
    groupSelect.value = groupFor();

    const newGroupBtn = el('button', {
      class: 'linkbtn',
      text: '＋ 新建分组',
      onClick: async () => {
        const name = prompt('新分组名称（20 字以内）');
        if (!name) return;
        const res = await send({ type: 'createGroup', title: name });
        if (!res.ok) return showBanner(res.error, 'err');
        groupSelect.appendChild(el('option', { value: String(res.group.id), text: res.group.title }));
        groupSelect.value = String(res.group.id);
        showBanner('已创建分组「' + res.group.title + '」');
      }
    });

    const titleInput = el('input', { type: 'text', maxlength: '20', value: trimTitle(source.title) });
    const titleCounter = el('div', { class: 'counter', text: titleInput.value.length + '/20' });
    titleInput.addEventListener('input', () => {
      if (titleInput.value.length > 20) titleInput.value = titleInput.value.slice(0, 20);
      titleCounter.textContent = titleInput.value.length + '/20';
    });
    const titleChips = el('div', { class: 'chips' }, [
      el('button', { class: 'chip', text: '提取标题', onClick: () => setTitle(cleanTitle(document.title, source.url)) }),
      el('button', { class: 'chip', text: '域名前缀', onClick: () => setTitle(prefixOf(source.url)) }),
      el('button', { class: 'chip', text: '域名', onClick: () => setTitle(hostOf(source.url)) })
    ]);
    function setTitle(text) {
      titleInput.value = String(text || '').slice(0, 20);
      titleCounter.textContent = titleInput.value.length + '/20';
    }

    const originalUrl = source.url || location.href;
    const urlInput = el('input', { type: 'text', value: rootUrl(originalUrl), spellcheck: 'false' });
    const urlChips = el('div', { class: 'chips' }, [
      el('button', { class: 'chip', text: '原地址', onClick: () => { urlInput.value = originalUrl; syncUrlChips(); urlInput.focus(); } }),
      el('button', { class: 'chip', text: '主域名', onClick: () => { urlInput.value = rootUrl(originalUrl); syncUrlChips(); urlInput.focus(); } })
    ]);
    function isRootAddress(url) {
      try {
        const u = new URL(url);
        return !u.pathname.replace(/\/+$/, '') && !u.search && !u.hash;
      } catch (err) {
        return true;
      }
    }
    function syncUrlChips() {
      const value = urlInput.value.trim();
      const chips = urlChips.children;
      if (chips[0]) chips[0].classList.toggle('active', value === originalUrl);
      if (chips[1]) chips[1].classList.toggle('active', value === rootUrl(originalUrl));
    }
    urlInput.addEventListener('input', syncUrlChips);
    syncUrlChips();

    /* 图标：站点图标 / 搜索图标 / 图片链接 / 不要图标 */
    let iconUrl = pageIconUrl();
    let iconSave = settings.saveIcon !== false;
    let iconFromPage = Boolean(iconUrl);
    const iconBox = el('div', { class: 'icon-box' });
    const iconHint = el('span', { class: 'hint grow' });
    const picker = el('div', { class: 'picker', style: 'display:none' });

    function paintIcon() {
      iconBox.textContent = '';
      if (!iconUrl) {
        iconBox.appendChild(el('div', { class: 'letter', text: (titleInput.value || '?').charAt(0).toUpperCase() }));
        iconHint.textContent = '不设图标，面板显示标题首字';
      } else {
        iconBox.appendChild(el('img', { src: iconUrl, alt: '', onError: () => {
          iconBox.textContent = '';
          iconBox.appendChild(el('div', { class: 'letter', text: (titleInput.value || '?').charAt(0).toUpperCase() }));
        } }));
        iconHint.textContent = iconSave ? '保存时面板把图标存到本地' : '图标用外链地址';
      }
    }

    function setIcon(url, save, fromPage) {
      iconUrl = String(url || '').trim();
      iconSave = Boolean(iconUrl) && Boolean(save);
      iconFromPage = Boolean(iconUrl) && Boolean(fromPage);
      picker.style.display = 'none';
      paintIcon();
    }

    function tabButtons(active, items) {
      const seg = el('div', { class: 'seg small' });
      for (const item of items) {
        seg.appendChild(el('button', {
          class: item.key === active ? 'active' : '',
          text: item.text,
          onClick: () => openPicker(item.key)
        }));
      }
      return seg;
    }

    function openPicker(kind) {
      picker.textContent = '';
      picker.style.display = 'block';
      const tabs = [
        { key: 'site', text: '站点图标' },
        { key: 'search', text: '搜索图标' },
        { key: 'link', text: '图片链接' }
      ];
      picker.appendChild(el('div', { class: 'row' }, [
        tabButtons(kind, tabs),
        el('span', { class: 'grow' }),
        el('button', { class: 'linkbtn', text: '不要图标', onClick: () => setIcon('', false) })
      ]));

      if (kind === 'site') {
        const list = pageIconCandidates();
        const grid = el('div', { class: 'icons-grid' });
        for (const item of list) {
          grid.appendChild(el('button', {
            class: 'icon-item' + (item.url === iconUrl ? ' on' : ''),
            title: item.url,
            onClick: () => setIcon(item.url, true, true)
          }, [
            el('img', { src: item.url, alt: '' }),
            el('span', { class: 'cap', text: item.size ? item.size + 'px' : 'ico' })
          ]));
        }
        picker.appendChild(grid);
        picker.appendChild(el('div', { class: 'hint', text: '这些是当前页面自己声明的图标，大的排在前面' }));
        return;
      }

      if (kind === 'search') {
        const input = el('input', { type: 'text', placeholder: '搜索图标，支持中英文，例如 github、音乐、docker', value: keywordGuess() });
        const grid = el('div', { class: 'icons-grid' });
        const status = el('div', { class: 'hint', text: '' });
        const go = async () => {
          const query = input.value.trim();
          if (!query) return;
          status.textContent = '搜索中…';
          grid.textContent = '';
          const res = await send({ type: 'searchIcons', query, limit: 48 });
          if (!res.ok) {
            status.textContent = res.error || '搜索失败';
            return;
          }
          if (!res.icons.length) {
            status.textContent = '没找到图标，换个关键词试试';
            return;
          }
          status.textContent = '找到 ' + res.total + ' 个，显示前 ' + res.icons.length + ' 个（来自 Iconify）';
          for (const icon of res.icons) {
            grid.appendChild(el('button', {
              class: 'icon-item' + (icon.url === iconUrl ? ' on' : ''),
              title: icon.id,
              onClick: () => setIcon(icon.url, false)
            }, [el('img', { src: icon.url, alt: '' })]));
          }
        };
        const searchBtn = el('button', { class: 'btn primary small', text: '搜索', onClick: go });
        input.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            go();
          }
        });
        picker.appendChild(el('div', { class: 'row' }, [input, searchBtn]));
        picker.appendChild(status);
        picker.appendChild(grid);
        picker.appendChild(el('div', { class: 'hint', text: '选中的图标以 SVG 外链引用，不会被下载到面板图库' }));
        setTimeout(() => input.focus(), 30);
        if (input.value) go();
        return;
      }

      // 图片链接
      const input = el('input', { type: 'text', placeholder: 'https://example.com/icon.png', spellcheck: 'false' });
      const preview = el('div', { class: 'icon-box' });
      const use = el('button', { class: 'btn primary small', text: '用这个' });
      use.addEventListener('click', () => {
        const value = input.value.trim();
        if (!/^https?:\/\//i.test(value)) {
          preview.textContent = '';
          preview.appendChild(el('div', { class: 'letter', text: '!' }));
          return;
        }
        setIcon(value, false);
      });
      input.addEventListener('input', () => {
        preview.textContent = '';
        if (/^https?:\/\//i.test(input.value.trim())) preview.appendChild(el('img', { src: input.value.trim(), alt: '' }));
      });
      picker.appendChild(el('div', { class: 'row' }, [input, use]));
      picker.appendChild(el('div', { class: 'row' }, [preview, el('span', { class: 'hint grow', text: '支持 png / svg / ico 等图片地址，面板会按外链引用' })]));
    }

    function keywordGuess() {
      const host = location.hostname.replace(/^www\./i, '');
      return host.split('.')[0] || '';
    }

    titleInput.addEventListener('input', () => { if (!iconUrl) paintIcon(); });

    const descInput = el('textarea', { maxlength: '100', placeholder: '备注（可选，100 字以内）' });

    const body = el('div', { class: 'body' }, [
      banner,
      el('div', { class: 'row' }, [el('span', { class: 'grow', text: init.version ? 'v' + init.version : '' })]),
      el('label', { class: 'field' }, [
        el('div', { class: 'row' }, [el('span', { text: '分组' }), el('span', { class: 'grow' }), newGroupBtn]),
        groupSelect
      ]),
      el('label', { class: 'field' }, [el('span', { text: '标题' }), titleInput, titleCounter, titleChips]),
      el('label', { class: 'field' }, [el('span', { text: '地址' }), urlInput, urlChips]),
      el('div', { class: 'field' }, [
        el('div', { class: 'row' }, [
          el('span', { text: '图标' }),
          iconBox,
          el('span', { class: 'grow' }),
          el('button', { class: 'linkbtn', text: '选图标 / 搜索图标', onClick: () => {
            if (picker.style.display === 'block') picker.style.display = 'none';
            else openPicker('site');
          } })
        ]),
        el('div', { class: 'row' }, [iconHint]),
        picker
      ]),
      el('label', { class: 'field' }, [el('span', { text: '备注' }), descInput])
    ]);

    const saveBtn = el('button', { class: 'btn primary', text: '保存到面板' });
    const cancelBtn = el('button', { class: 'btn ghost', text: '取消', onClick: closeOverlay });
    const foot = el('div', { class: 'foot' }, [cancelBtn, saveBtn]);

    const card = el('div', { class: 'card' }, [head, body, foot]);
    const mask = el('div', { class: 'mask' }, [card]);
    mask.addEventListener('mousedown', (event) => {
      if (event.target === mask) closeOverlay();
    });

    shadow.appendChild(mask);
    (document.body || document.documentElement).appendChild(host);
    overlayRoot = shadow;
    overlayHost = host;
    document.addEventListener('keydown', onKeydown, true);

    paintIcon();
    showDuplicate(init.duplicate);
    titleInput.focus();
    titleInput.select();

    function showBanner(text, kind) {
      banner.style.display = 'flex';
      banner.className = 'banner' + (kind === 'err' ? ' err' : '');
      banner.textContent = text;
    }
    function hideBanner() {
      banner.style.display = 'none';
    }
    function showDuplicate(dup) {
      if (!dup) return hideBanner();
      banner.style.display = 'flex';
      banner.className = 'banner';
      banner.textContent = '面板里已有：' + (dup.title || dup.url) + (dup.groupTitle ? '（' + dup.groupTitle + '）' : '');
      saveBtn.disabled = true;
      saveBtn.textContent = '已在面板里';
      const act = el('button', {
        class: 'linkbtn act',
        text: '仍然添加',
        onClick: () => {
          hideBanner();
          saveBtn.disabled = false;
          saveBtn.textContent = '保存到面板';
          save(true);
        }
      });
      banner.appendChild(act);
    }

    async function save(force) {
      const url = urlInput.value.trim();
      if (!url) return showBanner('地址不能为空', 'err');
      if (!/^https?:\/\//i.test(url)) return showBanner('地址需要以 http(s):// 开头', 'err');
      saveBtn.disabled = true;
      saveBtn.textContent = '保存中…';
      const res = await send({
        type: 'createItem',
        title: titleInput.value.trim() || trimTitle(source.title),
        url,
        description: descInput.value.trim(),
        groupId: Number(groupSelect.value) || null,
        rootOnly: isRootAddress(url),
        iconUrl,
        iconSave,
        iconPageIcon: iconFromPage,
        skipDedupe: Boolean(force)
      });
      if (res.ok) {
        saveBtn.textContent = '已保存 ✓';
        showToast(res.iconError ? '已收藏到 Sun-Panel；' + res.iconError : '已收藏到 Sun-Panel');
        setTimeout(closeOverlay, res.iconError ? 2200 : 700);
      } else {
        saveBtn.disabled = false;
        saveBtn.textContent = '保存到面板';
        if (res.code === 2001) showDuplicate({ title: res.error.replace(/^已存在(于「[^」]*」)?：/, ''), url: url });
        else showBanner(res.error || '保存失败', 'err');
      }
    }

    saveBtn.addEventListener('click', () => save(false));
  }

  /* 后台下载图标失败时（自签名证书等），由页面环境按同源请求再取一次，转成 base64 送回后台 */
  async function fetchIconBytes(url) {
    try {
      const res = await fetch(url, { credentials: 'include', cache: 'force-cache' });
      if (!res || !res.ok) return { ok: false };
      const ct = String((res.headers && res.headers.get && res.headers.get('content-type')) || '').toLowerCase();
      if (ct && !/^image\//.test(ct) && !/octet-stream/.test(ct)) return { ok: false };
      const buf = await res.arrayBuffer();
      if (!buf || !buf.byteLength || buf.byteLength > 2 * 1024 * 1024) return { ok: false };
      const bytes = new Uint8Array(buf);
      let binary = '';
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
      }
      return { ok: true, contentType: ct || 'image/png', base64: btoa(binary) };
    } catch (err) {
      return { ok: false };
    }
  }

  /* ------------------------------ 消息入口 ------------------------------- */

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg) return;
    if (msg.type === 'openOverlay') {
      openOverlay(msg.preset);
      sendResponse({ ok: true });
      return true;
    }
    if (msg.type === 'readToken') {
      const candidates = tokenCandidates();
      sendResponse({ ok: candidates.length > 0, candidates });
      return true;
    }
    if (msg.type === 'readOpenApi') {
      openApiFromPanel().then(sendResponse);
      return true;
    }
    if (msg.type === 'readLoginToken') {
      const token = loginToken();
      sendResponse({ ok: Boolean(token), token });
      return true;
    }
    if (msg.type === 'panelCards') {
      const cards = looksLikePanel() ? panelCards() : [];
      sendResponse({ ok: true, cards });
      return true;
    }
    if (msg.type === 'pageInfo') {
      sendResponse({ ok: true, url: location.href, title: document.title, icon: pageIconUrl() });
      return true;
    }
    if (msg.type === 'pageIcons') {
      const icons = pageIconCandidates().map((c) => ({ url: c.url, size: c.size || 0 }));
      sendResponse({ ok: true, icons });
      return true;
    }
    if (msg.type === 'fetchIconBytes') {
      fetchIconBytes(msg.url).then(sendResponse);
      return true;
    }
    if (msg.type === 'ping') {
      sendResponse({ ok: true });
      return true;
    }
  });
})();
