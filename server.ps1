# Background Remover - tiny local web server (Windows PowerShell 5.1+)
# Serves the "app" folder on http://localhost only. Nothing is reachable from other computers.
# Close this window to stop the app.

$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'app'))
if (-not $root.EndsWith('\')) { $root = $root + '\' }

$mime = @{
  '.html' = 'text/html; charset=utf-8'
  '.js'   = 'text/javascript; charset=utf-8'
  '.mjs'  = 'text/javascript; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.wasm' = 'application/wasm'
  '.png'  = 'image/png'
  '.svg'  = 'image/svg+xml'
  '.ico'  = 'image/x-icon'
  '.txt'  = 'text/plain; charset=utf-8'
}

$listener = $null
$port = 0
foreach ($p in 8723..8740) {
  $l = New-Object System.Net.HttpListener
  $l.Prefixes.Add("http://localhost:$p/")
  try {
    $l.Start()
    $listener = $l
    $port = $p
    break
  } catch {
    $l.Close()
  }
}
if ($null -eq $listener) {
  Write-Host 'Could not open a local port between 8723 and 8740.' -ForegroundColor Red
  exit 1
}

$url = "http://localhost:$port/"
Write-Host ''
Write-Host '  Background Remover is running.' -ForegroundColor Green
Write-Host "  Open: $url"
Write-Host '  Keep this window open while you use it. Close it to stop.'
Write-Host ''
Start-Process $url

function Send-Status($res, [int]$code, [string]$text) {
  $bytes = [Text.Encoding]::UTF8.GetBytes($text)
  $res.StatusCode = $code
  $res.ContentType = 'text/plain; charset=utf-8'
  $res.ContentLength64 = $bytes.Length
  $res.OutputStream.Write($bytes, 0, $bytes.Length)
}

try {
  while ($listener.IsListening) {
    $task = $listener.GetContextAsync()
    while (-not $task.AsyncWaitHandle.WaitOne(500)) { }
    $ctx = $task.GetAwaiter().GetResult()
    $req = $ctx.Request
    $res = $ctx.Response
    try {
      # Needed so the AI engine can use several CPU cores (SharedArrayBuffer).
      $res.Headers.Add('Cross-Origin-Opener-Policy', 'same-origin')
      $res.Headers.Add('Cross-Origin-Embedder-Policy', 'require-corp')
      $res.Headers.Add('Cache-Control', 'no-cache')
      $res.Headers.Add('X-Content-Type-Options', 'nosniff')

      if ($req.HttpMethod -ne 'GET' -and $req.HttpMethod -ne 'HEAD') {
        Send-Status $res 405 'Method not allowed'
        continue
      }
      $path = [Uri]::UnescapeDataString($req.Url.AbsolutePath)
      if ($path -eq '/' -or $path -eq '') { $path = '/index.html' }
      $rel = $path.TrimStart('/').Replace('/', '\')
      $full = $null
      try { $full = [IO.Path]::GetFullPath((Join-Path $root $rel)) } catch { $full = $null }

      if ($null -eq $full -or -not $full.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -or -not [IO.File]::Exists($full)) {
        Send-Status $res 404 'Not found'
        continue
      }

      $ext = [IO.Path]::GetExtension($full).ToLowerInvariant()
      $type = $mime[$ext]
      if ($null -eq $type) { $type = 'application/octet-stream' }
      $res.ContentType = $type
      $bytes = [IO.File]::ReadAllBytes($full)
      $res.ContentLength64 = $bytes.Length
      if ($req.HttpMethod -eq 'GET') {
        $res.OutputStream.Write($bytes, 0, $bytes.Length)
      }
    } catch {
      # The browser closed the connection early, or a similar harmless error.
    } finally {
      try { $res.Close() } catch { }
    }
  }
} finally {
  $listener.Stop()
  $listener.Close()
}
