# 下载便携版 GCC（w64devkit）到 wilderness_survival/tools/w64devkit，用于编译 C++ 服务端。
# 不修改系统、不需要管理员权限；已存在则跳过。
$ErrorActionPreference = 'Stop'

$Version = '2.11.0'
$FileName = "w64devkit-x64-$Version.7z.exe"
$Url = "https://github.com/skeeto/w64devkit/releases/download/v$Version/$FileName"
# 来自 GitHub 发布页公布的校验值，防止下载到被篡改或不完整的文件
$Sha256 = '54c2bb9962e8a30c8270e34c5efc3d5fee579f53087fa7d435b95fbba2af7b2b'

$Root = Split-Path -Parent $PSScriptRoot
$Tools = Join-Path $Root 'tools'
$Target = Join-Path $Tools 'w64devkit'

if (Test-Path (Join-Path $Target 'bin\g++.exe')) {
  Write-Host "[GCC] 已存在：$Target"
  exit 0
}

$Download = Join-Path $Tools 'download'
New-Item -ItemType Directory -Force $Download | Out-Null
$Archive = Join-Path $Download $FileName

if (-not (Test-Path $Archive) -or (Get-FileHash $Archive -Algorithm SHA256).Hash -ne $Sha256) {
  Write-Host "[GCC] 下载 $Url（约 69MB）..."
  # 优先按系统代理下载；代理不可用时改为直连
  & curl.exe -L --fail --retry 2 -o $Archive $Url
  if ($LASTEXITCODE -ne 0) {
    Write-Host '[GCC] 通过代理下载失败，改为直连重试...'
    & curl.exe -L --fail --retry 2 --noproxy '*' -o $Archive $Url
    if ($LASTEXITCODE -ne 0) { throw '下载失败，请检查网络' }
  }
}

$Actual = (Get-FileHash $Archive -Algorithm SHA256).Hash
if ($Actual -ne $Sha256) {
  Remove-Item $Archive -Force
  throw "校验失败：期望 $Sha256，实际 $Actual"
}

Write-Host '[GCC] 校验通过，解压中...'
# 7z 自解压包：-o 指定输出目录，-y 自动确认
& $Archive "-o$Tools" -y | Out-Null
if (-not (Test-Path (Join-Path $Target 'bin\g++.exe'))) { throw "解压后未找到 g++：$Target" }

Remove-Item $Download -Recurse -Force
Write-Host "[GCC] 完成：$Target"
