import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function readEnvPort() {
  if (process.env.PORT) {
    const n = Number(process.env.PORT);
    if (Number.isInteger(n) && n > 0) return n;
  }

  try {
    const envPath = path.resolve(process.cwd(), '.env');
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, 'utf8');
      const match = content.match(/^\s*PORT\s*=\s*["']?(\d+)["']?\s*$/m);
      if (match) {
        const n = Number(match[1]);
        if (Number.isInteger(n) && n > 0) return n;
      }
    }
  } catch {
    // ignore .env read errors
  }

  return 4000;
}

function freePortWindows(port) {
  const cwdNeedle = process.cwd().replace(/'/g, "''").toLowerCase();
  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
$targetPort = ${port}
$selfPid = ${process.pid}
$cwdNeedle = '${cwdNeedle}'

$allProcs = Get-CimInstance Win32_Process
$procById = @{}
foreach ($pr in $allProcs) {
  $procById[[int]$pr.ProcessId] = $pr
}

$excluded = New-Object 'System.Collections.Generic.HashSet[int]'
[void]$excluded.Add($selfPid)
$cur = $selfPid
for ($i = 0; $i -lt 15; $i++) {
  if (-not $procById.ContainsKey($cur)) { break }
  $parentId = [int]$procById[$cur].ParentProcessId
  if ($parentId -le 0) { break }
  [void]$excluded.Add($parentId)
  $cur = $parentId
}

$toKill = New-Object 'System.Collections.Generic.HashSet[int]'

$conns = Get-NetTCPConnection -LocalPort $targetPort -State Listen
foreach ($c in $conns) {
  $p = [int]$c.OwningProcess
  if ($p -gt 0 -and -not $excluded.Contains($p)) {
    [void]$toKill.Add($p)
    # Walk up to kill any parent nest/node watch process so it does not respawn
    $walk = $p
    for ($k = 0; $k -lt 4; $k++) {
      if (-not $procById.ContainsKey($walk)) { break }
      $ppid = [int]$procById[$walk].ParentProcessId
      if ($ppid -le 0 -or $excluded.Contains($ppid) -or -not $procById.ContainsKey($ppid)) { break }
      $parentProc = $procById[$ppid]
      $cmd = ([string]$parentProc.CommandLine).ToLowerInvariant()
      if ($parentProc.Name -eq 'node.exe' -and ($cmd.Contains('nest') -or $cmd.Contains($cwdNeedle))) {
        [void]$toKill.Add($ppid)
        $walk = $ppid
      } else {
        break
      }
    }
  }
}

# Also catch any orphaned nest watch process in this repo not in our ancestor tree
foreach ($pr in $allProcs) {
  $pidInt = [int]$pr.ProcessId
  if ($excluded.Contains($pidInt)) { continue }
  $cmd = ([string]$pr.CommandLine).ToLowerInvariant()
  if ($pr.Name -eq 'node.exe' -and $cmd.Contains($cwdNeedle) -and ($cmd.Contains('nest') -or $cmd.Contains('dist\\main'))) {
    [void]$toKill.Add($pidInt)
  }
}

if ($toKill.Count -eq 0) { exit 0 }

$killArr = @($toKill)
Write-Output ("[free-port] Stopping process(es) on port ${port}: " + ($killArr -join ', '))
foreach ($killPid in $killArr) {
  Stop-Process -Id $killPid -Force -ErrorAction SilentlyContinue
  & taskkill.exe /PID $killPid /T /F 2>$null | Out-Null
}

for ($i = 0; $i -lt 20; $i++) {
  $left = Get-NetTCPConnection -LocalPort $targetPort -State Listen
  if (-not $left) { break }
  Start-Sleep -Milliseconds 150
}
exit 0
`;

  const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
  const out = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  if (out && out.trim()) {
    console.log(out.trim());
  }
}

function freePortUnix(port) {
  try {
    const output = execSync(`lsof -tiTCP:${port} -sTCP:LISTEN`, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const pids = output
      .split(/\r?\n/)
      .map((s) => Number(s.trim()))
      .filter(
        (pid) =>
          Number.isInteger(pid) &&
          pid > 0 &&
          pid !== process.pid &&
          pid !== process.ppid,
      );
    if (pids.length === 0) return;
    console.log(`[free-port] Stopping process(es) on port ${port}: ${pids.join(', ')}`);
    for (const pid of pids) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
}

const port = readEnvPort();
if (process.platform === 'win32') {
  freePortWindows(port);
} else {
  freePortUnix(port);
}
