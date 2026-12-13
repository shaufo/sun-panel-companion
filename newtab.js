/* Sun-Panel 伴侣 — 新标签页 */

const $ = (id) => document.getElementById(id);
const wrap = $('wrap');
const cardTitle = $('card-title');
const cardDesc = $('card-desc');
const setupBox = $('setup');
const hostInput = $('host');
const tokenInput = $('token');
const mainBtn = $('main-btn');
const optBtn = $('opt-btn');
const note = $('note');
const frame = $('frame');
const bmBar = $('bm-bar');
const bmItems = $('bm-items');
const bmMore = $('bm-more');
const bmMenu = $('bm-menu');

const BAR_HEIGHT = 34;

const send = (msg) =>
  new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (res) => {
        if (chrome.runtime.lastError) return resolve({ ok: false, error: chrome.runtime.lastError.message });
        resolve(res || { ok: false, error: 'no response' });
      });
    } catch (err) {
      resolve({ ok: false, error: String((err && err.message) || err) });
    }
  });

let panelTarget = '';
let barVisible = false;

function pad(n) {
  return String(n).padStart(2, '0');
}

function tick() {
  const now = new Date();
  $('clock').textContent = pad(now.getHours()) + ':' + pad(now.getMinutes());
  const week = ['日', '一', '二', '三', '四', '五', '六'][now.getDay()];
  $('date').textContent = now.getFullYear() + ' 年 ' + (now.getMonth() + 1) + ' 月 ' + now.getDate() + ' 日 · 星期' + week;
}
tick();
setInterval(tick, 15000);

function showNote(text, kind) {
  note.className = 'note ' + (kind || 'err');
  note.textContent = text;
}

function clearNote() {
  note.className = 'note';
  note.textContent = '';
}

