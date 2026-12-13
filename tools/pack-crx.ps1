# 打包签名 crx 并刷新更新清单
#
# 用法（在仓库根目录）：
#   pwsh tools\pack-crx.ps1
#   pwsh tools\pack-crx.ps1 -KeyPath D:\keys\signing-key.pem
#
# 做三件事：
#   1. 用固定私钥打包 docs\sun-panel-companion.crx（扩展 ID 由这把钥决定，别换钥）
#   2. 读取 manifest.json 里的 version，重写 docs\update.xml
#   3. 打印需要提交的文件，方便 git add / commit / push
#
# Chrome 那边靠策略里的 update_url 指向
#   https://shaufo.github.io/sun-panel-companion/update.xml
# 自动拉新版，所以每次发版都要把 docs\ 里的两个文件推上去。

param(
  [string]$KeyPath = "$env:USERPROFILE\.sun-panel-companion\signing-key.pem",
  [string]$RepoRoot = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = 'Stop'

$chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
if (!(Test-Path $chrome)) { $chrome = 'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe' }
if (!(Test-Path $chrome)) { throw '没找到 chrome.exe，装 Chrome 或手动指定路径' }
if (!(Test-Path $KeyPath)) { throw "没找到私钥：$KeyPath" }

$manifest = Get-Content (Join-Path $RepoRoot 'manifest.json') -Raw | ConvertFrom-Json
$version = $manifest.version
$docs = Join-Path $RepoRoot 'docs'
New-Item -ItemType Directory -Force -Path $docs | Out-Null

Remove-Item (Join-Path $docs 'sun-panel-companion.crx') -Force -ErrorAction SilentlyContinue
& $chrome --pack-extension="$RepoRoot" --pack-extension-key="$KeyPath" --no-message-box | Out-Null
Start-Sleep -Seconds 3

$crx = Join-Path $RepoRoot 'sun-panel-companion.crx'
if (!(Test-Path $crx)) { throw '打包失败，没生成 crx' }
Move-Item $crx (Join-Path $docs 'sun-panel-companion.crx') -Force

$appId = 'dckheaalnoigkigolccklkdfnclohadd'
$xml = @"
<?xml version="1.0" encoding="UTF-8"?>
<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">
  <app appid="$appId">
    <updatecheck codebase="https://shaufo.github.io/sun-panel-companion/sun-panel-companion.crx" version="$version"/>
  </app>
</gupdate>
"@
Set-Content (Join-Path $docs 'update.xml') $xml -Encoding UTF8

Write-Host "version  $version"
Write-Host "appid    $appId"
Write-Host "crx      docs\sun-panel-companion.crx"
Write-Host "manifest docs\update.xml"
Write-Host ''
Write-Host '下一步：git add docs && git commit && git push，等 Pages 部署完 Chrome 就会拉到新版'
