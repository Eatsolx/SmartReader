# Run on a fresh Windows runner. A native handle alone can appear before WebView2 is ready.
$ErrorActionPreference = 'Stop'
$note = "smoke-$([guid]::NewGuid()).md"
Set-Content -Path $note -Value 'SmartReader original' -NoNewline -Encoding utf8
$app = Start-Process 'src-tauri/target/release/smartreader-next.exe' -ArgumentList $note -PassThru
try {
  $deadline = (Get-Date).AddSeconds(45)
  do {
    Start-Sleep -Milliseconds 250
    $app.Refresh()
    if ($app.HasExited) { throw "Reader exited during startup: $($app.ExitCode)" }
    if ($app.MainWindowHandle -ne [IntPtr]::Zero -and $app.MainWindowTitle -like '*SmartReader*') { break }
    if ((Get-Date) -gt $deadline) { throw "Reader window missing. Title: $($app.MainWindowTitle)" }
  } while ($true)

  # Notebook.open writes the first checkpoint after decoding the native file.
  @'
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
const db = new DatabaseSync(join(process.env.APPDATA, 'app.smartreader.next', 'conversations.sqlite3'), {readOnly: true});
const query = db.prepare("SELECT 1 FROM objects WHERE kind='notes' AND json_extract(value,'$.name')=? AND json_extract(value,'$.text')=?");
const deadline = Date.now() + 30000;
while (!query.get(process.argv[2], 'SmartReader original')) {
  if (Date.now() > deadline) throw Error('Markdown checkpoint not found');
  await delay(200);
}
db.close();
'@ | node --input-type=module - $note
  if ($LASTEXITCODE) { throw 'WebView2 did not load the test document' }
  if (!$app.CloseMainWindow()) { throw 'Could not send the close request' }
  if (!$app.WaitForExit(15000)) { throw 'Reader did not exit after closing the document' }
  if ($app.ExitCode -ne 0) { throw "Reader exited with code $($app.ExitCode)" }
} finally {
  if (!$app.HasExited) { $app.Kill() }
  Remove-Item -LiteralPath $note
}
