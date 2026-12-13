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

function showChecking() {
  wrap.style.display = 'block';
  frame.style.display = 'none';
  setupBox.style.display = 'none';
  mainBtn.style.display = 'none';
  cardTitle.innerHTML = '<span class="spin"></span> 正在连接面板…';
  cardDesc.textContent = '探测地址可达性，最慢 2 秒。';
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
  frame.src = url;
}

async function probe(urls) {
  const res = await send({ type: 'probePanel', urls });
  return res.ok && res.reachable !== false && res.url ? res.url : '';
}

async function openPanel(settings, panel) {
  const primary = trimHost(settings.newTabPrimary) || (panel && panel.host) || '';
  const backup = trimHost(settings.newTabBackup);
  const targets = [primary, backup].filter(Boolean);
  if (!targets.length) return showSetup('');

  showChecking();
  const reachable = await probe(targets);
  if (!reachable) return showFail('主地址和备用地址都没响应。', targets[0]);

  if (settings.newTabFrame) return showFrame(reachable);
  location.replace(reachable + '/');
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
