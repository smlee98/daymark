# 빌드 머신(Windows)에서 실행: 이미지 빌드 → deploy\images\*.tar.gz 로 저장.
# 산출물(deploy/COMMANDS.md에 명시한 파일)을 대상 서버로 옮긴 뒤 서버에서 load-run.sh 실행.
# Podman 호환: 'localhost/' 접두 태그로 저장. build-save.sh(bash)와 동일하게 gzip 압축(.tar.gz) 산출.
$ErrorActionPreference = "Stop"
$here = $PSScriptRoot
$root = Split-Path -Parent $here
$out  = Join-Path $here "images"
New-Item -ItemType Directory -Force -Path $out | Out-Null

# PS 5.1 파이프는 바이너리를 깨뜨리므로 .NET GZipStream 으로 압축(외부 도구 불필요)
function Compress-Gzip([string]$inFile, [string]$outFile) {
  $src = [IO.File]::OpenRead($inFile)
  $dst = [IO.File]::Create($outFile)
  $gz  = New-Object IO.Compression.GZipStream($dst, [IO.Compression.CompressionLevel]::Optimal)
  try { $src.CopyTo($gz) } finally { $gz.Dispose(); $dst.Dispose(); $src.Dispose() }
}

Write-Host "[1/4] backend 이미지 빌드"
docker build -t localhost/work-manager-backend:latest "$root\backend"
if ($LASTEXITCODE) { throw "Docker 명령 실패: $LASTEXITCODE" }

Write-Host "[2/4] frontend 이미지 빌드 (BACKEND_INTERNAL_URL 베이크)"
docker build -t localhost/work-manager-frontend:latest --build-arg BACKEND_INTERNAL_URL=http://backend:8000 "$root\frontend"
if ($LASTEXITCODE) { throw "Docker 명령 실패: $LASTEXITCODE" }

Write-Host "[3/4] postgres 이미지 준비"
docker pull postgres:16-alpine
if ($LASTEXITCODE) { throw "Docker 명령 실패: $LASTEXITCODE" }

Write-Host "[4/4] 이미지 저장 (tar.gz)"
$manifest = Join-Path $out "SHA256SUMS"
if (Test-Path -LiteralPath $manifest) { Remove-Item -LiteralPath $manifest }
$checksums = @()
foreach ($pair in @(
  @("localhost/work-manager-backend:latest",  "backend"),
  @("localhost/work-manager-frontend:latest", "frontend"),
  @("postgres:16-alpine",                     "postgres")
)) {
  $img = $pair[0]; $name = $pair[1]
  $tmp = Join-Path $out "$name.tar"
  docker save $img -o $tmp
  if ($LASTEXITCODE) { throw "Docker 명령 실패: $LASTEXITCODE" }
  Compress-Gzip $tmp (Join-Path $out "$name.tar.gz")
  Remove-Item $tmp -Force
  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath "$out\$name.tar.gz").Hash.ToLowerInvariant()
  $checksums += "$hash *$name.tar.gz"
}
[IO.File]::WriteAllText("$manifest.tmp", ($checksums -join "`n") + "`n", [Text.Encoding]::ASCII)
Move-Item -LiteralPath "$manifest.tmp" -Destination $manifest

Write-Host ""
Write-Host "완료. 저장된 이미지:"
Get-ChildItem $out | Format-Table Name, @{N="Size(MB)";E={[math]::Round($_.Length/1MB,1)}}
Write-Host "다음: deploy/COMMANDS.md에 명시한 파일을 대상 서버로 복사 -> 서버에서 'bash load-run.sh' 실행"
