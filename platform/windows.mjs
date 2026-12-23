// UNTESTED: written for Windows 11, but never run there. See WINDOWS-TEST.md.
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../src/proc.mjs';
import { writeAtomic } from '../src/config.mjs';
import { paths } from '../src/paths.mjs';

const POWERSHELL = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// Values are passed in environment variables, never pasted into the script.
const ps = (script, env) =>
  run(POWERSHELL, ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', script], { env, allowFail: true, timeout: 0 });

export async function pickFolder(prompt, startIn) {
  const result = await ps(
    `[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = $env:ASK_PROMPT
$dialog.ShowNewFolderButton = $false
if ($env:ASK_START) { $dialog.SelectedPath = $env:ASK_START }
if ($dialog.ShowDialog($owner) -eq 'OK') { [Console]::Out.Write($dialog.SelectedPath); exit 0 }
exit 3`,
    { ASK_PROMPT: prompt, ASK_START: startIn || '' },
  );
  if (result.code === 3) return null;
  if (result.code !== 0) throw new Error(`The folder picker failed: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

// UNTESTED, like everything for Windows.
export async function pickFile(prompt) {
  const result = await ps(
    `[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = $env:ASK_PROMPT
if ($dialog.ShowDialog($owner) -eq 'OK') { [Console]::Out.Write($dialog.FileName); exit 0 }
exit 3`,
    { ASK_PROMPT: prompt },
  );
  if (result.code === 3) return null;
  if (result.code !== 0) throw new Error(`The file picker failed: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

export async function dialog(title, message, action) {
  const result = await ps(
    `Add-Type -AssemblyName System.Windows.Forms
$buttons = if ($env:ASK_ACTION) { 'OKCancel' } else { 'OK' }
$text = if ($env:ASK_ACTION) { "$env:ASK_MESSAGE\`n\`nOK: $env:ASK_ACTION" } else { $env:ASK_MESSAGE }
$answer = [System.Windows.Forms.MessageBox]::Show($text, $env:ASK_TITLE, $buttons, 'Warning')
if ($answer -eq 'OK') { exit 0 } else { exit 3 }`,
    { ASK_TITLE: title, ASK_MESSAGE: message, ASK_ACTION: action || '' },
  );
  return Boolean(action) && result.code === 0;
}

// In a .cmd file "%" must be doubled. Paths can't contain a double quote on Windows.
const quote = (s) => `"${String(s).replaceAll('%', '%%')}"`;
export const launcher = (program, args) => `@echo off\r\n${[program, ...args].map(quote).join(' ')} %*\r\nexit /b %ERRORLEVEL%\r\n`;

export async function openTerminal(name, program, args) {
  const file = path.join(paths.run, `${name}.cmd`);
  writeAtomic(file, `@echo off\r\n${[program, ...args].map(quote).join(' ')}\r\n`);
  await run('wt.exe', ['new-tab', '--title', 'Claude in a sandbox', 'cmd.exe', '/k', file]);
}

// UNTESTED. Only pages of the web: anything else could start a program.
export async function openPage(url) {
  if (/^https?:\/\//.test(url)) await run('rundll32.exe', ['url.dll,FileProtocolHandler', url]);
}

export async function routerAddress() {
  const result = await ps(`(Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric | Select-Object -First 1).NextHop`, {});
  return result.stdout.trim() || null;
}

export const onlyInCloud = async () => [];
export const unlock = () => {};

// A second name for the same file on the disk, so nothing is copied. Windows can do that for files, not for folders. The
// sandbox sees later changes to the file too. Returns the numbers of those that failed, such as files on another disk.
export const canShareData = () => true;
export async function shareData(all) {
  const failed = [];
  for (const [i, [from, to, isFolder]] of all.entries()) {
    if (isFolder) failed.push(i);
    else await fs.promises.link(from, to).catch(() => failed.push(i));
  }
  return failed;
}
