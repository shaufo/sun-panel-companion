/**
 * Sun-Panel 伴侣 — background service worker
 *
 * 走 Sun-Panel 官方 OpenAPI（v1.7+ 起提供，面板「设置 → OpenAPI」里开）：
 *   POST {host}/openapi/v1/version                     {} -> data.version
 *   POST {host}/openapi/v1/itemGroup/getList           {} -> data.list[]
 *   POST {host}/openapi/v1/itemGroup/create            {title, onlyName?}
 *   POST {host}/openapi/v1/item/getInfoByOnlyName      {onlyName} -> data{}
 *   POST {host}/openapi/v1/item/create                 {url,title,iconUrl,description,itemGroupID,onlyName,isSaveIcon}
 *
 * 全部 POST，请求头 token 鉴权，code===0 为成功。
 * 面板内部接口（/api/panel/...）不对外开放，所以本扩展不再依赖登录态，只用 OpenAPI token。
 */

const API_PREFIX = '/openapi/v1';

const DEFAULT_SETTINGS = {
  useRootDomain: true, // 默认收藏根域名
  saveIcon: true,      // 让面板把图标下载到本地（isSaveIcon）
  iconUpload: true,    // 先把图标上传到面板图库，再用图库地址建卡（面板下载不动时更稳）
  dedupeSkip: true,    // 重复地址直接拦截
  defaultGroupId: null, // 兜底分组
  navGroupId: null,     // 网站导航默认分组
  domIndex: true,       // 面板标签页打开时，顺带用页面卡片做一次弱去重
  // 新标签页
  newTabEnabled: true,
  newTabFrame: true,      // true=新标签页里 iframe 内嵌（标签页仍停在新标签页上）| false=直接跳转到面板
  newTabFrameUserSet: false, // 用户是否手动选过「内嵌 / 跳转」，升级迁移时尊重用户选择
  newTabBookmarkBar: true, // 新标签页顶部按 Chrome 原生样式画一条书签栏
  newTabPrimary: '',      // 留空则用当前面板地址
  newTabBackup: ''
};

const SILENT = { type: 'ping' };

/* ---------------------------------- 存储 ---------------------------------- */

function storeGet(keys) {
  return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}
function storeSet(obj) {
  return new Promise((resolve) => chrome.storage.local.set(obj, resolve));
}

async function getState() {
  const raw = await storeGet(['panels', 'activeHost', 'settings']);
  const panels = Array.isArray(raw.panels) ? raw.panels : [];
  const activeHost = raw.activeHost || (panels[0] && panels[0].host) || '';
  return {
    panels,
    activeHost,
    settings: Object.assign({}, DEFAULT_SETTINGS, raw.settings || {})
  };
}

function activePanel(state) {
  if (!state.panels.length) return null;
  return state.panels.find((p) => p.host === state.activeHost) || state.panels[0];
}

/* v2.4.0 起只保留「网站导航」一种收藏形态：统一收根域名 */
function typeOf() {
  return 'nav';
}

function groupForType(settings) {
  return settings.navGroupId || settings.defaultGroupId || null;
}

async function savePanel(panel) {
  const state = await getState();
  const panels = state.panels.filter((p) => p.host !== panel.host);
  panels.unshift(panel);
  await storeSet({ panels: panels.slice(0, 5), activeHost: panel.host });
  return panel;
}

/* ---------------------------------- 请求 ---------------------------------- */

class ApiError extends Error {
  constructor(code, message) {
    super(message || 'code ' + code);
    this.code = code;
  }
}

function trimHost(host) {
  let value = String(host || '').trim().replace(/\/+$/, '');
  // 用户经常把接口地址前缀 http://ip/openapi/v1 整段贴进来，去掉多贴的部分
  value = value.replace(/\/openapi(\/v\d+)?$/i, '');
  return value;
}

const CODE_TEXT = {
  1000: '面板返回错误，请检查参数或稍后重试',
  1001: '参数格式不正确',
  1202: '写入被面板拒绝（可能唯一标识重复）',
  1203: '记录不存在'
};

async function apiCall(panel, path, body, timeout = 15000) {
  const url = trimHost(panel.host) + API_PREFIX + path;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', token: panel.token || '' },
      body: JSON.stringify(body || {}),
      signal: controller.signal,
      credentials: 'omit',
      cache: 'no-store'
    });
  } catch (err) {
    clearTimeout(timer);
    if (err && err.name === 'AbortError') throw new ApiError(-2, '请求超时：面板没有响应');
    throw new ApiError(-2, '无法连接面板：' + ((err && err.message) || err));
  }
  clearTimeout(timer);

  if (res.status === 404) {
    throw new ApiError(-3, '面板没有 OpenAPI 接口（404）：请把面板升级到 v1.7 以上并开启 OpenAPI');
  }
  if (!res.ok) throw new ApiError(-3, '面板返回 HTTP ' + res.status);

  let json;
  try {
    json = await res.json();
  } catch (err) {
    throw new ApiError(-4, '面板返回的不是 JSON，请确认地址填的是 Sun-Panel 本身');
  }
  if (json.code === 0) return json.data === undefined ? {} : json.data;

  const code = json.code;
  if (code === 1203) throw new ApiError(1203, '记录不存在');
  const message = (code === 1000 || code === 1001) && !json.msg
    ? CODE_TEXT[code]
    : json.msg || CODE_TEXT[code] || '面板返回 code ' + code;
  throw new ApiError(code, message);
}

