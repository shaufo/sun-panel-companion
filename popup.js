/* Sun-Panel 伴侣 — 工具栏弹窗（锚在扩展图标下面，v2.5.0） */
(() => {
  const $ = (id) => document.getElementById(id);

  function send(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
          else resolve(res || { ok: false, error: 'no response' });
        });
      } catch (err) {
        resolve({ ok: false, error: String(err && err.message ? err.message : err) });
      }
    });
  }

  function toTab(tabId, msg) {
    return new Promise((resolve) => {
      try {
        chrome.tabs.sendMessage(tabId, msg, (res) => {
          if (chrome.runtime.lastError) resolve(null);
          else resolve(res || null);
        });
      } catch (err) {
        resolve(null);
      }
    });
  }

  /* ------------------------------- 小工具 -------------------------------- */

  function rootUrl(url) {
    try {
      const u = new URL(url);
      if (!/^https?:$/.test(u.protocol)) return url;
      return u.origin + '/';
    } catch (err) {
      return url;
    }
  }
  // 地址是不是就只有域名根（没有路径、参数和锚点）
  function isRootUrl(url) {
    try {
      const u = new URL(url);
      if (!/^https?:$/.test(u.protocol)) return true;
      return !u.pathname.replace(/\/+$/, '') && !u.search && !u.hash;
    } catch (err) {
      return true;
    }
  }
  function hostOf(url) {
    try {
      return new URL(url).hostname;
    } catch (err) {
      return '';
    }
  }
  function prefixOf(url) {
    const host = hostOf(url).replace(/^www\./, '');
    return host.split('.')[0] || '';
  }
  function cleanTitle(title, url) {
    let out = String(title || '').replace(/\s+/g, ' ').trim();
    const host = hostOf(url).replace(/^www\./, '');
    const brand = host.split('.')[0] || '';
    out = out.replace(new RegExp('\\s*[-_|·—]\\s*' + brand + '.*$', 'i'), '');
    out = out.replace(new RegExp('^' + brand + '\\s*[-_|·—]\\s*', 'i'), '');
    return out.trim() || String(title || '').trim() || host;
  }

  function setStatus(kind, text) {
    const status = $('status');
    status.className = 'status' + (kind ? ' ' + kind : '');
    $('status-text').textContent = text;
  }
  function showBanner(text, kind, action) {
    const banner = $('banner');
    banner.className = 'banner' + (kind === 'err' ? ' err' : '');
    banner.textContent = text;
    if (action) {
      const btn = document.createElement('button');
      btn.className = 'act';
      btn.textContent = action.text;
      btn.onclick = action.onClick;
      banner.appendChild(btn);
    }
    banner.style.display = 'flex';
  }
  function hideBanner() {
    $('banner').style.display = 'none';
  }

  /* -------------------------------- 状态 --------------------------------- */

  let tab = null;
  let settings = {};
  let groups = [];
  let iconUrl = '';
  let iconSave = true;
  let iconFromPage = false;
  let autoPairTried = false;

  function showUnpaired(reason) {
    setStatus('bad', '未连接面板');
    const loading = $('loading');
    loading.style.display = 'block';
    loading.textContent = reason || '还没有连接 Sun-Panel';
    $('content').style.display = 'none';
    const old = document.getElementById('unpaired-tip');
    if (old) old.remove();
    const tip = document.createElement('div');
    tip.id = 'unpaired-tip';
    tip.style.cssText = 'margin-top:12px;display:flex;gap:8px;justify-content:center';

    const retry = document.createElement('button');
    retry.className = 'btn primary';
    retry.style.cssText = 'flex:none;padding:8px 14px';
    retry.textContent = '重新读取面板设置';
    retry.onclick = () => {
      tip.remove();
      autoPairTried = false;
      init();
    };

    const go = document.createElement('button');
    go.className = 'btn';
    go.style.cssText = 'flex:none;padding:8px 14px';
    go.textContent = '手动设置';
    go.onclick = () => {
      chrome.runtime.openOptionsPage();
      window.close();
    };

    tip.appendChild(retry);
    tip.appendChild(go);
    loading.after(tip);
  }

  $('open-options').onclick = () => {
    chrome.runtime.openOptionsPage();
    window.close();
  };
  $('cancel').onclick = () => window.close();
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') window.close();
  });

  /* 扩展页是安全上下文，http 站点的图标会被混合内容拦掉，失败时让后台取成 data URL */
  function withPreview(img, url, onFail) {
    let tried = false;
    img.onerror = async () => {
      if (!tried) {
        tried = true;
        const res = await send({ type: 'iconPreview', url });
        if (res && res.ok && res.dataUrl) {
          img.src = res.dataUrl;
          return;
        }
      }
      if (onFail) onFail();
    };
  }

  function paintIcon() {
    const box = $('icon-box');
    box.textContent = '';
    if (!iconUrl) {
      const letter = document.createElement('div');
      letter.className = 'letter';
      letter.textContent = ($('title').value || '?').charAt(0).toUpperCase();
      box.appendChild(letter);
      $('icon-hint').textContent = '不设图标，面板显示标题首字';
      return;
    }
    const img = document.createElement('img');
    img.alt = '';
    img.src = iconUrl;
    withPreview(img, iconUrl, () => {
      box.textContent = '';
      const letter = document.createElement('div');
      letter.className = 'letter';
      letter.textContent = ($('title').value || '?').charAt(0).toUpperCase();
      box.appendChild(letter);
    });
    box.appendChild(img);
    $('icon-hint').textContent = iconSave ? '保存时会把图标存进面板图库' : '图标用外链地址';
  }

  function setIcon(url, save, fromPage) {
    iconUrl = String(url || '').trim();
    iconSave = Boolean(iconUrl) && Boolean(save);
    iconFromPage = Boolean(iconUrl) && Boolean(fromPage);
    $('picker').style.display = 'none';
    paintIcon();
  }

  /* -------------------------------- 图标选择 ------------------------------ */

  let siteIcons = [];

  $('icon-open').onclick = () => {
    const picker = $('picker');
    if (picker.style.display === 'block') {
      picker.style.display = 'none';
      return;
    }
    picker.style.display = 'block';
    openPicker('site');
  };

  function tabRow(active, items) {
    const seg = document.createElement('div');
    seg.className = 'seg';
    for (const item of items) {
      const btn = document.createElement('button');
      btn.textContent = item.text;
      if (item.key === active) btn.className = 'active';
      btn.onclick = () => openPicker(item.key);
      seg.appendChild(btn);
    }
    return seg;
  }

  function iconGrid(list, onPick) {
    const grid = document.createElement('div');
    grid.className = 'grid';
    for (const item of list) {
      const cell = document.createElement('button');
      cell.className = 'icon-item';
      cell.title = item.url;
      const img = document.createElement('img');
      img.src = item.url;
      img.alt = '';
      withPreview(img, item.url);
      cell.appendChild(img);
      cell.onclick = () => onPick(item.url);
      grid.appendChild(cell);
    }
    return grid;
  }

  function footerLink(text, onClick) {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;justify-content:flex-end;margin-top:6px';
    const btn = document.createElement('button');
    btn.className = 'linkbtn';
    btn.textContent = text;
    btn.onclick = onClick;
    wrap.appendChild(btn);
    return wrap;
  }

  async function openPicker(kind) {
    const picker = $('picker');
    picker.textContent = '';
    picker.appendChild(tabRow(kind, [
      { key: 'site', text: '站点图标' },
      { key: 'search', text: '搜索图标' },
      { key: 'link', text: '图片链接' }
    ]));

    if (kind === 'site') {
      const list = siteIcons.length ? siteIcons : [];
      if (!list.length) {
        const empty = document.createElement('div');
        empty.className = 'empty';
        empty.textContent = '这个页面没有声明图标，试试搜索图标或贴图片链接';
        picker.appendChild(empty);
      } else {
        picker.appendChild(iconGrid(list, (url) => setIcon(url, settings.saveIcon !== false, true)));
      }
      picker.appendChild(footerLink('不要图标', () => setIcon('', false)));
      return;
    }

    if (kind === 'link') {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:6px;margin-top:8px';
      const input = document.createElement('input');
      input.type = 'text';
      input.placeholder = 'https://example.com/icon.png';
      input.spellcheck = false;
      const ok = document.createElement('button');
      ok.className = 'btn';
      ok.style.cssText = 'flex:none;padding:6px 12px';
      ok.textContent = '使用';
      ok.onclick = () => setIcon(input.value, settings.saveIcon !== false);
      row.appendChild(input);
      row.appendChild(ok);
      picker.appendChild(row);
      input.focus();
      return;
    }

    /* 搜索图标 */
    const box = document.createElement('div');
    box.style.marginTop = '8px';
    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = '搜索图标：github、音乐、docker…';
    input.spellcheck = false;
    const result = document.createElement('div');
    result.className = 'grid';

    async function search() {
      const query = input.value.trim();
      if (!query) return;
      result.textContent = '';
      const loading = document.createElement('div');
      loading.className = 'empty';
      loading.textContent = '搜索中…';
      result.appendChild(loading);
      const res = await send({ type: 'searchIcons', query, limit: 18 });
      result.textContent = '';
      if (!res.ok || !res.icons || !res.icons.length) {
        const empty = document.createElement('div');
        empty.className = 'empty';
        empty.textContent = res.error || '没搜到，换个关键词试试';
        result.appendChild(empty);
        return;
      }
      const list = res.icons.map((i) => ({ url: i.url }));
      const grid = iconGrid(list, (url) => setIcon(url, false));
      while (grid.firstChild) result.appendChild(grid.firstChild);
    }

    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') search();
    });
    box.appendChild(input);
    box.appendChild(result);
    picker.appendChild(box);
    input.focus();
  }

  /* ------------------------------- 初始化 -------------------------------- */

  function renderGroups() {
    const select = $('group');
    select.textContent = '';
    for (const group of groups) {
      const opt = document.createElement('option');
      opt.value = String(group.id);
      opt.textContent = group.title;
      select.appendChild(opt);
    }
    const wanted = settings.navGroupId || settings.defaultGroupId;
    if (wanted && groups.some((g) => String(g.id) === String(wanted))) select.value = String(wanted);
  }

  function renderTitle(title) {
    const input = $('title');
    input.value = String(title || '').slice(0, 20);
    $('title-counter').textContent = input.value.length + '/20';
    input.oninput = () => {
      if (input.value.length > 20) input.value = input.value.slice(0, 20);
      $('title-counter').textContent = input.value.length + '/20';
      if (!iconUrl) paintIcon();
    };
  }

  function setTitle(text) {
    $('title').value = String(text || '').slice(0, 20);
    $('title-counter').textContent = $('title').value.length + '/20';
    if (!iconUrl) paintIcon();
  }

  $('chip-page').onclick = () => setTitle(cleanTitle(tab ? tab.title : '', tab ? tab.url : ''));
  $('chip-prefix').onclick = () => setTitle(prefixOf(tab ? tab.url : ''));
  $('chip-host').onclick = () => setTitle(hostOf(tab ? tab.url : ''));

  // 地址：默认给主域名，可一键切回当前页的完整地址
  function syncUrlChips() {
    const value = $('url').value.trim();
    const full = tab ? tab.url : '';
    $('chip-url-full').classList.toggle('active', Boolean(full) && value === full);
    $('chip-url-root').classList.toggle('active', Boolean(full) && value === rootUrl(full));
  }
  function setUrl(value) {
    $('url').value = value;
    syncUrlChips();
  }
  $('chip-url-full').onclick = () => {
    if (!tab) return;
    setUrl(tab.url);
    $('url').focus();
  };
  $('chip-url-root').onclick = () => {
    if (!tab) return;
    setUrl(rootUrl(tab.url));
    $('url').focus();
  };
  $('url').oninput = syncUrlChips;

  function renderNewGroup() {
    $('new-group').onclick = () => {
      if ($('new-group-form')) return;
      const form = document.createElement('div');
      form.id = 'new-group-form';
      form.style.cssText = 'display:flex;gap:6px;margin-bottom:6px';
      const input = document.createElement('input');
      input.type = 'text';
      input.placeholder = '新分组名称（20 字以内）';
      const ok = document.createElement('button');
      ok.className = 'btn';
      ok.style.cssText = 'flex:none;padding:6px 12px';
      ok.textContent = '创建';
      ok.onclick = async () => {
        const name = input.value.trim();
        if (!name) return;
        const res = await send({ type: 'createGroup', title: name });
        if (!res.ok) return showBanner(res.error || '创建失败', 'err');
        groups.push(res.group);
        renderGroups();
        $('group').value = String(res.group.id);
        form.remove();
        showBanner('已创建分组「' + res.group.title + '」');
      };
      form.appendChild(input);
      form.appendChild(ok);
      $('group').parentElement.insertBefore(form, $('group'));
      input.focus();
    };
  }

  async function save(force) {
    const btn = $('save');
    const url = $('url').value.trim();
    if (!url) return showBanner('地址不能为空', 'err');
    if (!/^https?:\/\//i.test(url)) return showBanner('地址需要以 http(s):// 开头', 'err');
    btn.disabled = true;
    btn.textContent = '保存中…';
    const res = await send({
      type: 'createItem',
      title: $('title').value.trim() || cleanTitle(tab ? tab.title : '', url),
      url,
      description: $('desc').value.trim(),
      groupId: Number($('group').value) || null,
      rootOnly: isRootUrl(url),
      iconUrl,
      iconSave,
      iconPageIcon: iconFromPage,
      skipDedupe: Boolean(force)
    });
    if (res.ok) {
      btn.textContent = '已保存 ✓';
      if (res.iconUploaded) setStatus('ok', '已保存 · 图标入图库');
      else if (res.iconError) setStatus('bad', '已保存 · 图标未入图库（外链）');
      else setStatus('ok', '已保存');
      setTimeout(() => window.close(), res.iconError ? 1400 : 600);
      return;
    }
    btn.disabled = false;
    btn.textContent = '保存到面板';
    if (res.code === 2001) {
      btn.disabled = true;
      btn.textContent = '已在面板里';
      showBanner(res.error, 'warn', {
        text: '仍然添加',
        onClick: () => {
          hideBanner();
          save(true);
        }
      });
      return;
    }
    showBanner(res.error || '保存失败', 'err');
  }

  $('save').onclick = () => save(false);

  async function init() {
    const tabs = await new Promise((resolve) => {
      chrome.tabs.query({ active: true, currentWindow: true }, (list) => resolve(list || []));
    });
    tab = tabs[0] || null;
    if (!tab || !/^https?:/i.test(tab.url || '')) {
      $('loading').textContent = '这个页面不能收藏（只支持 http / https 页面）';
      setStatus('bad', '不支持的页面');
      return;
    }

    $('url').value = rootUrl(tab.url);
    syncUrlChips();
    renderTitle(cleanTitle(tab.title, tab.url));
    renderNewGroup();

    const boot = await send({ type: 'overlayInit', url: tab.url, title: tab.title });
    if (!boot.ok) {
      if (boot.error === 'not-paired') {
        if (!autoPairTried) {
          autoPairTried = true;
          setStatus('', '正在读取面板设置…');
          $('loading').style.display = 'block';
          $('loading').textContent = '正在从已登录的面板读取 OpenAPI 地址和 token…';
          $('content').style.display = 'none';
          const auto = await send({ type: 'pairFromAnyPanel' });
          if (auto.ok) {
            await init();
            return;
          }
          showUnpaired(auto.error);
          return;
        }
        showUnpaired('');
      } else {
        setStatus('bad', '连接失败');
        $('loading').style.display = 'block';
        $('loading').textContent = '无法连接面板：' + boot.error;
      }
      return;
    }

    setStatus('ok', '已连接' + (boot.version ? ' · v' + boot.version : '') + (boot.apiVersion === 'v2' ? ' · V2' : ''));
    settings = boot.settings || {};
    groups = boot.groups || [];
    renderGroups();

    $('loading').style.display = 'none';
    $('content').style.display = 'block';
    $('save').disabled = false;

    if (boot.duplicate) {
      showBanner('面板里已有：' + (boot.duplicate.title || boot.duplicate.url) + (boot.duplicate.groupTitle ? '（' + boot.duplicate.groupTitle + '）' : ''), 'warn', {
        text: '仍然添加',
        onClick: () => {
          hideBanner();
          save(true);
        }
      });
      $('save').disabled = true;
      $('save').textContent = '已在面板里';
    }

    /* 图标：优先用当前页声明的那几个 */
    const info = await toTab(tab.id, { type: 'pageIcons' });
    if (info && info.ok && Array.isArray(info.icons) && info.icons.length) {
      siteIcons = info.icons;
      iconUrl = siteIcons[0].url;
    } else {
      const single = await toTab(tab.id, { type: 'pageInfo' });
      siteIcons = single && single.icon ? [{ url: single.icon }] : [];
      iconUrl = siteIcons.length ? siteIcons[0].url : rootUrl(tab.url) + 'favicon.ico';
    }
    iconSave = settings.saveIcon !== false;
    iconFromPage = Boolean(iconUrl);
    paintIcon();
  }

  init();
})();
