/* Sun-Panel 伴侣 — 设置页（OpenAPI v2） */

const $ = (id) => document.getElementById(id);

const send = (msg) =>
  new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (res) => {
      if (chrome.runtime.lastError) return resolve({ ok: false, error: chrome.runtime.lastError.message });
      resolve(res || { ok: false, error: '无响应' });
    });
  });

function showMsg(id, text, kind) {
  const node = $(id);
  node.className = 'msg ' + (kind || 'ok');
  node.textContent = text;
  clearTimeout(node.__timer);
  if (kind !== 'err') {
    node.__timer = setTimeout(() => {
      node.className = 'msg';
    }, 9000);
  }
}

let state = { panel: null, panels: [], settings: {}, groups: [] };

async function refresh() {
  state = await send({ type: 'state' });
  if (!state.ok && !state.settings) state = { panel: null, panels: [], settings: {}, groups: [] };
  renderConn();
  renderPanels();
  renderGroups();
  renderToggles();
  renderNewTab();
}

/* -------------------------------- 连接信息 -------------------------------- */

function renderConn() {
  const box = $('conn-info');
  box.textContent = '';
  const panel = state.panel;
  const rows = [
    ['状态', panel ? '已连接' : '未连接'],
    ['面板地址', panel ? panel.host : '—'],
    ['面板版本', panel && panel.version ? 'v' + panel.version : '—'],
    ['接口版本', panel ? apiVersionText(panel) : '—'],
    ['分组数量', panel ? String((state.groups || []).length) : '—'],
    ['配对时间', panel && panel.pairedAt ? new Date(panel.pairedAt).toLocaleString() : '—']
  ];
  for (const [k, v] of rows) {
    const kEl = document.createElement('div');
    kEl.className = 'k';
    kEl.textContent = k;
    const vEl = document.createElement('div');
    vEl.textContent = v;
    box.appendChild(kEl);
    box.appendChild(vEl);
  }
  renderApiBadge(panel);
}

function apiVersionText(panel) {
  if (panel.apiVersion === 'v2') return 'OpenAPI V2';
  if (panel.apiVersion === 'v1') return 'OpenAPI V1（旧版接口）';
  return 'OpenAPI V1（未探测，面板可能为旧版）';
}

function renderApiBadge(panel) {
  const badge = $('api-ver');
  if (!badge) return;
  if (!panel) {
    badge.className = 'api-badge none';
    badge.textContent = '未登录';
    badge.title = '尚未连接面板';
    return;
  }
  if (panel.apiVersion === 'v2') {
    badge.className = 'api-badge v2';
    badge.textContent = '当前登录：V2 接口';
    badge.title = '面板 v2.0.3+，正在使用 /openapi/v2 接口';
  } else {
    badge.className = 'api-badge v1';
    badge.textContent = '当前登录：V1 接口';
    badge.title = panel.apiVersion === 'v1' ? '面板不支持 V2，已回退到 /openapi/v1 接口' : '尚未探测到 V2 支持，当前使用 /openapi/v1 接口';
  }
}

function renderPanels() {
  const wrap = $('panels-wrap');
  const box = $('panels');
  const panels = state.panels || [];
  box.textContent = '';
  if (panels.length < 2) {
    wrap.style.display = 'none';
    return;
  }
  wrap.style.display = 'block';
  for (const panel of panels) {
    const row = document.createElement('div');
    row.className = 'panel-row';
    const host = document.createElement('div');
    host.className = 'host';
    host.textContent = panel.host + (panel.version ? ' · v' + panel.version : '');
    row.appendChild(host);
    if (state.panel && state.panel.host === panel.host) {
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = '当前';
      row.appendChild(tag);
    } else {
      const btn = document.createElement('button');
      btn.className = 'btn';
      btn.textContent = '切换';
      btn.addEventListener('click', async () => {
        await send({ type: 'setActive', host: panel.host });
        await refresh();
      });
      row.appendChild(btn);
    }
    box.appendChild(row);
  }
}

/* --------------------------------- 分组 ---------------------------------- */