function trimHost(value) {
  return String(value || '')
    .trim()
    .replace(/^["'<\s]+|["'>\s]+$/g, '')
    .replace(/\/+$/, '')
    .replace(/\/openapi(\/v\d+)?$/i, '')
    .replace(/\/api$/i, '');
}

function applyLayout() {
  frame.style.top = barVisible ? BAR_HEIGHT + 'px' : '0px';
}

/* ------------------------------ 书签栏（Chrome 原生样式） ------------------------------ */

const FOLDER_SVG =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round">' +
  '<path d="M1.9 4.3c0-.5.4-.9.9-.9h3l1.4 1.6h5a.9.9 0 0 1 .9.9v6a.9.9 0 0 1-.9.9H2.8a.9.9 0 0 1-.9-.9z"/></svg>';
const NEXT_SVG = '<svg viewBox="0 0 16 16" fill="currentColor"><path d="M6.1 3.6 10.6 8l-4.5 4.4-.8-.8L8.9 8 5.3 4.4z"/></svg>';

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

// Chrome 自带的 favicon 服务，比去抓网站 favicon.ico 稳得多
function faviconUrl(url) {
  try {
    return chrome.runtime.getURL('/_favicon/?pageUrl=' + encodeURIComponent(url) + '&size=16');
  } catch (err) {
    return '';
  }
}

function faviconEl(url, title, className) {
  const img = document.createElement('img');
  img.className = className || 'bm-fav';
  img.src = faviconUrl(url);
  img.alt = '';
  img.addEventListener('error', () => {
    const box = document.createElement('span');
    box.className = 'bm-letter';
    box.style.background = letterColor(title || url);
    box.textContent = (String(title || url || '?').trim().charAt(0) || '?');
    if (img.parentNode) img.parentNode.replaceChild(box, img);
  });
  return img;
}

function letterColor(text) {
  const palette = ['#1a73e8', '#188038', '#d93025', '#f09300', '#9334e6', '#12a4af', '#5f6368'];
  let sum = 0;
  for (let i = 0; i < String(text).length; i++) sum += String(text).charCodeAt(i);
  return palette[sum % palette.length];
}

function closeMenu() {
  closeFlyouts(0);
  bmMenu.style.display = 'none';
  bmMenu.innerHTML = '';
  delete bmMenu.dataset.anchor;
}

function placeMenu(anchor) {
  const rect = anchor.getBoundingClientRect();
  bmMenu.style.display = 'block';
  const width = bmMenu.offsetWidth;
  bmMenu.style.left = Math.max(4, Math.min(rect.left, window.innerWidth - width - 4)) + 'px';
  bmMenu.style.top = Math.round(rect.bottom) + 'px';
}

/* 子目录不再是缩进展开，而是在行的右侧弹出一个小菜单，跟原生一致 */
let flyouts = [];
let pointerX = 0;
let pointerY = 0;

function closeFlyouts(from) {
  const keep = typeof from === 'number' ? from : 0;
  while (flyouts.length > keep) {
    const box = flyouts.pop();
    if (box && box.parentNode) box.parentNode.removeChild(box);
  }
}

function openFlyout(rowEl, items, index) {
  closeFlyouts(index);
  if (!items || !items.length) return null;
  const box = document.createElement('div');
  box.className = 'bm-menu bm-flyout';
  box.style.display = 'block';
  buildRows(items, index + 1, box);
  document.body.appendChild(box);

  const rowRect = rowEl.getBoundingClientRect();
  const parent = index === 0 ? bmMenu : flyouts[index - 1];
  const parentRect = (parent || bmMenu).getBoundingClientRect();
  const width = box.offsetWidth;
  const height = box.offsetHeight;
  let left = rowRect.right + 4;
  if (left + width > window.innerWidth - 6) left = parentRect.left - width - 4;
  left = Math.max(4, Math.min(left, window.innerWidth - width - 4));
  let top = rowRect.top - 6;
  if (top + height > window.innerHeight - 6) top = window.innerHeight - height - 6;
  top = Math.max(4, top);
  box.style.left = Math.round(left) + 'px';
  box.style.top = Math.round(top) + 'px';

  flyouts[index] = box;
  // 鼠标离开这一层：既不在触发它的那一行、也不在更深的弹出层上，就把它（含更深层）收掉
  box.addEventListener('mouseleave', () => {
    setTimeout(() => {
      let hit = null;
      try {
        hit = document.elementFromPoint(pointerX, pointerY);
      } catch (err) {
        hit = null;
      }
      if (hit && rowEl.contains(hit)) return;
      if (hit && flyouts.some((one, i) => one && i > index && one.contains(hit))) return;
      closeFlyouts(index);
    }, 160);
  });
  return box;
}

document.addEventListener('mousemove', (event) => {
  pointerX = event.clientX;
  pointerY = event.clientY;
}, { passive: true });

function buildRows(items, level, container, withHeading) {
  for (const item of items) {
    const row = document.createElement('button');
    row.className = 'bm-row';
    if (item.kind === 'folder') {
      row.appendChild(iconEl(FOLDER_SVG, 'bm-ico'));
    } else {
      row.appendChild(faviconEl(item.url, item.title, 'bm-fav'));
    }
    const label = document.createElement('span');
    label.className = 'bm-t';
    label.textContent = item.title;
    row.appendChild(label);
    if (item.kind === 'folder') row.appendChild(iconEl(NEXT_SVG, 'bm-next'));

    if (item.kind === 'folder') {
      const sub = () => openFlyout(row, item.items || [], level);
      row.addEventListener('click', (event) => {
        event.stopPropagation();
        sub();
      });
      // 跟原生一样，鼠标停在目录行上，子目录就从右边弹出来
      row.addEventListener('mouseenter', sub);
    } else {
      row.addEventListener('click', (event) => {
        event.stopPropagation();
        closeMenu();
        location.href = item.url;
      });
      // 停在普通书签上，深一层的弹出菜单收掉（自己所在那层保留）
      row.addEventListener('mouseenter', () => closeFlyouts(level));
    }
    container.appendChild(row);
  }
  if (!items.length && withHeading) {
    const empty = document.createElement('div');
    empty.className = 'bm-empty';
    empty.textContent = '这个目录是空的';
    container.appendChild(empty);
  }
}

function iconEl(svg, className) {
  const box = document.createElement('span');
  box.className = className;
  box.innerHTML = svg;
  return box;
}

function openMenu(anchor, items, heading) {
  closeFlyouts(0);
  bmMenu.innerHTML = '';
  if (heading) {
    const head = document.createElement('div');
    head.className = 'bm-empty';
    head.textContent = heading;
    bmMenu.appendChild(head);
  }
  buildRows(items, 0, bmMenu, Boolean(heading));
  placeMenu(anchor);
}

/* 溢出折叠：放不下的书签收进 » 菜单，跟 Chrome 一样 */
let visibleChips = [];
let hiddenItems = [];

function layoutOverflow() {
  if (!barVisible || !visibleChips.length) return;
  const box = bmItems.clientWidth;
  // 新标签页可能是后台预渲染的，这时宽度还是 0：先全部露出来，等真正显示再算
  if (box < 60) return;

  for (const chip of visibleChips) chip.style.display = '';
  bmMore.style.display = 'none';
  hiddenItems = [];

  const available = box - 26;
  let used = 0;
  for (const chip of visibleChips) {
    const width = chip.offsetWidth + 1;
    if (used + width > available) {
      chip.style.display = 'none';
      hiddenItems.push(chip.__item);
    } else {
      used += width;
    }
  }
  if (hiddenItems.length) bmMore.style.display = 'flex';
}

function renderBar(roots) {
  const primary = roots.find((root) => root.id === '1') || roots[0];
  const others = roots.filter((root) => root !== primary && (root.items || []).length);
  bmItems.innerHTML = '';
  visibleChips = [];

  for (const item of primary.items || []) {
    const chip = document.createElement('button');
    chip.className = 'bm-chip';
    chip.__item = item;
    if (item.kind === 'folder') {
      chip.appendChild(iconEl(FOLDER_SVG, 'bm-ico'));
    } else {
      chip.appendChild(faviconEl(item.url, item.title, 'bm-fav'));
    }
    const label = document.createElement('span');
    label.className = 'bm-t';
    label.textContent = item.title;
    chip.appendChild(label);
    if (item.kind === 'url') chip.title = item.url;
    chip.addEventListener('click', (event) => {
      event.stopPropagation();
      if (item.kind === 'folder') {
        if (bmMenu.dataset.anchor === item.id) return closeMenu();
        closeMenu();
        bmMenu.dataset.anchor = item.id;
        openMenu(chip, item.items || [], item.title);
        return;
      }
      closeMenu();
      location.href = item.url;
    });
    // 目录菜单开着时，鼠标移到别的目录直接切过去（跟 Chrome 一样）
    chip.addEventListener('mouseenter', () => {
      if (item.kind !== 'folder') return;
      if (bmMenu.style.display !== 'block') return;
      if (bmMenu.dataset.anchor === item.id) return;
      bmMenu.dataset.anchor = item.id;
      openMenu(chip, item.items || [], item.title);
    });
    bmItems.appendChild(chip);
    visibleChips.push(chip);
  }

  if (others.length) {
    const chip = document.createElement('button');
    chip.className = 'bm-chip';
    chip.appendChild(iconEl(FOLDER_SVG, 'bm-ico'));
    const label = document.createElement('span');
    label.className = 'bm-t';
    label.textContent = '其他书签';
    chip.appendChild(label);
    chip.__item = { kind: 'folder', id: 'others', title: '其他书签', items: others.flatMap((root) => root.items || []) };
    chip.addEventListener('click', (event) => {
      event.stopPropagation();
      closeMenu();
      bmMenu.dataset.anchor = 'others';
      openMenu(chip, chip.__item.items, '其他书签');
    });
    chip.addEventListener('mouseenter', () => {
      if (bmMenu.style.display !== 'block' || bmMenu.dataset.anchor === 'others') return;
      bmMenu.dataset.anchor = 'others';
      openMenu(chip, chip.__item.items, '其他书签');
    });
    bmItems.appendChild(chip);
    visibleChips.push(chip);
  }

  barVisible = true;
  bmBar.style.display = 'flex';
  applyLayout();
  scheduleOverflow();
}

function openMore() {
  if (!hiddenItems.length) return;
  if (bmMenu.style.display === 'block' && bmMenu.dataset.anchor === 'more') return;
  closeMenu();
  bmMenu.dataset.anchor = 'more';
  openMenu(bmMore, hiddenItems, '');
}

bmMore.addEventListener('click', (event) => {
  event.stopPropagation();
  if (bmMenu.style.display === 'block' && bmMenu.dataset.anchor === 'more') return closeMenu();
  openMore();
});
// 目录菜单开着时，鼠标移到 » 也直接切过去（跟原生一样）
bmMore.addEventListener('mouseenter', () => {
  if (bmMenu.style.display !== 'block') return;
  openMore();
});

/* 点空白处收起；面板在 iframe 里，里面的点击传不到这边，所以鼠标一进面板就收 */
bmMenu.addEventListener('click', (event) => event.stopPropagation());
document.addEventListener('click', closeMenu);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeMenu();
});
frame.addEventListener('mouseenter', closeMenu);
frame.addEventListener('pointerdown', closeMenu);
window.addEventListener('blur', () => {
  setTimeout(() => {
    if (document.activeElement === frame) closeMenu();
  }, 0);
});
window.addEventListener('resize', () => {
  closeMenu();
  layoutOverflow();
});

