// For Windows 11. Tested briefly, on one PC. What was not tried yet says UNTESTED. See WINDOWS-TEST.md.
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../src/proc.mjs';
import { writeAtomic } from '../src/config.mjs';
import { paths } from '../src/paths.mjs';

const POWERSHELL = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// Values are passed in environment variables, never pasted into the script.
const ps = (script, env) =>
  run(POWERSHELL, ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', script], { env, allowFail: true, timeout: 0 });

// UNTESTED: the windows to choose a folder or a file, and the question in "dialog".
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
// Windows reads such a file again after each line, and "sandbox uninstall" deletes this one. So "(goto)" first ends the file,
// and the rest of the line still runs. The exit code is the one of the program.
export const launcher = (program, args) => `@(goto) 2>nul & ${[program, ...args].map(quote).join(' ')} %*\r\n`;

// The list of folders where this person's terminals look for commands. It can have names such as %USERPROFILE% in it, and
// those stay as they are. A terminal that is already open keeps its old list.
const USER_PATH = `$ErrorActionPreference = 'Stop'
$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($env:ASK_KEY)
$old = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
$kind = if ($key.GetValueNames() -contains 'Path') { $key.GetValueKind('Path') } else { 'ExpandString' }
$isIt = { [Environment]::ExpandEnvironmentVariables($_).TrimEnd('\\') -eq $env:ASK_FOLDER }
$found = [bool]($old.Split(';') | Where-Object $isIt)
if ($env:ASK_DO -eq 'look') { if ($found) { exit 0 } else { exit 3 } }
if ($found -eq ($env:ASK_DO -eq 'add')) { exit 0 }
$new = if ($found) { ($old.Split(';') | Where-Object { -not (& $isIt) }) -join ';' } elseif ($old) { $old.TrimEnd(';') + ';' + $env:ASK_FOLDER } else { $env:ASK_FOLDER }
$key.SetValue('Path', $new, $kind)
# Removing a variable that does not exist changes nothing, and tells every open program to read the list again. That can
# take a few seconds, so not for a list that is only for tests.
if ($env:ASK_KEY -eq 'Environment') { [Environment]::SetEnvironmentVariable('SANDBOX_NOTHING', $null, 'User') }`;
async function userPath(what, folder) {
  // The variable is for tests.
  const result = await ps(USER_PATH, { ASK_DO: what, ASK_FOLDER: folder, ASK_KEY: process.env.SANDBOX_PATH_KEY || 'Environment' });
  if (result.code !== 0 && !(what === 'look' && result.code === 3)) throw new Error(`The list of folders with commands could not be read or changed: ${result.stderr.trim()}`);
  return result.code === 0;
}
export const isOnPath = (folder) => userPath('look', folder);
export const addToPath = (folder) => userPath('add', folder);
export const removeFromPath = (folder) => userPath('remove', folder);

// The entry in Windows Terminal that install.ps1 made. Only if it opens this launcher: another copy of this tool can have its own.
export function removeTerminalEntry(program) {
  const folder = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Windows Terminal', 'Fragments', 'Sandbox');
  const file = path.join(folder, 'sandbox.json');
  try {
    if (!JSON.parse(fs.readFileSync(file, 'utf8')).profiles.some((p) => p.commandline.toLowerCase().includes(program.toLowerCase()))) return;
  } catch {
    return; // it is not there, or not ours
  }
  fs.unlinkSync(file);
  if (!fs.readdirSync(folder).length) fs.rmdirSync(folder);
}

// UNTESTED.
export async function openTerminal(name, program, args) {
  const file = path.join(paths.run, `${name}.cmd`);
  writeAtomic(file, `@echo off\r\n${[program, ...args].map(quote).join(' ')}\r\n`);
  await run('wt.exe', ['new-tab', '--title', 'Claude in a sandbox', 'cmd.exe', '/k', file]);
}

// Only pages of the web: anything else could start a program.
export async function openPage(url) {
  if (/^https?:\/\//.test(url)) await run('rundll32.exe', ['url.dll,FileProtocolHandler', url]);
}

export async function routerAddress() {
  const result = await ps(`(Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric | Select-Object -First 1).NextHop`, {});
  return result.stdout.trim() || null;
}

export const onlyInCloud = async () => [];
// Marks a file as downloaded, so that Windows warns before it starts anything in it. Not every drive can keep the mark.
export const markDownloaded = (file) => fs.promises.writeFile(`${file}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => {});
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

// UNTESTED. The memory of each sandbox, in bytes, by its Docker id. One that is not found is left out, and shown as unknown.
export async function memoryOf(ids) {
  if (!ids.length) return {};
  const { stdout } = await ps(
    `$ids = $env:SANDBOX_IDS -split ','
     Get-CimInstance Win32_Process | Where-Object { $_.CommandLine } | ForEach-Object { foreach ($id in $ids) { if ($_.CommandLine.Contains("-id $id")) { "$id $($_.WorkingSetSize)" } } }`,
    { SANDBOX_IDS: ids.join(',') },
  );
  return Object.fromEntries(stdout.trim().split(/\r?\n/).filter(Boolean).map((l) => l.trim().split(' ')).map(([id, size]) => [id, Number(size)]));
}