async function panelApi(path, body, panel, timeout) {
  let target = panel;
  if (!target) target = activePanel(await getState());
  if (!target || !target.token) throw new ApiError(-1, '还没有连接 Sun-Panel 面板');
  return apiCall(target, path, body, timeout);
}

/* ------------------------------- token 处理 ------------------------------- */

/* 兼容整段 JSON、带引号、Bearer、token= 前缀 */
function normalizeToken(raw) {
  let value = String(raw == null ? '' : raw).trim();
  if (!value) return '';
  if (/^[{["]/.test(value)) {
    try {
      const parsed = JSON.parse(value);
      const candidate = parsed && parsed.data && parsed.data.token
        ? parsed.data.token
        : parsed && parsed.token
          ? parsed.token
          : '';
      if (candidate) value = String(candidate).trim();
    } catch (err) {
      /* 不是 JSON 就按原文处理 */
    }
  }
  return value
    .replace(/^bearer\s+/i, '')
    .replace(/^token\s*[=:]\s*/i, '')
    .replace(/^["']+|["']+$/g, '')
    .trim();
}

async function checkPanel(host, token) {
  const cleanHost = trimHost(host);
  if (!/^https?:\/\//i.test(cleanHost)) throw new ApiError(-10, '面板地址要以 http:// 或 https:// 开头');
  const cleanToken = normalizeToken(token);
  if (!cleanToken) throw new ApiError(-10, '请填写 OpenAPI token');
  const data = await apiCall({ host: cleanHost, token: cleanToken }, '/version', {}, 10000);
  return { host: cleanHost, token: cleanToken, version: data.version || '', versionCode: data.versionCode || 0 };
}

async function pairPanel({ host, token }) {
  const checked = await checkPanel(host, token);
  const state = await getState();
  const previous = state.panels.find((p) => p.host === checked.host);
  let groups = [];
  try {
    groups = await listGroups(checked);
  } catch (err) {
    /* 连通即可配对，分组稍后取 */
  }
  const panel = {
    host: checked.host,
    token: checked.token,
    version: checked.version,
    groupCount: groups.length,
    pairedAt: Date.now(),
    pairedBefore: previous ? previous.pairedAt : null
  };
  await savePanel(panel);
  return { panel, groups };
}

/* 给标签页发消息；扩展刚重载过时旧标签页没有 content script，顺手补装一次 */
async function sendToTab(tabId, msg) {
  try {
    return await chrome.tabs.sendMessage(tabId, msg);
  } catch (err) {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
      await new Promise((resolve) => setTimeout(resolve, 300));
      return await chrome.tabs.sendMessage(tabId, msg);
    } catch (err2) {
      return null;
    }
  }
}

/* 从已登录的面板页读「设置 → OpenAPI」里的真 token（content 调 /api/openApi/getTokenStatusInfo） */
async function readOpenApiFromTab(tabId) {
  return sendToTab(tabId, { type: 'readOpenApi' });
}

async function pairFromLogin(host) {
  const clean = trimHost(host);
  if (!/^https?:\/\//i.test(clean)) throw new ApiError(-10, '面板地址要以 http:// 或 https:// 开头');
  const origin = new URL(clean).origin;
  const tabs = (await queryTabs()).filter((tab) => {
    if (!tab || !tab.url || !/^https?:/i.test(tab.url)) return false;
    try {
      return new URL(tab.url).origin === origin;
    } catch (err) {
      return false;
    }
  });
  if (!tabs.length) return { ok: false, error: '请先在浏览器里打开并登录面板，再点一次', code: -12 };

  let reason = '';
  let unreachable = 0;
  for (const tab of tabs) {
    const res = await readOpenApiFromTab(tab.id);
    if (!res) {
      unreachable += 1;
      continue;
    }
    if (res.ok && res.token) {
      const out = await pairPanel({ host: origin, token: res.token });
      await flashBadge('✓');
      return { ok: true, host: origin, panel: out.panel, groups: out.groups, address: res.address, enabled: res.enabled };
    }
    if (res.error && res.error !== 'not-panel') reason = res.error;
  }
  return {
    ok: false,
    error: unreachable === tabs.length
      ? '面板标签页里还没装上扩展脚本，刷新一下面板页再试一次'
      : reason
        ? '没读到 OpenAPI token：' + reason
        : '没读到 OpenAPI token：确认面板已登录、且「系统应用 → 设置 → OpenAPI」已启用',
    code: -12
  };
}

async function pairFromAnyPanel() {
  const tabs = (await queryTabs()).filter((tab) => tab && tab.url && /^https?:/i.test(tab.url)).slice(0, 20);
  let lastError = '没有找到已登录的面板标签页';
  for (const tab of tabs) {
    const res = await readOpenApiFromTab(tab.id);
    if (!res || !res.ok || !res.token) {
      if (res && res.error && res.error !== 'not-panel') lastError = res.error;
      continue;
    }
    try {
      const origin = new URL(tab.url).origin;
      const out = await pairPanel({ host: origin, token: res.token });
      await flashBadge('✓');
      return { ok: true, host: origin, panel: out.panel, groups: out.groups, address: res.address, enabled: res.enabled };
    } catch (err) {
      lastError = (err && err.message) || String(err);
    }
  }
  return { ok: false, error: lastError, code: -12 };
}

/* 从已打开的面板标签页读 token（content script 扫 localStorage） */
async function grabTokenFromTab(host) {
  const cleanHost = trimHost(host);
  let origin = '';
  try {
    origin = new URL(cleanHost).origin;
  } catch (err) {
    throw new ApiError(-10, '面板地址格式不对');
  }
  const tabs = await new Promise((resolve) => chrome.tabs.query({}, resolve));
  const matched = (tabs || []).filter((tab) => {
    if (!tab.url || !/^https?:/i.test(tab.url)) return false;
    try {
      return new URL(tab.url).origin === origin;
    } catch (err) {
      return false;
    }
  });
  if (!matched.length) throw new ApiError(-12, '没有找到该地址下打开的标签页，请先在浏览器里打开面板');

  const tried = [];
  for (const tab of matched) {
    let res = null;
    try {
      res = await sendToTab(tab.id, { type: 'readToken' });
    } catch (err) {
      continue;
    }
    const candidates = (res && res.candidates) || [];
    for (const candidate of candidates) {
      const token = normalizeToken(candidate);
      if (!token || tried.includes(token)) continue;
      tried.push(token);
      try {
        await checkPanel(cleanHost, token);
        return token;
      } catch (err) {
        /* 不是这台的 OpenAPI token，继续试 */
      }
    }
  }
  throw new ApiError(-12, '没在该标签页里读到可用的 OpenAPI token：请到面板「设置 → OpenAPI」复制，或刷新面板页后重试');
}

/* ------------------------------- 面板数据 -------------------------------- */

function mapGroup(g) {
  return { id: g.itemGroupID, title: g.title || '未命名分组', onlyName: g.onlyName || '' };
}

async function listGroups(panel) {
  const data = await panelApi('/itemGroup/getList', {}, panel);
  const list = (data && data.list) || [];
  return list.map(mapGroup);
}

let groupCache = { host: '', at: 0, groups: [] };

async function groupsCached(panel, force) {
  const target = panel || activePanel(await getState());
  if (!target) throw new ApiError(-1, '还没有连接 Sun-Panel 面板');
  if (!force && groupCache.host === target.host && Date.now() - groupCache.at < 30000) return groupCache.groups;
  const groups = await listGroups(target);
  groupCache = { host: target.host, at: Date.now(), groups };
  return groups;
}

function shortHash(text) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 16777619) >>> 0;
    h2 = Math.imul(h2 + code, 2246822507) >>> 0;
  }
  return (h1.toString(36) + h2.toString(36)).replace(/[^a-z0-9]/g, '').slice(0, 12);
}

function normalizeKey(url, rootOnly) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  let parsed;
  try {
    parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : 'http://' + raw);
  } catch (err) {
    return raw.toLowerCase().replace(/\/+$/, '');
  }
  if (!/^https?:$/i.test(parsed.protocol)) return '';
  const host = parsed.host.replace(/^www\./i, '').toLowerCase();
  if (rootOnly) return host;
  const path = parsed.pathname.replace(/\/+$/, '');
  return host + path + (parsed.search || '');
}

/* 面板唯一标识：只允许字母数字下划线，长度给足避免 getInfoByOnlyName 的参数校验报错 */
function onlyNameOf(key) {
  if (!key) return '';
  return 'sp_' + shortHash(key);
}

async function findItemByOnlyName(panel, onlyName) {
  if (!onlyName) return null;
  try {
    const data = await panelApi('/item/getInfoByOnlyName', { onlyName }, panel);
    return data && (data.onlyName || data.url) ? data : null;
  } catch (err) {
    if (err.code === 1203 || err.code === 1001) return null;
    throw err;
  }
}

/* 面板标签页打开时，顺手抓一遍页面上的卡片（OpenAPI 没有列表接口，只能这样补一刀） */
async function panelCardsFromTabs(host) {
  let origin = '';
  try {
    origin = new URL(trimHost(host)).origin;
  } catch (err) {
    return [];
  }
  const tabs = await new Promise((resolve) => chrome.tabs.query({}, resolve));
  const matched = (tabs || []).filter((tab) => {
    if (!tab.url) return false;
    try {
      return new URL(tab.url).origin === origin;
    } catch (err) {
      return false;
    }
  });
  for (const tab of matched) {
    try {
      const res = await chrome.tabs.sendMessage(tab.id, { type: 'panelCards' });
      if (res && res.ok && Array.isArray(res.cards) && res.cards.length) return res.cards;
    } catch (err) {
      /* 没有内容脚本就算了 */
    }
  }
  return [];
}

async function findDuplicate(url, rootOnly, panel) {
  const target = panel || activePanel(await getState());
  if (!target) return null;
  const state = await getState();
  // 只按「这次要收录的那种地址」判重：收藏完整地址时不会被同站的根域名卡片挡住
  const key = normalizeKey(url, rootOnly);
  if (!key) return null;
  const hit = await findItemByOnlyName(target, onlyNameOf(key));
  if (hit) {
    let groupTitle = '';
    try {
      const groups = await groupsCached(target);
      const group = groups.find((g) => g.id === Number(hit.itemGroupID));
      groupTitle = group ? group.title : '';
    } catch (err) {
      groupTitle = '';
    }
    return { title: hit.title || hit.url, url: hit.url || '', groupTitle, from: 'onlyName' };
  }
  if (state.settings.domIndex) {
    const cards = await panelCardsFromTabs(target.host);
    for (const card of cards) {
      if (normalizeKey(card.url, rootOnly) === key) {
        return { title: card.title || card.url, url: card.url, groupTitle: card.groupTitle || '', from: 'dom' };
      }
    }
  }
  return null;
}

async function ensureGroup(title, panel) {
  const clean = String(title || '').trim().slice(0, 20);
  if (!clean) throw new ApiError(-10, '分组名称不能为空');
  const groups = await groupsCached(panel);
  const hit = groups.find((g) => g.title === clean);
  if (hit) return hit;
  const onlyName = 'sp_g_' + shortHash(clean);
  try {
    await panelApi('/itemGroup/create', { title: clean, onlyName }, panel);
  } catch (err) {
    if (err.code !== 1202) throw err;
  }
  const fresh = await groupsCached(panel, true);
  const created = fresh.find((g) => g.onlyName === onlyName) || fresh.find((g) => g.title === clean);
  if (!created) throw new ApiError(-5, '分组创建后没读到，请稍后重试');
  return created;
}

async function resolveGroups(panel) {
  let groups = await groupsCached(panel);
  if (!groups.length) {
    await ensureGroup('APP', panel);
    groups = await groupsCached(panel, true);
  }
  return groups;
}

/* --------------------------------- 收藏 ---------------------------------- */

function guessFavicon(url) {
  try {
    return new URL(url).origin + '/favicon.ico';
  } catch (err) {
    return '';
  }
}

async function createItem(input, panel) {
  const state = await getState();
  const settings = state.settings;
  const target = panel || activePanel(state);
  if (!target) throw new ApiError(-1, '还没有连接 Sun-Panel 面板');

  const url = String(input.url || '').trim();
  if (!/^https?:\/\//i.test(url)) throw new ApiError(-10, '地址必须以 http(s):// 开头');
  const title = String(input.title || '').trim().slice(0, 20) || url;
  const rootOnly = input.rootOnly === undefined ? settings.useRootDomain : Boolean(input.rootOnly);

  if (settings.dedupeSkip && !input.skipDedupe) {
    const dup = await findDuplicate(url, rootOnly, target);
    if (dup) {
      throw new ApiError(2001, '已存在' + (dup.groupTitle ? '于「' + dup.groupTitle + '」' : '') + '：' + (dup.title || dup.url));
    }
  }

  let groupId = Number(input.groupId || groupForType(settings) || 0);
  if (!groupId) {
    const groups = await resolveGroups(target);
    groupId = groups.length ? groups[0].id : 0;
  }

  const key = normalizeKey(url, rootOnly) || url;
  let onlyName = onlyNameOf(key);
  if (input.skipDedupe) {
    // 用户坚持重复添加：换个唯一标识，避免面板直接拒绝
    const hit = await findItemByOnlyName(target, onlyName);
    if (hit) onlyName = onlyName + '_' + Date.now().toString(36).slice(-4);
  }

  const payload = {
    url,
    title,
    description: String(input.description || '').slice(0, 100),
    iconUrl: input.iconUrl || guessFavicon(url),
    onlyName
  };
  if (groupId) payload.itemGroupID = groupId;

  const wantSaveIcon = input.iconSave === undefined ? settings.saveIcon : Boolean(input.iconSave);
  const wantUpload = input.iconUpload === undefined ? settings.iconUpload !== false : Boolean(input.iconUpload);
  let uploaded = '';
  if (wantUpload && wantSaveIcon && payload.iconUrl) {
    try {
      uploaded = await uploadIconToGallery(target, payload.iconUrl);
    } catch (err) {
      uploaded = '';
    }
  }
  if (uploaded) payload.iconUrl = uploaded;
  else if (wantSaveIcon && payload.iconUrl) payload.isSaveIcon = true;

  try {
    // 让面板自己去拉图标时可能卡很久（面板连不上目标站点时会一直等），别让整条保存熬满 15 秒才报超时
    await panelApi('/item/create', payload, target, payload.isSaveIcon ? 8000 : 15000);
  } catch (err) {
    const timedOut = Boolean(err && err.code === -2 && /超时/.test(err.message || ''));
    // 面板拉不动图标时会把整条创建打回/卡住，这里退一步只存外链，卡片至少能建上
    if (payload.isSaveIcon && (timedOut || /icon/i.test(err.message || ''))) {
      delete payload.isSaveIcon;
      try {
        await panelApi('/item/create', payload, target);
      } catch (err2) {
        // 第一次超时但面板其实已经建好了：唯一标识重复（或再超时）时回查一次确认
        if (err2 && (err2.code === 1202 || (timedOut && err2.code === -2))) {
          let hit = null;
          try {
            hit = await findItemByOnlyName(target, onlyName);
          } catch (err3) {
            hit = null;
          }
          if (hit) {
            groupCache.at = 0;
            return {
              host: trimHost(target.host),
              groupId,
              onlyName,
              url,
              title,
              iconUrl: hit.iconUrl || payload.iconUrl,
              iconUploaded: false
            };
          }
        }
        throw err2;
      }
    } else {
      throw err;
    }
  }
  groupCache.at = 0;
  return { host: trimHost(target.host), groupId, onlyName, url, title, iconUrl: payload.iconUrl, iconUploaded: Boolean(uploaded) };
}

/* ------------------------------ 图标代传到图库 ----------------------------- */

/* 面板自己下载图标经常被墙（YouTube、GitHub 的原图它拉不动），
   所以优先由浏览器把图片传进面板图库：POST /api/file/uploadImg，type=2 表示卡片图标。
   这个接口不在 OpenAPI 里，用的是面板登录态 token（面板页开着时 content 会顺手送过来）。 */

const LOGIN_TOKEN_TTL = 30 * 60 * 1000;
const loginTokenCache = new Map();

function sessionArea() {
  try {
    return chrome.storage && chrome.storage.session ? chrome.storage.session : null;
  } catch (err) {
    return null;
  }
}

async function rememberLoginToken(host, token) {
  const h = trimHost(host);
  if (!h || !token) return;
  const entry = { token: String(token), at: Date.now() };
  loginTokenCache.set(h, entry);
  const area = sessionArea();
  if (!area) return;
  try {
    const raw = await new Promise((resolve) => area.get(['loginTokens'], (v) => resolve(v || {})));
    const map = Object.assign({}, raw.loginTokens || {});
    map[h] = entry;
    await new Promise((resolve) => area.set({ loginTokens: map }, resolve));
  } catch (err) {
    /* 存不下就只在内存里用 */
  }
}

function queryTabs() {
  return new Promise((resolve) => {
    try {
      const maybe = chrome.tabs.query({}, (list) => resolve(list || []));
      if (maybe && typeof maybe.then === 'function') maybe.then((list) => resolve(list || []), () => resolve([]));
    } catch (err) {
      resolve([]);
    }
  });
}

async function loginTokenFor(host) {
  const h = trimHost(host);
  if (!h) return '';
  const cached = loginTokenCache.get(h);
  if (cached && Date.now() - cached.at < LOGIN_TOKEN_TTL) return cached.token;

  const area = sessionArea();
  if (area) {
    try {
      const raw = await new Promise((resolve) => area.get(['loginTokens'], (v) => resolve(v || {})));
      const entry = (raw.loginTokens || {})[h];
      if (entry && entry.token && Date.now() - entry.at < LOGIN_TOKEN_TTL) {
        loginTokenCache.set(h, entry);
        return entry.token;
      }
    } catch (err) {
      /* ignore */
    }
  }

  const tabs = await queryTabs();
  for (const tab of tabs) {
    if (!tab || !tab.url) continue;
    let origin = '';
    try {
      origin = new URL(tab.url).origin;
    } catch (err) {
      continue;
    }
    if (trimHost(origin) !== h) continue;
    try {
      const res = await chrome.tabs.sendMessage(tab.id, { type: 'readLoginToken' });
      if (res && res.token) {
        await rememberLoginToken(h, res.token);
        return res.token;
      }
    } catch (err) {
      /* 页面没注入脚本就跳过 */
    }
  }
  return '';
}

function iconForm(blob, name) {
  const form = new FormData();
  form.append('imgfile', blob, name);
  form.append('type', '2');
  return form;
}

/* 带超时的图标下载：面板图库代传前先把图标拿到手，目标站点卡住时不能无限等 */
async function fetchIconBlob(url, timeout = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, { credentials: 'omit', cache: 'no-store', signal: controller.signal });
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType && !contentType.startsWith('image/')) return null;
    const blob = await res.blob();
    if (!blob || !blob.size || blob.size > 3 * 1024 * 1024) return null;
    return blob;
  } catch (err) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function postIconToGallery(host, blob, name, headers, timeout = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const r = await fetch(host + '/api/file/uploadImg', {
      method: 'POST',
      body: iconForm(blob, name),
      headers,
      signal: controller.signal
    });
    let json = null;
    try {
      json = await r.json();
    } catch (err) {
      json = null;
    }
    return json;
  } catch (err) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function uploadIconToGallery(panel, url) {
  const host = trimHost(panel && panel.host);
  if (!host || !/^https?:\/\//i.test(String(url || ''))) return '';
  // 已经是面板图库里的图（/static/... 或上传接口返回的地址）就不用再传
  if (String(url).startsWith(host + '/static/') || String(url).startsWith(host + '/api/file/')) return '';

  const loginToken = await loginTokenFor(host);
  if (!loginToken) return '';

  const blob = await fetchIconBlob(url);
  if (!blob) return '';

  let name = 'icon';
  try {
    const path = new URL(url).pathname.split('/').pop() || 'icon';
    name = path.slice(-40) || 'icon';
  } catch (err) {
    /* 用默认名字 */
  }

  const attempts = [{ token: loginToken }, { Authorization: 'Bearer ' + loginToken }];
  for (const headers of attempts) {
    const json = await postIconToGallery(host, blob, name, headers);
    if (json && json.code === 0 && json.data && json.data.imageUrl) {
      const imageUrl = String(json.data.imageUrl);
      if (/^https?:\/\//i.test(imageUrl)) return imageUrl;
      return host + (imageUrl.startsWith('/') ? '' : '/') + imageUrl;
    }
  }
  return '';
}

/* -------------------------------- 快捷收藏 ------------------------------- */

function suggestTitle(tab) {
  return String((tab && tab.title) || '').trim().slice(0, 20) || '未命名';
}

function targetUrl(tab, settings) {
  const url = (tab && tab.url) || '';
  if (!settings.useRootDomain) return url;
  try {
    return new URL(url).origin + '/';
  } catch (err) {
    return url;
  }
}

async function quickAdd(tab) {
  const state = await getState();
  if (!activePanel(state)) {
    await notify('还没连接 Sun-Panel', '点扩展图标，用「设置 → OpenAPI」里的 token 连接一次。');
    return { ok: false, error: 'not-paired' };
  }
  if (!tab || !/^https?:/i.test(tab.url || '')) {
    await notify('这个页面不能收藏', '只支持 http / https 页面。');
    return { ok: false, error: 'bad-url' };
  }
  const type = 'nav';
  const rootOnly = true;
  const url = targetUrl(tab, { useRootDomain: true });
  try {
    await createItem({
      title: suggestTitle(tab),
      url,
      rootOnly,
      groupId: groupForType(state.settings)
    });
    await flashBadge('✓');
    await notify('已收藏到网站导航', suggestTitle(tab));
    return { ok: true, type };
  } catch (err) {
    await flashBadge('!', '#D03050');
    await notify('收藏失败', err.message || String(err));
    return { ok: false, error: err.message, code: err.code };
  }
}

/* ------------------------------- 书签同步 -------------------------------- */

function collectBookmarks(node, out, folder) {
  if (!node) return out;
  if (node.url) {
    if (/^https?:/i.test(node.url)) out.push({ title: node.title || node.url, url: node.url, folder });
    return out;
  }
  for (const child of node.children || []) collectBookmarks(child, out, folder);
  return out;
}

/* 新标签页书签栏的数据：书签栏 / 其他书签里的目录与直达链接 */
async function bookmarkBarTree() {
  const tree = await chrome.bookmarks.getTree();
  const roots = (tree[0] && tree[0].children) || [];
  const toItem = (node, depth) => {
    if (node.url) return { kind: 'url', id: node.id, title: node.title || node.url, url: node.url };
    const items = [];
    for (const sub of node.children || []) {
      if (sub.url) {
        items.push({ kind: 'url', id: sub.id, title: sub.title || sub.url, url: sub.url });
      } else if (depth < 1) {
        items.push(toItem(sub, depth + 1));
      }
    }
    return { kind: 'folder', id: node.id, title: node.title || '未命名', items: items.slice(0, 400) };
  };
  return roots.map((root) => {
    const items = [];
    for (const sub of root.children || []) {
      if (sub.url) items.push({ kind: 'url', id: sub.id, title: sub.title || sub.url, url: sub.url });
      else items.push(toItem(sub, 0));
    }
    return {
      id: root.id,
      title: root.title || (root.id === '1' ? '书签栏' : root.id === '2' ? '其他书签' : '移动设备书签'),
      items: items.slice(0, 400)
    };
  });
}

/* 书签根目录（书签栏 / 其他书签 / 移动设备书签）及各目录下的文件夹 */
async function bookmarkRoots() {
  const tree = await chrome.bookmarks.getTree();
  const root = tree[0];
  const result = [];
  for (const child of root.children || []) {
    const folders = [];
    for (const sub of child.children || []) {
      if (sub.url) continue;
      folders.push({
        id: sub.id,
        title: sub.title || '未命名',
        count: collectBookmarks(sub, [], sub.title).length
      });
    }
    result.push({
      id: child.id,
      title: child.title || (child.id === '1' ? '书签栏' : child.id === '2' ? '其他书签' : '移动设备书签'),
      folders
    });
  }
  return result;
}

async function syncBookmarks({ rootIds, onlyNew, mode }) {
  const state = await getState();
  const panel = activePanel(state);
  if (!panel) throw new ApiError(-1, '还没有连接 Sun-Panel 面板');

  const navMode = true; // v2.4.0 只保留网站导航
  const rootOnly = true;

  const tree = await chrome.bookmarks.getTree();
  const roots = tree[0].children || [];
  const picked = rootIds && rootIds.length ? roots.filter((n) => rootIds.includes(n.id)) : roots;

  const report = { mode: navMode ? 'nav' : 'fav', groups: [], added: 0, skipped: 0, failed: [], domIndex: false };
  const domCards = state.settings.domIndex ? await panelCardsFromTabs(panel.host) : [];
  report.domIndex = domCards.length > 0;
  const domKeys = new Set(domCards.map((c) => normalizeKey(c.url, rootOnly)));
  const seen = new Set();

  for (const rootNode of picked) {
    for (const folder of rootNode.children || []) {
      const groupTitle = folder.url ? (rootNode.title || '书签') : (folder.title || '未命名');
      const collected = folder.url ? [{ title: folder.title || folder.url, url: folder.url }] : collectBookmarks(folder, [], groupTitle);
      const usable = collected.filter((bm) => /^https?:/i.test(bm.url));
      if (!usable.length) continue;

      const fresh = [];
      for (const bm of usable) {
        const key = normalizeKey(bm.url, rootOnly);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        if (onlyNew !== false && domKeys.has(key)) {
          report.skipped += 1;
          continue;
        }
        fresh.push(bm);
      }
      if (!fresh.length) {
        report.groups.push({ title: groupTitle, added: 0, skipped: usable.length });
        continue;
      }

      let group;
      try {
        group = await ensureGroup(groupTitle, panel);
      } catch (err) {
        report.failed.push({ folder: groupTitle, reason: err.message });
        continue;
      }

      let added = 0;
      for (const bm of fresh) {
        try {
          const key = normalizeKey(bm.url, rootOnly);
          if (onlyNew !== false) {
            const hit = await findItemByOnlyName(panel, onlyNameOf(key));
            if (hit) {
              report.skipped += 1;
              continue;
            }
          }
          await createItem({
            title: bm.title,
            url: bm.url,
            rootOnly,
            groupId: group.id,
            skipDedupe: true
          }, panel);
          added += 1;
          report.added += 1;
        } catch (err) {
          report.failed.push({ title: bm.title, url: bm.url, reason: err.message });
        }
      }
      report.groups.push({ title: group.title, added, skipped: usable.length - added });
    }
  }
  return report;
}

/* ------------------------------- 图标搜索 -------------------------------- */

/* Iconify 的公共接口，无需 token；搜索出来的图标直接给面板当 iconUrl 用 */
function iconifyPreviewUrl(id, size) {
  const [prefix, name] = String(id || '').split(':');
  if (!prefix || !name) return '';
  return 'https://api.iconify.design/' + prefix + '/' + name + '.svg?height=' + (size || 96);
}

async function searchIcons(query, limit) {
  const keyword = String(query || '').trim();
  if (!keyword) throw new ApiError(-10, '请输入要搜索的图标关键词');
  const count = Math.min(Math.max(Number(limit) || 48, 8), 96);
  const url = 'https://api.iconify.design/search?query=' + encodeURIComponent(keyword) + '&limit=' + count;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  let res;
  try {
    res = await fetch(url, { signal: controller.signal, cache: 'no-store', credentials: 'omit' });
  } catch (err) {
    clearTimeout(timer);
    throw new ApiError(-2, '图标搜索失败：' + ((err && err.message) || '网络不通'));
  }
  clearTimeout(timer);
  if (!res.ok) throw new ApiError(-3, '图标搜索接口返回 HTTP ' + res.status);
  let json;
  try {
    json = await res.json();
  } catch (err) {
    throw new ApiError(-4, '图标搜索接口返回异常');
  }
  const icons = (json.icons || []).map((id) => ({ id, url: iconifyPreviewUrl(id) }));
  return { total: json.total || icons.length, icons };
}

/* -------------------------------- 连通探测 ------------------------------- */

async function probeUrl(url, timeout = 800) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    await fetch(url, {
      method: 'GET',
      mode: 'no-cors',
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'follow',
      signal: controller.signal
    });
    return true;
  } catch (err) {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function probePanel(urls) {
  const list = (Array.isArray(urls) ? urls : [urls]).map(trimHost).filter(Boolean);
  for (const url of list) {
    if (!/^https?:\/\//i.test(url)) continue;
    if (await probeUrl(url + '/')) return { ok: true, url };
  }
  return { ok: false, url: '' };
}

/* ------------------------------- 通知/角标 -------------------------------- */

async function notify(title, message) {
  try {
    await chrome.notifications.create({
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon128.png'),
      title,
      message: String(message || '').slice(0, 200)
    });
  } catch (err) {
    /* 忽略通知失败 */
  }
}

async function flashBadge(text, color) {
  try {
    await chrome.action.setBadgeBackgroundColor({ color: color || '#18A058' });
    await chrome.action.setBadgeText({ text: String(text) });
    setTimeout(() => chrome.action.setBadgeText({ text: '' }), 4000);
  } catch (err) {
    /* ignore */
  }
}

/* -------------------------------- 消息路由 ------------------------------- */

function currentTab() {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => resolve(tabs && tabs[0]));
  });
}

