# 给 Chrome 装自托管自动更新（需要管理员权限，脚本会自己弹 UAC）
#
# 用法：
#   1. 先确认扩展已通过 docs/sun-panel-companion.crx 装好（策略会顺手把它装上）
#   2. 右键「以管理员身份运行 PowerShell」，执行：
#        pwsh -ExecutionPolicy Bypass -File tools\install-auto-update.ps1
#   3. 完全退出 Chrome 再打开，打开 chrome://policy 点「重新加载政策」
#
# 想撤掉：删掉注册表项
#   HKLM\SOFTWARE\Policies\Google\Chrome\ExtensionInstallForcelist 下的 "1"

param(
  [string]$AppId = 'dckheaalnoigkigolccklkdfnclohadd',
  [string]$UpdateUrl = 'https://shaufo.github.io/sun-panel-companion/update.xml',
  [string]$PolicyRoot = 'HKLM:\SOFTWARE\Policies\Google\Chrome'
)

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (!$isAdmin) {
  Write-Host '需要管理员权限，正在弹 UAC……'
  Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList @(
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"",
    '-AppId', $AppId, '-UpdateUrl', $UpdateUrl
  ) | Out-Null
  exit
}

$path = Join-Path $PolicyRoot 'ExtensionInstallForcelist'
New-Item -Path $path -Force | Out-Null
Set-ItemProperty -Path $path -Name '1' -Value "$AppId;$UpdateUrl" -Type String

Write-Host "已写入 $path"
Write-Host "  1 = $AppId;$UpdateUrl"
Write-Host ''
Write-Host '下一步：完全退出 Chrome 再打开，到 chrome://policy 点「重新加载政策」，扩展会自动装上并保持最新'