function fillGroupSelect(select, groups, autoText, value) {
  select.textContent = '';
  const auto = document.createElement('option');
  auto.value = '';
  auto.textContent = autoText;
  select.appendChild(auto);
  for (const group of groups) {
    const option = document.createElement('option');
    option.value = String(group.id);
    option.textContent = group.title;
    select.appendChild(option);
  }
  select.value = value ? String(value) : '';
}

function renderGroups() {
  const groups = state.groups || [];
  const settings = state.settings || {};
  const autoText = groups.length ? '（不指定）' : '（暂无分组，将自动创建 APP）';
  fillGroupSelect($('default-group'), groups, autoText, settings.defaultGroupId);
  fillGroupSelect($('nav-group'), groups, groups.length ? '（用兜底分组）' : '（暂无分组）', settings.navGroupId);
}

/* --------------------------------- 开关 ---------------------------------- */

function renderToggles() {
  const settings = state.settings || {};
  document.querySelectorAll('.toggle[data-key]').forEach((btn) => {
    const key = btn.dataset.key;
    btn.classList.toggle('on', Boolean(settings[key]));
    btn.onclick = async () => {
      const next = !btn.classList.contains('on');
      btn.classList.toggle('on', next);
      const res = await send({ type: 'settings', patch: { [key]: next } });
      if (res.ok) state.settings = res.settings;
    };
  });
}

/* --------------------------------- 事件 ---------------------------------- */

$('recheck').addEventListener('click', async () => {
  await refresh();
  showMsg(
    'conn-msg',
    state.panel
      ? '连接正常：面板 v' + (state.panel.version || '?') + (state.panel.apiVersion === 'v2' ? '（OpenAPI V2）' : '') + '，返回 ' + (state.groups || []).length + ' 个分组。'
      : '还没有连接面板：填地址和 OpenAPI token 连一次。',
    state.panel ? 'ok' : 'warn'
  );
});

$('open-panel').addEventListener('click', () => {
  if (state.panel) chrome.tabs.create({ url: state.panel.host });
});

$('migrate-icons').addEventListener('click', async () => {
  const btn = $('migrate-icons');
  if (!state.panel) return showMsg('conn-msg', '还没有连接面板。', 'warn');
  btn.disabled = true;
  btn.textContent = '正在转存…';
  showMsg('conn-msg', '正在扫描面板里的外链图标并转存到图库，请稍候…', 'warn');
  const res = await send({ type: 'migrateIcons' });
  btn.disabled = false;
  btn.textContent = '外链图标转存图库';
  if (!res.ok) return showMsg('conn-msg', res.error || '转存失败', 'err');
  const r = res.report || {};
  let text = '扫描了 ' + (r.scanned || 0) + ' 张卡片（外链图标 ' + (r.external || 0) + ' 张），成功转存 ' + (r.migrated || 0) + ' 张。';
  if (r.rateLimited) {
    text += '面板未开通 PRO，' + (r.stoppedAt || '上传图库') + '达到限流上限' + (r.retryAfter > 0 ? '，约 ' + r.retryAfter + ' 秒后再点一次继续' : '，稍后再点一次继续') + '。';
  }
  if (r.failed && r.failed.length) {
    text += '失败 ' + r.failed.length + ' 张：' + r.failed.slice(0, 3).map((f) => (f.title || f.group || '') + '（' + f.reason + '）').join('；');
  }
  showMsg('conn-msg', text, r.failed && r.failed.length ? 'warn' : 'ok');
});

$('unpair').addEventListener('click', async () => {
  if (!confirm('断开后会清除已保存的面板地址与 token，确定吗？')) return;
  await send({ type: 'unpair' });
  await refresh();
  showMsg('conn-msg', '已断开连接。', 'warn');
});

