# Sun-Panel 伴侣（Chrome 扩展）

把 [AnGe-Panel](https://github.com/liandu2024/AnGe-Panel) 里那套「随手收藏」的体验，搬到你自己的 [Sun-Panel](https://github.com/hslr-s/sun-panel) 上。

扩展只走 Sun-Panel **官方 OpenAPI**（`/openapi/v1/...`，面板 v1.7 起提供，v2 继续支持），用「面板地址 + OpenAPI token」连接，不需要账号密码，也不碰面板内部接口。

---

## 为什么是 OpenAPI

Sun-Panel v2 的面板前端接口（老版本里的 `/api/panel/itemIcon/...`）对扩展不开放，直接调会 404 —— 这也是之前用登录 token 连接时报 `HTTP 404` 的原因。官方开放出来、能稳定长期使用的只有 OpenAPI，所以从 v2.0.0 起扩展整体切到 OpenAPI。

代价是 OpenAPI 的能力边界比较窄：它只有「建卡片 / 查唯一标识 / 改卡片 / 建分组 / 列分组 / 读版本」，没有删除卡片、列全部卡片、设置打开方式或文字图标的接口。所以扩展能做到的事和做不到的事都在下面写清楚了。

## 功能对照

| AnGe-Panel 功能 | 本扩展 | 说明 |
| --- | --- | --- |
| 零配置配对 | ✅ | 浏览器里有已登录的面板页时，直接读「设置 → OpenAPI」的 token 自动连；也可手动填 |
| Token 登录 | ✅ | 地址 + OpenAPI token，token 格式自动清洗 |
| Alt+S 收藏当前页 | ✅ | 快捷键可在 `chrome://extensions/shortcuts` 改 |
| 收根域名 | ✅ | 只保留「网站导航」：统一收根域名、按域名去重（v2.4.0 去掉了网页收藏） |
| 一键提取标题 / 域名 | ✅ | 浮层和弹窗都有「提取标题 / 域名前缀 / 域名」三个小按钮，标题会自动剥掉「- 站点名」尾巴 |
| 图标抓取 | ✅ | 列出页面声明的全部图标挑最大的；v2.3.0 起由浏览器下载后传进面板图库，面板不必出网 |
| 搜索图标 | ✅ | 面板里那套「搜索图标」搬进浮层：Iconify 检索，中英文关键词都行，选中按 SVG 外链写入 |
| 自定义图标链接 | ✅ | 也能贴任意 png / svg / ico 外链当图标 |
| 重复提示 + 所在分组 | ✅ | 命中已有卡片时提示标题与分组，并把收藏按钮锁成「已在面板里」，只有点「仍然添加」才继续 |
| 分目录书签同步 | ✅ | 子文件夹变成同名分组，统一按域名去重 |
| 自动连接提示 | ✅ | 面板页里配对成功会顶部浮一条「已自动连接浏览器扩展 · 面板 vX」 |
| 多面板切换 | ✅ | 最多保留 5 个面板，设置页切换当前面板 |
| 设为浏览器新标签页 | ✅ | 新标签直接进面板；主地址不通自动换备用地址，可选 iframe 内嵌；设置页可一键复制面板地址 |
| 主页 / 启动页快捷设置 | ⚠️ 半自动 | 扩展不能替你改浏览器设置，复制面板地址后粘到 `chrome://settings/newTab`、`chrome://settings/onStartup` |
| 多账号切换 / 分组公私隔离 | ❌ | 这套能力依赖面板服务端账号体系，OpenAPI 只有一个 token，插件无法切账号 |
| 主题 / 语言 / 圆角同步 | ❌ | 面板 v2 的这些设置不走 OpenAPI，扩展无法读取 |
| 小窗打开、文字图标、自定义背景色 | ❌ | 这些字段在 OpenAPI 里没有对应参数，需要到面板里改 |

## v2.6.12 更新

- 增加新标签页显示收藏夹

## v2.6.3 更新

- 修「面板标签页开着却提示没读到 token」：扩展重载后，之前就打开的标签页里没有 content script，消息发过去是空的
- 现在后台发现标签页里没脚本，会用 `chrome.scripting.executeScript` 自动补装一次再读，不用手动刷新面板页（新增 `scripting` 权限）
- 连补装都失败时，状态栏会直接提示「刷新一下面板页再试一次」，不再给含糊的「确认面板已登录」



## v2.6.0 更新

- 面板已登录时零配置：扩展直接读面板「设置 → OpenAPI」里的 token（`POST /api/openApi/getTokenStatusInfo`，带面板登录态），地址用当前面板 origin 自动拼 `/openapi/v1`
- 打开面板页就会顺手配对；点图标时若还没配对，会先在已打开的面板标签页里找一遍，读到就直接进入收藏界面
- 设置页的「从面板设置读取（需已登录）」也走这条新路径，读不到才回退旧的关键字扫描
- 地址和 token 都不用再手抄



## 安装

1. 到 [Releases](https://github.com/shaufo/sun-panel-companion/releases/latest) 下载 `sun-panel-companion-v2.6.12.zip` 并解压（也可以直接 `git clone` 本仓库）
2. 打开 `chrome://extensions`，右上角开启「开发者模式」
3. 点「加载已解压的扩展程序」，选解压出来的 `sun-panel-companion` 目录

Chrome / Edge 都可以。要求 Chrome 104+。

扩展未上架 Chrome 应用商店，只能以「开发者模式加载已解压扩展」的方式安装。

## 自托管自动更新（可选，Windows + Chrome）

「开发者模式加载解压目录」这条路**没有任何自动更新通道**（Chrome 的 `update_url` 只对商店安装或策略安装的扩展生效），想让浏览器自己拉新版，就得走企业策略 + 自托管更新清单。仓库里已经备好这两样：

- 签名好的 crx：`docs/sun-panel-companion.crx`（固定私钥，扩展 ID 恒为 `dckheaalnoigkigolccklkdfnclohadd`）
- 更新清单：`docs/update.xml`（Pages 地址 `https://shaufo.github.io/sun-panel-companion/update.xml`）

**装法（一次）**：把下面内容存成 `sun-panel-companion.reg`，右键「以管理员身份运行」合并，然后完全退出 Chrome 再打开，到 `chrome://policy` 点「重新加载政策」，扩展会被自动装上并保持最新。

```
Windows Registry Editor Version 5.00

[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Google\Chrome\ExtensionInstallForcelist]
"1"="dckheaalnoigkigolccklkdfnclohadd;https://shaufo.github.io/sun-panel-companion/update.xml"
```

Edge 把键名换成 `HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Microsoft\Edge\ExtensionInstallForcelist`，清单地址不变。

**注意**：

- 策略装出来的是一个**新的扩展条目**，跟开发者模式那份 ID 不同，收藏设置要重填一次（面板已登录时地址和 token 会自动读回来）；确认新版能用后，把开发者模式那份删掉，免得两份同时改书签栏
- `ExtensionInstallForcelist` 装的扩展用户不能手动禁用/删除，要去掉就把这条注册表值删了
- 改策略需要管理员权限；不想碰注册表就继续用解压加载 + 手动更新

**以后发版**：`pwsh tools\pack-crx.ps1` 会重新签名 crx、按 `manifest.json` 的 version 重写 `update.xml`，然后把 `docs\` 推上去，Chrome 下次检查更新（默认几小时内）就会拉到新版。


## 连接面板

**最省事的方式：先登录面板。** 扩展只要发现浏览器里有已登录的面板页，就会直接读它「系统应用 → 设置 → OpenAPI」里的 token，并把地址按当前面板 origin 补成 `/openapi/v1`，全程不用复制粘贴；点扩展图标时如果还没配对会自动做一次。

要手动连也行：

1. 面板里进 **系统应用 → 设置 → OpenAPI**，确认状态是「启用」，点 token 旁的「隐藏」看到明文并复制
2. 右键扩展图标 →「选项」，或在 `chrome://extensions` 里点「扩展程序选项」（首次安装会自动打开设置页），然后：
   - 面板地址填根地址，例如 `http://192.168.1.5`
   - 把 token 粘进去，点「用 Token 连接」
3. 连上后设置页会显示面板版本（例如 v2.0.2）和分组数

几个贴心处理：

- 地址里带着 `/openapi/v1` 一起粘进来没关系，扩展会自动截掉
- token 粘整段 `{"data":{"token":"..."}}`、带引号的字符串、`Bearer xxx`、`token=xxx` 都能识别
- 不想手动找 token，可以在设置页点「从面板设置读取（需已登录）」：先直接读面板 OpenAPI 设置，读不到再回退到「扫标签页候选值 + `/openapi/v1/version` 逐个验证」
- 面板设置页里 token 默认是 40 个星号（纯前端掩码）；如果自动读接口失败且你正停在这个设置页，扩展会替你点「显示」取明文，再点回去隐藏
- 面板页开着的时候，扩展也会自己尝试配对，成功后图标上闪一下 ✓

## 日常用法

- **Alt+S**：当前页收进默认分组（默认收根域名）
- **扩展图标**：点一下就在图标下面弹出收藏面板，顶部显示连接状态、右边齿轮进设置；可改标题/分组/图标/备注后保存
- **页面内浮层**：图标一栏有「站点图标 / 搜索图标 / 图片链接」三个来源，站点图标列出页面声明的所有 favicon，搜索图标走 Iconify（`github`、`音乐`、`docker` 都能搜），也能贴任意图片外链
- **右键菜单**：「收藏此页面到 Sun-Panel」「收藏到指定分组…」（浮层）、「收藏此链接到 Sun-Panel」
- **设置页**：连接管理、收藏偏好、新标签页、书签同步
- **新标签页**：设置页里填主地址（局域网）和备用地址（外网），以后开新标签就直接进面板

图标怎么存（v2.3.0 起默认由浏览器代传）：

- 站点图标 / 图片外链：浏览器先把图片下载下来，再 `POST` 到面板的 `/api/file/uploadImg`（`type=2` 卡片图标），拿到 `/static/...` 地址后写进卡片。这样面板不用自己出网，YouTube、GitHub 这类被墙的原图也能存进**面板图库**。
- 传不上去（面板没登录过、接口拒了、图片超过 3 MB）就退回老办法：带 `isSaveIcon: true` 让面板自己下载；面板也拉不动时会自动去掉 `isSaveIcon` 重试一次，保证卡片能建上。
- 搜索图标（Iconify）按 SVG 外链引用，不下载、不上传（`isSaveIcon: false`），面板需要能访问 `api.iconify.design`。

收藏时的字段处理：

- 标题压到 20 字以内，备注压到 100 字以内（跟面板前端限制一致）
- 图标取当前页声明的最大的那个 icon，没有就用 `origin/favicon.ico`
- 每条卡片带一个稳定的唯一标识 `sp_<hash>`（只含字母数字下划线），重复检测就靠它
- 判重只看根域名：同一个站点不同页面不会重复入库

## 接口一览

全部 `POST`，请求头 `token`，返回 `code === 0` 为成功。

| 用途 | 接口 | 关键参数 |
| --- | --- | --- |
| 连通性 / 读版本 | `/openapi/v1/version` | `{}` → `data.version` |
| 列分组 | `/openapi/v1/itemGroup/getList` | `{}` → `data.list[]`（`itemGroupID` / `title` / `onlyName`） |
| 建分组 | `/openapi/v1/itemGroup/create` | `{title, onlyName}` |
| 按唯一标识查卡片 | `/openapi/v1/item/getInfoByOnlyName` | `{onlyName}`，`1203` = 不存在 |
| 建卡片 | `/openapi/v1/item/create` | `{url, title, iconUrl, description, itemGroupID, onlyName, isSaveIcon}` |

另用到一个**不在 OpenAPI 里**的面板内部接口（浏览器代传图标）：

| 用途 | 接口 | 关键参数 |
| --- | --- | --- |
| 上传卡片图标 | `POST /api/file/uploadImg` | 头 `token: <登录态>`（备用 `Authorization: Bearer`），multipart `imgfile` + `type=2` → `data.imageUrl` |
| 读 OpenAPI 配置 | `POST /api/openApi/getTokenStatusInfo` | 头 `Authorization: Bearer <登录态>` → `data.token`、`data.status`；地址由面板 origin 拼 `/openapi/v1` |

登录态 token 不是 OpenAPI token：面板页登录后存在 `localStorage.AUTH_TOKEN`，扩展在面板页开着时读取并缓存 30 分钟。

## 设置项

| 开关 | 默认 | 作用 |
| --- | --- | --- |

| 让面板把图标存到本地 | 开 | 带 `isSaveIcon` 让面板下载图标（浏览器代传失败时的退路） |
| 浏览器代传图标到面板图库 | 开 | 浏览器下载图标 → 上传面板图库 → 卡片直接用图库地址，面板不必出网 |
| 拦截重复地址 | 开 | 命中已有卡片时提示标题与分组，可「仍然添加」 |

| 默认分组 | 空 | 网站导航统一落在它，留空则用兜底分组 |

| 用面板标签页补做去重 | 开 | OpenAPI 没有列表接口，面板页开着时顺手读页面卡片做补充判重 |
| 接管新标签页 | 开 | 新标签页跳到面板；关掉后新标签页只显示一张说明卡 |
| 内嵌显示（iframe） | 关 | 关＝跳转（地址栏显示面板地址）；开＝新标签页里嵌全屏 iframe |
| 新标签页主地址 / 备用地址 | 空 | 主地址不通时自动换备用地址；都留空则用当前已连接面板的地址 |

## 目录结构

```
sun-panel-companion/
├── manifest.json      MV3 清单，v2.6.12（chrome_url_overrides 接管新标签页，default_popup 锚在图标下）
├── background.js      OpenAPI 客户端、配对、去重、图标搜索、地址探测、书签同步、菜单与命令
├── content.js         token 扫描与自动配对、面板卡片索引、右键「收藏到指定分组」浮层、页面图标清单
├── popup.html/js      工具栏弹窗（锚在图标下）：状态栏、分组/标题/地址/图标/备注、保存
├── options.html/js    设置页：Token 登录、偏好、新标签页、书签同步
├── newtab.html/js     新标签页：探测主备地址后跳转或 iframe 内嵌 + 顶部自绘书签栏
├── icons/             16 / 32 / 48 / 128 图标
├── docs/              自托管更新：签名 crx + update.xml（GitHub Pages 从这里发布）
└── tools/pack-crx.ps1 用固定私钥重新签名 crx、按版本号重写 update.xml
```

## 已知限制

- **没有删除能力**：OpenAPI 不提供删除接口，扩展只能加不能删，删卡片请到面板里操作
- **判重是尽力而为**：手工在面板里加的卡片没有本扩展的唯一标识，只能靠「面板页开着时读页面卡片」补一刀；面板页没开时可能会重复导入
- **自动读 token 依赖面板登录态**：`/api/openApi/getTokenStatusInfo` 不属于官方 OpenAPI，面板以后改版可能会变；读不到时手动填地址 + token 仍然可用
- **图标代传需要面板登录过**：上传走面板登录态，浏览器里至少开着一次已登录的面板页，扩展才能拿到 token（缓存 30 分钟，之后要重新打开面板）。没拿到就自动退回 `isSaveIcon`，不会卡住建卡
- **代传落的是「我的图库」**：`/api/file/uploadImg` 只能确认写进当前账号图库，接口里没有“公共图库”开关；卡片引用的是图片地址，所以在公共图库看到与否取决于面板侧归属规则
- **搜索图标要能上外网**：图标检索走 Iconify 公共接口，离线或纯内网环境下搜索会失败，但站点图标与图片外链不受影响
- **新标签页接管是静态声明**：`chrome_url_overrides` 在安装时生效、运行时撤不掉；关掉开关后新标签页只会显示一张说明卡，想彻底回到 Chrome 默认页只能卸载扩展
- **iframe 模式依赖面板不禁止内嵌**：反向代理若给面板加了 `X-Frame-Options` 或 CSP，内嵌会白屏，这时改用默认的跳转模式
- **token 会失效**：面板里点「刷新 Token」后旧 token 立即失效，扩展会提示，重新填一次即可
- **多账号切换做不到**：OpenAPI 只有当前面板的一个 token，插件没有「切到另一个账号空间」的能力；要用多账号得在设置里换 token
- **没有插件更新提醒**：扩展没接版本服务端，新版需要手动换文件夹
- **不支持打开方式 / 文字图标 / 主题同步**：这些字段 OpenAPI 不接受，见上面的功能对照

## 自测

不依赖浏览器加载扩展，用 Node 直接跑真实代码：

- `background.js`：Node `vm` 加载 + 打桩 chrome API，对着本地模拟的 v2 OpenAPI 服务跑 62 项断言（配对、从面板设置读 token、token 清洗、去重、强制添加、图标搜索、图标代传图库、拉图失败退化、地址探测、书签同步、请求头校验等）
- `popup.js`：jsdom 跑 23 项（连接状态、预填、分组联动、图标选择器与搜索、保存参数、重复锁、未连接引导）
- `content.js`：jsdom 跑 26 项（token 候选扫描、登录态上报、卡片索引、浮层渲染、类型开关已移除、站点图标 / 搜索图标选择、保存与强制添加、浮层关闭）
- `options.js`：jsdom 跑 20 项（Token 登录、读取按钮、开关持久化、新标签页地址保存与探测、同步固定按域名、书签树）

全部通过后才打包发布。