async function overlayInit(payload) {
  const state = await getState();
  const panel = activePanel(state);
  if (!panel) return { ok: false, error: 'not-paired', code: -1 };
  const groups = await resolveGroups(panel);
  let duplicate = null;
  if (state.settings.dedupeSkip) {
    try {
      duplicate = await findDuplicate(payload.url, payload.rootOnly === undefined ? state.settings.useRootDomain : payload.rootOnly, panel);
    } catch (err) {
      duplicate = null;
    }
  }
  return {
    ok: true,
    host: panel.host,
    version: panel.version || '',
    groups,
    settings: state.settings,
    duplicate
  };
}

async function previewIcon(url) {
  if (!/^https?:\/\//i.test(String(url || ''))) return { ok: false, error: 'bad url' };
  try {
    const res = await fetch(url, { credentials: 'omit', cache: 'force-cache' });
    if (!res.ok) return { ok: false, error: 'HTTP ' + res.status };
    const type = (res.headers.get('content-type') || '').toLowerCase();
    if (type && !type.startsWith('image/')) return { ok: false, error: 'not an image' };
    const buf = await res.arrayBuffer();
    if (!buf.byteLength || buf.byteLength > 512 * 1024) return { ok: false, error: 'too large' };
    let binary = '';
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i += 8192) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    }
    const mime = type || 'image/png';
    return { ok: true, dataUrl: 'data:' + mime + ';base64,' + btoa(binary) };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
}