async function pairWithToken() {
  const host = $('t-host').value.trim();
  const token = $('t-token').value.trim();
  if (!host) return showMsg('conn-msg', '请填写面板地址，例如 http://192.168.1.5', 'err');
  if (!token) return showMsg('conn-msg', '请填写 OpenAPI token，或点「从已打开的面板页读取」。', 'err');
  const btn = $('pair-token');
  btn.disabled = true;
  btn.textContent = '连接中…';
  const res = await send({ type: 'pairToken', host, token });
  btn.disabled = false;
  btn.textContent = '用 Token 连接';
  if (res.ok) {
    $('t-token').value = '';
    await refresh();
    showMsg('conn-msg', '已连接 ' + res.panel.host + '（v' + (res.panel.version || '?') + (res.panel.apiVersion === 'v2' ? ' · OpenAPI V2' : '') + '），共 ' + (res.groups || []).length + ' 个分组。', 'ok');
  } else {
    showMsg('conn-msg', res.error || '连接失败：确认地址可达、OpenAPI 已开启、token 正确', 'err');
  }
}

$('pair-token').addEventListener('click', pairWithToken);

$('t-token').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') pairWithToken();
});

$('grab-token').addEventListener('click', async () => {
  const host = $('t-host').value.trim();
  if (!host) return showMsg('conn-msg', '先在「面板地址」里填上要读取的面板地址。', 'err');
  const btn = $('grab-token');
  btn.disabled = true;
  btn.textContent = '读取中…';

  // 优先直接读面板「设置 → OpenAPI」里的 token（登录态即可）
  const direct = await send({ type: 'pairFromLogin', host });
  if (direct.ok) {
    btn.disabled = false;
    btn.textContent = '从面板设置读取（需已登录）';
    $('t-token').value = direct.panel.token;
    await refresh();
    showMsg('conn-msg', '已从面板设置读到 OpenAPI 地址与 token，连接成功（v' + (direct.panel.version || '?') + (direct.panel.apiVersion === 'v2' ? ' · OpenAPI V2' : '') + '）。', 'ok');
    return;
  }

  const res = await send({ type: 'grabToken', host });
  btn.disabled = false;
  btn.textContent = '从面板设置读取（需已登录）';
  if (res.ok && res.token) {
    $('t-token').value = res.token;
    showMsg('conn-msg', '已读到 token，正在连接…', 'ok');
    await pairWithToken();
  } else {
    showMsg('conn-msg', direct.error || res.error || '没读到 token：请在该地址的标签页打开面板并刷新一次，或手动复制 token', 'err');
  }
});

$('save-prefs').addEventListener('click', async () => {
  const patch = {
    itemType: 'nav',
    syncMode: 'nav',
    navGroupId: $('nav-group').value ? Number($('nav-group').value) : null,
    defaultGroupId: $('default-group').value ? Number($('default-group').value) : null
  };
  const res = await send({ type: 'settings', patch });
  if (res.ok) {
    state.settings = res.settings;
    showMsg('prefs-msg', '偏好已保存。', 'ok');
  } else {
    showMsg('prefs-msg', res.error || '保存失败', 'err');
  }
});

/* ------------------------------- 新标签页 -------------------------------- */

function renderNewTab() {
  const settings = state.settings || {};
  const panel = state.panel;
  $('nt-primary').value = settings.newTabPrimary || (panel ? panel.host : '');
  $('nt-backup').value = settings.newTabBackup || '';
}

function trimHost(value) {
  return String(value || '')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/openapi(\/v\d+)?$/i, '');
}

$('save-newtab').addEventListener('click', async () => {
  const primary = trimHost($('nt-primary').value);
  const backup = trimHost($('nt-backup').value);
  if (primary && !/^https?:\/\//i.test(primary)) return showMsg('newtab-msg', '主地址要以 http:// 或 https:// 开头', 'err');
  if (backup && !/^https?:\/\//i.test(backup)) return showMsg('newtab-msg', '备用地址要以 http:// 或 https:// 开头', 'err');
  const res = await send({ type: 'settings', patch: { newTabPrimary: primary, newTabBackup: backup } });
  if (!res.ok) return showMsg('newtab-msg', res.error || '保存失败', 'err');
  state.settings = res.settings;
  showMsg('newtab-msg', '已保存：' + (primary || '（未填主地址，会用当前面板地址）'), 'ok');
});

$('test-newtab').addEventListener('click', async () => {
  const urls = [trimHost($('nt-primary').value), trimHost($('nt-backup').value), state.panel ? state.panel.host : ''].filter(Boolean);
  if (!urls.length) return showMsg('newtab-msg', '先填一个面板地址', 'err');
  showMsg('newtab-msg', '正在探测…', 'warn');
  const res = await send({ type: 'probePanel', urls });
  if (res.ok && res.url) showMsg('newtab-msg', '可以连上：' + res.url, 'ok');
  else showMsg('newtab-msg', '这几个地址都没响应：' + urls.join('、'), 'err');
});

$('open-newtab').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('newtab.html') });
});

