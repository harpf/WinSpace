/** Public addresses. Rules of a company can replace each with a mirror, see rules.ts. */
export const GALLERY_ADDRESS = "https://www.powershellgallery.com/api/v2";
export const POWERSHELL_ADDRESS = "https://github.com/PowerShell/PowerShell/releases/download";
export const NODE_ADDRESS = "https://nodejs.org/dist";
export const PYTHON_ADDRESS = "https://www.python.org/ftp/python";
/** The address that PowerShell itself asks for update notifications. */
export const POWERSHELL_LTS = "https://aka.ms/pwsh-buildinfo-lts";

/** Kind of an address under "powershell.repositories". */
export function kindOfRepository(address: string): "v2" | "v3" | "folder" {
  if (!/^https?:\/\//i.test(address)) return "folder";
  return /\/index\.json$/i.test(address) ? "v3" : "v2";
}