async function handleMessage(msg) {
  try {
    return await dispatch(msg);
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err), code: err && err.code };
  }
}

async function dispatch(msg) {
  switch (msg && msg.type) {
    case 'ping':
      return { ok: true };

    case 'state': {
      const state = await getState();
      const panel = activePanel(state);
      let groups = [];
      if (panel) {
        try {
          groups = await groupsCached(panel);
        } catch (err) {
          groups = [];
        }
      }
      return { ok: true, panel, panels: state.panels, settings: state.settings, groups };
    }

    case 'pairToken':
      return { ok: true, ...(await pairPanel({ host: msg.host, token: msg.token })) };

    case 'grabToken':
      return { ok: true, token: await grabTokenFromTab(msg.host) };

    case 'pairFromLogin':
      return pairFromLogin(msg.host);

    case 'pairFromAnyPanel':
      return pairFromAnyPanel();

    case 'autoPair': {
      const cleanHost = trimHost(msg.host);
      const state = await getState();
      if (state.panels.some((p) => p.host === cleanHost)) return { ok: true, skipped: 'paired' };
      const candidates = Array.isArray(msg.candidates) ? msg.candidates : [];
      for (const raw of candidates) {
        const token = normalizeToken(raw);
        if (!token) continue;
        try {
          const result = await pairPanel({ host: cleanHost, token });
          await flashBadge('✓');
          return { ok: true, panel: result.panel, groups: result.groups };
        } catch (err) {
          /* 继续试下一个 */
        }
      }
      return { ok: false, error: '没有可用的 OpenAPI token', code: -12 };
    }

    case 'unpair': {
      const state = await getState();
      const host = trimHost(msg.host || '');
      const panels = host ? state.panels.filter((p) => p.host !== host) : [];
      await storeSet({ panels, activeHost: panels[0] ? panels[0].host : '' });
      groupCache.at = 0;
      return { ok: true, panels };
    }

    case 'setActive': {
      const state = await getState();
      if (!state.panels.some((p) => p.host === msg.host)) throw new ApiError(-1, '面板不存在');
      await storeSet({ activeHost: msg.host });
      groupCache.at = 0;
      return { ok: true };
    }

    case 'settings': {
      const state = await getState();
      const patch = Object.assign({}, msg.patch || {});
      // 用户自己动过「内嵌 / 跳转」就不再被升级迁移覆盖
      if (Object.prototype.hasOwnProperty.call(patch, 'newTabFrame')) patch.newTabFrameUserSet = true;
      const next = Object.assign({}, state.settings, patch);
      await storeSet({ settings: next });
      return { ok: true, settings: next };
    }

    case 'groups':
      return { ok: true, groups: await groupsCached(null, true) };

    case 'searchIcons': {
      const result = await searchIcons(msg.query, msg.limit);
      return { ok: true, ...result };
    }

    case 'loginToken': {
      await rememberLoginToken(msg.host, msg.token);
      // 面板页已登录：顺手把「设置 → OpenAPI」里的地址和 token 读出来配对
      const state = await getState();
      if (!state.panels.length) {
        try {
          const res = await pairFromLogin(msg.host);
          if (res.ok) return { ok: true, paired: res.host };
        } catch (err) {
          /* 读不到就等用户手动连 */
        }
      }
      return { ok: true };
    }

    case 'probePanel':
      return { ok: true, ...(await probePanel(msg.urls)) };

    case 'createGroup':
      return { ok: true, group: await ensureGroup(msg.title) };

    case 'overlayInit':
      return overlayInit(msg);

    case 'iconPreview':
      return previewIcon(msg.url);

    case 'createItem':
      return { ok: true, ...(await createItem(msg)) };

    case 'quickAdd': {
      const tab = msg.tab && msg.tab.url ? msg.tab : await currentTab();
      return { ok: true, ...(await quickAdd(tab)) };
    }

    case 'bookmarkRoots':
      return { ok: true, roots: await bookmarkRoots() };

    case 'bookmarkBar':
      return { ok: true, roots: await bookmarkBarTree() };

    case 'syncBookmarks':
      return { ok: true, report: await syncBookmarks(msg) };

    case 'openOptions':
      chrome.runtime.openOptionsPage();
      return { ok: true };

    default:
      return { ok: false, error: 'unknown message', code: -99 };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg === SILENT) return false;
  handleMessage(msg).then(sendResponse);
  return true;
});