/* 预渲染的新标签页要等真正显示出来才有宽度，这里多次补算 */
function scheduleOverflow() {
  layoutOverflow();
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(layoutOverflow);
  setTimeout(layoutOverflow, 80);
  setTimeout(layoutOverflow, 400);
}

window.addEventListener('load', scheduleOverflow);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) scheduleOverflow();
});
if (typeof ResizeObserver === 'function') {
  const observer = new ResizeObserver(() => layoutOverflow());
  observer.observe(bmItems);
}

/* ------------------------------- 面板展示 ------------------------------- */

function showSetup(reason) {
  wrap.style.display = 'block';
  frame.style.display = 'none';
  cardTitle.textContent = reason ? '面板没连上' : '先连接一次 Sun-Panel';
  cardDesc.textContent = reason
    ? reason + '，可以直接在下面重新填，也可以先打开扩展设置改。'
    : '填一次地址和 OpenAPI token，以后每次新标签页都直接进面板。';
  setupBox.style.display = 'block';
  mainBtn.style.display = 'inline-block';
  mainBtn.textContent = '连接并打开';
  mainBtn.disabled = false;
}

function showFail(reason, target) {
  wrap.style.display = 'block';
  frame.style.display = 'none';
  setupBox.style.display = 'none';
  cardTitle.textContent = '面板暂时打不开';
  cardDesc.textContent = reason;
  mainBtn.style.display = 'inline-block';
  mainBtn.textContent = '重试';
  mainBtn.disabled = false;
  showNote('地址：' + target + '（确认面板在运行、地址没变，或到扩展设置里换地址）', 'err');
}

