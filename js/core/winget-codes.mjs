// winget's exit codes, what they mean in plain words, and what an update does about each (the clean-up script and
// the server's Update buttons use the same table). Codes and names from `winget error <code>` (winget 1.12).
//   ok:        done (or nothing to do)
//   note:      done, with something to tell (restart to finish)
//   byname:    winget does not find the install by its ID: try the name winget lists it under
//   retry:     a passing problem (network, another install running): try once more after a pause
//   reinstall: the new version installs another way: uninstall, then install (only when the user allowed it)
//   allversions: several versions are installed: uninstall again with --all-versions
//   fail:      stop and explain

const HRESULT = (low) => -1978335232 + low; // 0x8A150000 + low, as the signed number winget exits with

export const WINGET_CODES = {
  0: ["ok", "Done."],
  [HRESULT(0x2b)]: ["ok", "Already up to date: winget found no newer version to install."],
  [HRESULT(0x4f)]: ["ok", "Already up to date: the available version is not newer than the installed one."],
  [HRESULT(0x61)]: ["ok", "This version is already installed."],
  [HRESULT(0x109)]: ["note", "Updated. Restart the PC to finish the installation."],
  [HRESULT(0x10b)]: ["note", "Updated. The PC restarts to finish the installation."],
  [HRESULT(0x14)]: ["byname", "winget does not find this install under its ID (it was installed another way than winget expects)."],
  [HRESULT(0x8e)]: ["reinstall", "The new version installs in a different way than the installed one: it has to be uninstalled and installed again."],
  [HRESULT(0x08)]: ["retry", "Downloading the installer failed."],
  [HRESULT(0x107)]: ["retry", "The installer needs an internet connection."],
  [HRESULT(0x102)]: ["retry", "Another installation is running."],
  [-2147012867]: ["retry", "The installer could not reach its server (0x80072EFD): a network, firewall or proxy problem, or the vendor's server is down."],
  [-2147012894]: ["retry", "The connection to the installer's server timed out (0x80072EE2)."],
  [-2147012889]: ["retry", "The installer's server name could not be found (0x80072EE7): check the internet connection."],
  [HRESULT(0x101)]: ["fail", "The program is running. Close it, then update again."],
  [HRESULT(0x103)]: ["fail", "Files of the program are in use. Close it, then update again."],
  [HRESULT(0x104)]: ["fail", "A dependency this version needs is missing from the PC."],
  [HRESULT(0x105)]: ["fail", "The disk is full. Make space, then update again."],
  [HRESULT(0x56)]: ["fail", "This installer refuses to run with administrator rights. Update it with the Update button in App Inventory, which runs without them."],
  [HRESULT(0x77)]: ["fail", "Signing in was cancelled."],
  [HRESULT(0x49)]: ["fail", "Windows Installer (MSI) reported an error while installing."],
  [HRESULT(0x3b)]: ["retry", "winget's catalogue had an internal error."],
  [-2147221003]: ["fail", "winget could not start the program's uninstaller (0x800401F5: its uninstaller is missing or not registered)."],
  [HRESULT(0x16)]: ["allversions", "More than one version is installed: removing all of them."],
  [HRESULT(0x15)]: ["byname", "More than one program matches this ID."],
};

/** { kind, text, hex } for an exit code; unknown codes are failures with the code in hex. */
export function explainWinget(code) {
  const n = Number(code);
  const hex = `0x${(n >>> 0).toString(16).toUpperCase().padStart(8, "0")}`;
  const hit = WINGET_CODES[n];
  if (hit) return { kind: hit[0], text: hit[1], hex };
  return { kind: "fail", text: `winget stopped with code ${n} (${hex}). Run "winget error ${hex}" for details, or see the log.`, hex };
}

/** The table as a PowerShell hashtable literal, for the clean-up script. Texts are single-quoted. */
export function wingetCodesPs() {
  const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
  return `@{\n${Object.entries(WINGET_CODES).map(([code, [kind, text]]) => `  ${code} = @(${q(kind)}, ${q(text)})`).join("\n")}\n}`;
}