/* -------------------------------- 命令/菜单 ------------------------------ */

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'save-current') return;
  await quickAdd(tab || (await currentTab()));
});

/* 点扩展图标由 popup（锚在图标下面）承接；这里不再需要 action.onClicked */

function buildMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'sp-save-page', title: '收藏此页面到 Sun-Panel', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'sp-save-link', title: '收藏此链接到 Sun-Panel', contexts: ['link'] });
    chrome.contextMenus.create({ id: 'sp-save-picker', title: '收藏到指定分组…', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'sp-sep', type: 'separator', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'sp-open-options', title: 'Sun-Panel 伴侣设置', contexts: ['page'] });
  });
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'sp-open-options') {
    chrome.runtime.openOptionsPage();
    return;
  }
  if (info.menuItemId === 'sp-save-page') {
    await quickAdd(tab);
    return;
  }
  if (info.menuItemId === 'sp-save-link') {
    const state = await getState();
    try {
      await createItem({
        title: info.selectionText || '链接',
        url: info.linkUrl,
        rootOnly: state.settings.useRootDomain,
        groupId: state.settings.defaultGroupId
      });
      await flashBadge('✓');
      await notify('已收藏链接', info.linkUrl);
    } catch (err) {
      await flashBadge('!', '#D03050');
      await notify('收藏失败', err.message || String(err));
    }
    return;
  }
  if (info.menuItemId === 'sp-save-picker' && tab && tab.id) {
    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'openOverlay' });
    } catch (err) {
      /* 页面没有内容脚本（chrome:// 等）时静默 */
    }
  }
});

/* --------------------------------- 生命周期 ------------------------------- */

chrome.runtime.onInstalled.addListener(async (details) => {
  buildMenus();
  const raw = await storeGet(['settings']);
  if (!raw.settings) await storeSet({ settings: DEFAULT_SETTINGS });
  const stored = raw.settings || {};
  // 升级迁移：老用户没主动选过「内嵌 / 跳转」，默认切到内嵌，标签页才停在新标签页上（书签栏才会显示）
  if (!stored.newTabFrameUserSet && stored.newTabFrame === false) {
    await storeSet({ settings: Object.assign({}, DEFAULT_SETTINGS, stored, { newTabFrame: true }) });
  }
  if (details.reason === 'install') chrome.runtime.openOptionsPage();
});

chrome.runtime.onStartup.addListener(buildMenus);
chrome.action.setBadgeText({ text: '' });