function showFrame(url) {
  wrap.style.display = 'none';
  frame.style.display = 'block';
  applyLayout();
  if (frame.src !== url + '/') frame.src = url + '/';
}

async function probe(urls) {
  const res = await send({ type: 'probePanel', urls });
  return res.ok && res.reachable !== false && res.url ? res.url : '';
}

async function lastGoodTarget(targets) {
  try {
    const got = await chrome.storage.local.get('lastGoodTab');
    const last = got && got.lastGoodTab;
    const fresh = last && Date.now() - (Number(last.ts) || 0) < 30 * 60 * 1000;
    if (fresh && targets.indexOf(last.url) !== -1) return last.url;
  } catch (err) {
    /* 读不到缓存就当没有 */
  }
  return '';
}

async function openPanel(settings, panel) {
  const primary = trimHost(settings.newTabPrimary) || (panel && panel.host) || '';
  const backup = trimHost(settings.newTabBackup);
  const targets = [primary, backup].filter(Boolean);
  if (!targets.length) return showSetup('');
  panelTarget = primary || targets[0];

  const trusted = await lastGoodTarget(targets);

  // 跳转模式：先确认能通再走，免得跳到错误页
  if (settings.newTabFrame === false) {
    const reachable = trusted || (await probe(targets));
    if (!reachable) return showFail('主地址和备用地址都没响应。', targets[0]);
    panelTarget = reachable;
    try {
      await chrome.storage.local.set({ lastGoodTab: { url: reachable, ts: Date.now() } });
    } catch (err) {
      /* 存不进去不影响打开 */
    }
    return location.replace(reachable + '/');
  }

  // 内嵌模式：先用上次验证过的地址（没有就直接用主地址）立刻开画，探测在后台悄悄做
  showFrame(trusted || panelTarget);
  if (trusted) return;

  probe(targets).then((reachable) => {
    if (!reachable) return showFail('主地址和备用地址都没响应。', targets[0]);
    panelTarget = reachable;
    try {
      chrome.storage.local.set({ lastGoodTab: { url: reachable, ts: Date.now() } });
    } catch (err) {
      /* 忽略 */
    }
    if (frame.src !== reachable + '/') frame.src = reachable + '/';
  });
}

