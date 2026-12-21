// The native installer only handles DMG and EXE. Older Linux clients expose
// the same IPC method but leave the user on an unsupported-platform screen.
export default function LinuxDownloads({ version, arch }) {
  const releases = 'https://github.com/TechMW26/Talio/releases'
  if (arch !== 'x64' || !/^\d+\.\d+\.\d+$/.test(version)) {
    return <a href={releases + '/latest'} target="_blank" rel="noopener noreferrer" className="underline">View available builds</a>
  }
  const base = `${releases}/download/v${version}/Talio-${version}-`
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={`Download Talio ${version} for Linux`}>
      {[['AppImage', 'x86_64.AppImage'], ['Debian (.deb)', 'amd64.deb']].map(([label, suffix]) => (
        <a key={suffix} href={base + suffix} target="_blank" rel="noopener noreferrer"
          className="flex-1 rounded-lg bg-default-100 px-3 py-2 text-center text-sm font-semibold hover:bg-default-200 whitespace-nowrap">
          {label}
        </a>
      ))}
    </div>
  )
}
