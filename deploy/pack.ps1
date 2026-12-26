# 在本机（Windows）打包要上传到服务器的文件：先打包前端，再把服务端源码、配置、网页和部署脚本压成一个文件
# 运行：powershell -ExecutionPolicy Bypass -File deploy\pack.ps1
# 输出：deploy\wilderness-deploy.tar.gz
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent

Write-Host '== 打包前端 =='
Push-Location (Join-Path $root 'client')
try {
  npm run build
  if ($LASTEXITCODE -ne 0) { throw '前端打包失败' }
} finally {
  Pop-Location
}

Write-Host '== 压缩 =='
$out = Join-Path $PSScriptRoot 'wilderness-deploy.tar.gz'
# 服务端只带源码，到服务器上再编译；账号存档 server/data 不上传
tar -czf $out -C $root server/src server/build.sh shared client/dist deploy/install.sh deploy/nginx.conf deploy/wilderness.service deploy/backup.py deploy/wilderness-backup.service deploy/wilderness-backup.timer deploy/README.md
if ($LASTEXITCODE -ne 0) { throw '压缩失败' }

Write-Host "完成：$out"