async function boot() {
  const state = await send({ type: 'state' });
  const settings = (state && state.settings) || {};
  const panel = state && state.panel;

  if (settings.newTabEnabled === false) {
    wrap.style.display = 'block';
    frame.style.display = 'none';
    cardTitle.textContent = '新标签页接管已关闭';
    cardDesc.textContent = '扩展里的「设为新标签页」被关掉了，但 Chrome 仍然会打开这个页面。到设置里重新打开即可恢复跳转；想彻底恢复 Chrome 默认新标签页，需要卸载扩展。';
    setupBox.style.display = 'none';
    mainBtn.style.display = 'none';
    return;
  }

  // 只有内嵌模式才需要自己画书签栏（跳转模式会离开这个页面）
  if (settings.newTabFrame !== false && settings.newTabBookmarkBar !== false) {
    send({ type: 'bookmarkBar' })
      .then((res) => {
        if (res && res.ok && res.roots && res.roots.length) renderBar(res.roots);
      })
      .catch(() => {});
  }

  openPanel(settings, panel);
}

mainBtn.addEventListener('click', async () => {
  const host = trimHost(hostInput.value);
  const token = tokenInput.value.trim();
  if (host && token) {
    clearNote();
    mainBtn.disabled = true;
    mainBtn.textContent = '连接中…';
    const res = await send({ type: 'pairToken', host, token });
    if (!res.ok) {
      mainBtn.disabled = false;
      mainBtn.textContent = '连接并打开';
      showNote(res.code === 404 ? '这个地址没有 OpenAPI 接口，检查地址是不是面板根地址。' : res.error || '连接失败', 'err');
      return;
    }
    clearNote();
    const state = await send({ type: 'state' });
    return openPanel((state && state.settings) || {}, state && state.panel);
  }
  if (host && !token) {
    // 只有地址也允许：用已有 token 碰碰运气
    const res = await send({ type: 'pairToken', host, token: '' });
    if (res.ok) {
      const state = await send({ type: 'state' });
      return openPanel((state && state.settings) || {}, state && state.panel);
    }
    showNote('这个面板需要 token：面板「系统应用 → 设置 → OpenAPI」里复制一长串 token 填进来。', 'err');
    return;
  }
  const state = await send({ type: 'state' });
  return openPanel((state && state.settings) || {}, state && state.panel);
});

optBtn.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

boot();