$('copy-panel').addEventListener('click', async () => {
  const value = trimHost($('nt-primary').value) || (state.panel ? state.panel.host : '');
  if (!value) return showMsg('newtab-msg', '先填一个面板地址', 'err');
  try {
    await navigator.clipboard.writeText(value);
    showMsg('newtab-msg', '已复制：' + value + '（粘到浏览器「主页 / 启动时」设置里即可）', 'ok');
  } catch (err) {
    showMsg('newtab-msg', '复制失败，请手动复制：' + value, 'warn');
  }
});

/* -------------------------------- 书签同步 -------------------------------- */

async function loadTree() {
  const box = $('tree');
  box.textContent = '';
  const res = await send({ type: 'bookmarkRoots' });
  if (!res.ok) {
    box.textContent = '读取书签失败：' + (res.error || '');
    return;
  }
  if (!res.roots.length) {
    box.textContent = '这个浏览器里还没有书签。';
    return;
  }
  for (const root of res.roots) {
    const wrap = document.createElement('div');
    wrap.className = 'root';

    const label = document.createElement('label');
    label.className = 'title';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.value = root.id;
    check.checked = true;
    check.className = 'root-check';
    const name = document.createElement('span');
    name.textContent = root.title;
    label.appendChild(check);
    label.appendChild(name);
    wrap.appendChild(label);

    const folders = document.createElement('div');
    folders.className = 'folders';
    if (!root.folders.length) {
      folders.textContent = '（没有子文件夹）';
    } else {
      for (const folder of root.folders) {
        const chip = document.createElement('span');
        chip.className = 'chip';
        chip.textContent = folder.title + ' · ' + folder.count;
        folders.appendChild(chip);
      }
    }
    wrap.appendChild(folders);
    box.appendChild(wrap);
  }
}

$('reload-tree').addEventListener('click', loadTree);

$('sync').addEventListener('click', async () => {
  const rootIds = Array.from(document.querySelectorAll('.root-check:checked')).map((el) => el.value);
  if (!rootIds.length) return showMsg('sync-msg', '请先勾选要同步的书签目录。', 'err');
  const btn = $('sync');
  btn.disabled = true;
  btn.textContent = '同步中…';
  showMsg('sync-msg', '正在导入，站点较多时需要一会儿…', 'warn');
  const res = await send({ type: 'syncBookmarks', rootIds, onlyNew: true, mode: 'nav' });
  btn.disabled = false;
  btn.textContent = '开始同步';
  if (!res.ok) return showMsg('sync-msg', res.error || '同步失败', 'err');

  const report = res.report || { groups: [], added: 0, skipped: 0, failed: [] };
  const lines = [];
  lines.push('同步到网站导航（按域名去重）：新增 ' + report.added + ' 条，跳过已存在 ' + report.skipped + ' 条。');
  for (const group of report.groups) {
    lines.push('· ' + group.title + '：新增 ' + group.added + '，跳过 ' + group.skipped);
  }
  if (report.failed && report.failed.length) {
    lines.push('失败 ' + report.failed.length + ' 条：');
    for (const item of report.failed.slice(0, 8)) {
      lines.push('  - ' + (item.title || item.folder || '') + '：' + item.reason);
    }
  }
  if (!report.domIndex) {
    lines.push('提示：面板页没开着，只能按唯一标识判重，手工在面板里加过的卡片可能会被再导入一次。');
  }
  showMsg('sync-msg', lines.join('\n'), report.failed && report.failed.length ? 'warn' : 'ok');
  await refresh();
});

refresh().then(loadTree);
const openAppearance = document.getElementById('open-appearance');
if (openAppearance) {
  openAppearance.addEventListener('click', (event) => {
    event.preventDefault();
    chrome.tabs.create({ url: 'chrome://settings/appearance' });
  });
}

