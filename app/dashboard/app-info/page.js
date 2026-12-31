'use client'


import { NativeButton, Heading2, Heading1, Heading3 } from '@/components/ui/fernly/native'
import { useState, useEffect, useCallback } from 'react'
import { Button, Spinner } from '@/components/ui/fernly'
import LinuxDownloads from '@/components/ui/LinuxDownloads'
import { WindowsRecoveryCheck } from '@/components/ui/WindowsRecovery'
import TalioWatchdog from '@/components/ui/TalioWatchdog'
import { findDesktopUpdate, isNewerDesktopVersion, startDesktopUpdate, subscribeToDesktopUpdates, supportsDesktopInstall, windowsInstallerUrl } from '@/lib/platform/desktopUpdates'
import {
  HiOutlineComputerDesktop, HiOutlineArrowPath, HiOutlineArrowDownTray, HiOutlineClipboardDocument,
  HiOutlineCheck
} from 'react-icons/hi2'

/* ── Shared glass-card wrapper ── */
function GlassCard({ children, className = '' }) {
  return (
    <div
      className={`relative overflow-hidden rounded-2xl transition-all duration-500 group ${className}`}
      style={{
        background: 'var(--color-bg-card)',
        border: '1px solid var(--color-border, rgba(0,0,0,0.08))',
        boxShadow: '0 4px 16px rgba(0,0,0,0.06)',
      }}
    >
      <div className="relative z-10 h-full">{children}</div>
    </div>
  )
}

/* ── Copyable pill ── */
function CopyPill({ label, value }) {
  const [copied, setCopied] = useState(false)
  const handleCopy = () => {
    navigator.clipboard.writeText(value).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }
  return (
    <NativeButton
      onClick={handleCopy}
      className="group/pill flex items-center justify-between w-full p-3.5 rounded-xl text-left relative overflow-hidden transition-all duration-300"
      style={{
        background: 'var(--color-bg-card)',
        border: '1px solid var(--color-border, rgba(0,0,0,0.08))',
      }}
    >
      <div className="absolute inset-0 opacity-0 group-hover/pill:opacity-100 transition-opacity duration-300"
        style={{ background: 'linear-gradient(to right, color-mix(in srgb, var(--color-primary-500) 8%, transparent), transparent)' }} />
      <div className="flex items-center gap-3 relative z-10 min-w-0">
        <div className="min-w-0">
          <span className="text-[10px] font-bold uppercase tracking-wider block" style={{ color: 'var(--color-text-secondary)' }}>{label}</span>
          <span className="text-[13px] font-bold block mt-0.5 truncate" style={{ color: 'var(--color-text-primary)' }}>{value}</span>
        </div>
      </div>
      <div className="w-7 h-7 rounded-full flex-shrink-0 flex items-center justify-center relative z-10 transition-all duration-300 ml-2"
        style={{
          background: copied ? 'rgba(16,185,129,0.1)' : 'var(--color-primary-50)',
          border: `1px solid ${copied ? 'rgba(16,185,129,0.3)' : 'var(--color-border, rgba(0,0,0,0.08))'}`,
        }}>
        {copied
          ? <HiOutlineCheck className="w-3 h-3 text-emerald-500" />
          : <HiOutlineClipboardDocument className="w-3 h-3" style={{ color: 'var(--color-text-secondary)' }} />}
      </div>
    </NativeButton>
  )
}

/* ── Detail item ── */
function DetailItem({ label, value, colorClass }) {
  const colorMap = {
    blue:   { bg: 'var(--color-primary-50)' },
    indigo: { bg: 'color-mix(in srgb, var(--color-primary-500) 10%, var(--color-bg-card))' },
    sky:    { bg: 'color-mix(in srgb, var(--color-primary-400) 12%, var(--color-bg-card))' },
    teal:   { bg: 'color-mix(in srgb, var(--color-primary-500) 8%, var(--color-bg-card))' },
  }
  const c = colorMap[colorClass] || colorMap.blue
  return (
    <div
      className="p-3.5 rounded-xl cursor-default transition-all duration-300 hover:translate-y-[-2px]"
      style={{ background: c.bg, border: '1px solid var(--color-border, rgba(0,0,0,0.06))' }}
    >
      <span className="text-[10px] font-bold uppercase tracking-wider block" style={{ color: 'var(--color-text-secondary)' }}>{label}</span>
      <span className="text-[13px] font-bold block mt-0.5" style={{ color: 'var(--color-text-primary)' }}>{value}</span>
    </div>
  )
}

/* ── Main page ── */
export default function AppInfoPage() {
  const [appInfo, setAppInfo] = useState(null)
  const [currentVersion, setCurrentVersion] = useState(null)
  const [latestVersion, setLatestVersion] = useState(null)
  const [updateStatus, setUpdateStatus] = useState(null)
  const [updateVersion, setUpdateVersion] = useState(null)
  const [updateError, setUpdateError] = useState(null)
  const [isElectron, setIsElectron] = useState(false)

  // The native version check on shipped Windows clients sends no platform.
  // Use the same verified channel as the startup gate instead.
  const windowsChannel = typeof window !== 'undefined' &&
    window.electronAPI?.getPlatform?.() === 'win32' && Boolean(window.electronAPI?.getAppInfo)
  const checkForUpdates = useCallback(() => {
    if (windowsChannel) {
      setUpdateStatus('checking')
      setUpdateError(null)
      setUpdateVersion(null)
      window.electronAPI.getAppInfo().then(async info => {
        const available = await findDesktopUpdate(info, AbortSignal.timeout(12000))
        setLatestVersion(available || info.version)
        setUpdateStatus(available ? 'available' : 'up-to-date')
      }).catch(() => setUpdateStatus('error'))
      return
    }
    if (window.electronAPI?.checkForUpdate) {
      setUpdateStatus('checking')
      setUpdateError(null)
      setUpdateVersion(null)
      Promise.resolve(window.electronAPI.checkForUpdate({ silent: true })).catch(() => setUpdateStatus('error'))
    }
  }, [windowsChannel])

  useEffect(() => {
    const hasElectron = typeof window !== 'undefined' && (window.electronAPI !== undefined || window.isElectron === true)
    setIsElectron(hasElectron)
    let unsubscribe

    if (hasElectron && window.electronAPI) {
      if (window.electronAPI.getAppInfo) {
        window.electronAPI.getAppInfo().then(info => {
          setAppInfo(info)
          setCurrentVersion(info.version)
        }).catch(() => {
          if (window.electronAPI.getAppVersion) {
            window.electronAPI.getAppVersion().then(version => {
              setCurrentVersion(version)
              setAppInfo({ version })
            }).catch(() => {})
          }
        })
      } else if (window.electronAPI.getAppVersion) {
        window.electronAPI.getAppVersion().then(version => {
          setCurrentVersion(version)
          setAppInfo({ version })
        }).catch(() => {})
      }

      unsubscribe = subscribeToDesktopUpdates(window.electronAPI, data => {
        if (windowsChannel && ['checking', 'available', 'up-to-date'].includes(data.status)) return
        if (data.latestVersion || data.status === 'available') setLatestVersion(data.latestVersion || data.version)
        if (data.version) setUpdateVersion(data.version)
        if (data.message) setUpdateError(data.message)
        setUpdateStatus(data.status)
      })

      // Auto-check for updates on page visit
      checkForUpdates()
    }

    if (hasElectron && !windowsChannel && (!window.electronAPI?.onUpdateStatus || !window.electronAPI?.checkForUpdate)) {
      fetch('/api/desktop/min-version')
        .then(res => res.json())
        .then(data => {
          setLatestVersion(data.latestVersion)
          setUpdateStatus('up-to-date')
        })
        .catch(() => setUpdateStatus('error'))
    }
    return unsubscribe
  }, [checkForUpdates, windowsChannel])

  const needsWindowsInstaller = appInfo?.platform === 'win32' &&
    (!supportsDesktopInstall(window.electronAPI, appInfo) || appInfo.failedUpdateVersion === (latestVersion || updateVersion))
  const handleDownloadUpdate = useCallback(() => {
    const version = latestVersion || updateVersion
    // Use in-app update if available (Electron IPC)
    if (needsWindowsInstaller) {
      const url = windowsInstallerUrl(version)
      if (url) window.open(url, '_blank', 'noopener,noreferrer')
      return
    }
    if (supportsDesktopInstall(window.electronAPI, appInfo) && version) {
      startDesktopUpdate(window.electronAPI, currentVersion, version).catch(() => {
        setUpdateStatus('error')
        setUpdateError('Could not open the updater. Please try again.')
      })
      return
    }
    // Fallback: open download page in browser
    const platform = appInfo?.platform || window.electronAPI?.getPlatform?.() || window.platform
    const arch = appInfo?.arch
    if (!['win32', 'darwin'].includes(platform) || (platform === 'darwin' && !['x64', 'arm64'].includes(arch))) {
      window.open('https://github.com/TechMW26/Talio/releases/latest', '_blank')
      return
    }
    let downloadPath = '/download/mac-arm64'
    if (platform === 'win32') {
      downloadPath = '/download/windows'
    } else if (platform === 'darwin' && arch === 'x64') {
      downloadPath = '/download/mac-intel'
    }
    window.open('https://app.talio.in' + downloadPath, '_blank')
  }, [appInfo, currentVersion, updateVersion, latestVersion, needsWindowsInstaller])

  /* ── Not desktop ── */
  if (!isElectron) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center space-y-3">
          <HiOutlineComputerDesktop className="w-16 h-16 mx-auto text-default-300" />
          <Heading2 className="text-xl font-semibold text-default-700">Desktop App Only</Heading2>
          <p className="text-default-500 text-sm max-w-sm">
            App Info is only available in the Talio Desktop application.
          </p>
        </div>
      </div>
    )
  }

  const isLinux = (appInfo?.platform || window.electronAPI?.getPlatform?.() || window.platform) === 'linux'
  const platformLabel = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }
  const archLabel = { arm64: 'Apple Silicon (ARM64)', x64: 'Intel (x64)', ia32: 'x86 (32-bit)' }
  const isOutdated = isNewerDesktopVersion(currentVersion, latestVersion || updateVersion)
  const isUpToDate = currentVersion && ['up-to-date', 'available'].includes(updateStatus) && !isOutdated

  return (
    <div className="lg:min-h-[calc(100dvh-120px)] flex flex-col items-center justify-center px-4 sm:px-6 lg:px-10">

      {/* ── Hero ── */}
      <div className="text-center max-w-2xl mx-auto mb-8">
        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full mb-6 animate-[fadeInScale_0.5s_0.1s_ease_both]"
          style={{ background: 'var(--color-primary-50)', border: '1px solid var(--color-primary-100)' }}>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold"
            style={{ background: isOutdated ? 'rgba(245,158,11,0.15)' : 'var(--color-primary-100)', color: isOutdated ? '#F59E0B' : 'var(--color-primary-600)' }}>
            {isOutdated ? 'UPDATE' : 'LATEST'}
          </span>
          <span className="text-[13px] font-semibold" style={{ color: 'var(--color-text-secondary)' }}>
            Talio Desktop {currentVersion ? `v${currentVersion}` : ''}
          </span>
        </div>
        <Heading1 className="text-[clamp(32px,4vw,48px)] font-extrabold tracking-tighter leading-[1.1] animate-[fadeInUp_0.6s_0.2s_ease_both] opacity-0 [animation-fill-mode:forwards]" style={{ color: 'var(--color-text-primary)' }}>
          System{' '}
          <span style={{
            background: 'linear-gradient(to right, var(--color-primary-500), var(--color-primary-300))',
            WebkitBackgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
            backgroundClip: 'text',
          }}>Information.</span>
        </Heading1>
        <p className="mt-3 text-sm font-medium animate-[fadeInUp_0.6s_0.3s_ease_both] opacity-0 [animation-fill-mode:forwards]" style={{ color: 'var(--color-text-secondary)' }}>
          Complete overview of your desktop environment and update status.
        </p>
      </div>

      {appInfo?.platform === 'win32' && (
        <div className="mb-4 w-full max-w-[1100px] rounded-2xl border border-default-200 p-4">
          <WindowsRecoveryCheck />
          <TalioWatchdog inline />
        </div>
      )}

      {/* ── Info Grid ── */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 w-full max-w-[1100px]">

        {/* ── System Details (5 cols) ── */}
        <GlassCard className="md:col-span-5 animate-[fadeInUp_0.8s_0.4s_cubic-bezier(0.16,1,0.3,1)_both]">
          <div className="p-5">
            <div className="flex items-center justify-between mb-4">
              <Heading3 className="text-base font-bold tracking-tight" style={{ color: 'var(--color-text-primary)' }}>System Details</Heading3>
            </div>

            {!appInfo ? (
              <div className="flex items-center justify-center py-8 gap-3">
                <Spinner size="sm" />
                <span className="text-sm" style={{ color: 'var(--color-text-secondary)' }}>Loading...</span>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <DetailItem label="Platform" value={platformLabel[appInfo.platform] || appInfo.platform || 'Unknown'} colorClass="blue" />
                <DetailItem label="Architecture" value={archLabel[appInfo.arch] || appInfo.arch || 'Unknown'} colorClass="indigo" />
                <DetailItem label="Version" value={`v${appInfo.version}`} colorClass="sky" />
                <DetailItem label="Status" value={appInfo.isPackaged ? 'Production' : 'Development'} colorClass="teal" />
              </div>
            )}
          </div>
        </GlassCard>

        {/* ── Software Update (4 cols) ── */}
        <GlassCard className="md:col-span-4 animate-[fadeInUp_0.8s_0.5s_cubic-bezier(0.16,1,0.3,1)_both]">
          <div className="p-5 flex flex-col justify-between h-full">
            <div className="relative z-10">
              <div className="flex items-center gap-2 mb-1.5">
                <span className="text-base font-bold tracking-tight" style={{ color: 'var(--color-text-primary)' }}>Software Update</span>
              </div>

              {isUpToDate && (
                <>
                  <span className="text-3xl font-extrabold tracking-tighter leading-none block mt-3" style={{ color: 'var(--color-text-primary)' }}>Up to date</span>
                  <span className="inline-block mt-2 px-2 py-0.5 rounded-md text-[11px] font-bold text-emerald-600 dark:text-emerald-400"
                    style={{ background: 'rgba(16,185,129,0.1)', border: '1px solid rgba(16,185,129,0.2)' }}>
                    v{currentVersion}
                  </span>
                </>
              )}

              {updateStatus === 'checking' && (
                <div className="flex items-center gap-3 mt-4">
                  <Spinner size="sm" />
                  <span className="text-sm" style={{ color: 'var(--color-text-secondary)' }}>Checking for updates...</span>
                </div>
              )}

              {isOutdated && updateStatus !== 'checking' && updateStatus !== 'error' && (
                <>
                  <span className="text-3xl font-extrabold tracking-tighter leading-none block mt-3" style={{ color: 'var(--color-text-primary)' }}>v{updateVersion || latestVersion}</span>
                  <span className="inline-block mt-2 px-2 py-0.5 rounded-md text-[11px] font-bold text-amber-600 dark:text-amber-400"
                    style={{ background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.2)' }}>
                    Update Available
                  </span>
                </>
              )}

              {updateStatus === 'error' && (
                <>
                  <span className="text-3xl font-extrabold tracking-tighter leading-none block mt-3 text-red-500">Error</span>
                  <p className="text-xs text-red-500/80 mt-1">{updateError || 'Update check failed'}</p>
                </>
              )}

              {!updateStatus && !isOutdated && (
                <>
                  <span className="text-3xl font-extrabold tracking-tighter leading-none block mt-3" style={{ color: 'var(--color-text-primary)' }}>
                    {currentVersion ? `v${currentVersion}` : '...'}
                  </span>
                  <span className="inline-block mt-2 px-2 py-0.5 rounded-md text-[11px] font-bold" style={{ color: 'var(--color-text-secondary)', background: 'var(--color-primary-50)', border: '1px solid var(--color-primary-100)' }}>
                    Checking...
                  </span>
                </>
              )}
            </div>

            {/* Action buttons */}
            <div className="relative z-10 mt-6 space-y-3">
              {isOutdated && updateStatus !== 'checking' && (isLinux ? (
                <LinuxDownloads version={latestVersion || updateVersion} arch={appInfo?.arch} />
              ) : (
                <Button
                  onPress={handleDownloadUpdate}
                  className="w-full font-bold"
                  color="warning"
                  variant="flat"
                  startContent={<HiOutlineArrowDownTray className="w-4 h-4" />}
                  size="sm"
                  radius="lg"
                >
                  {needsWindowsInstaller ? 'Download Windows installer' : 'Update to v' + (latestVersion || updateVersion)}
                </Button>
              ))}
              {(!updateStatus || updateStatus === 'up-to-date' || updateStatus === 'error') && !isOutdated && (
                <Button
                  onPress={checkForUpdates}
                  className="w-full font-bold"
                  color="primary"
                  variant="flat"
                  startContent={<HiOutlineArrowPath className="w-4 h-4" />}
                  isLoading={updateStatus === 'checking'}
                  size="sm"
                  radius="lg"
                >
                  Check for Updates
                </Button>
              )}
            </div>
          </div>
        </GlassCard>

        {/* ── Right Column (3 cols) ── */}
        <div className="md:col-span-3 flex flex-col gap-3">
          <div className="animate-[fadeInUp_0.5s_0.6s_ease_both] opacity-0 [animation-fill-mode:forwards]">
            <CopyPill label="Current Version" value={currentVersion ? `v${currentVersion}` : '...'} />
          </div>
          <div className="animate-[fadeInUp_0.5s_0.7s_ease_both] opacity-0 [animation-fill-mode:forwards]">
            <CopyPill label="User Data" value={appInfo?.userDataPath || '...'} />
          </div>

          {/* Latest version card */}
          <div className="flex-1 rounded-xl p-5 flex flex-col items-center justify-center relative overflow-hidden transition-all duration-300 animate-[fadeInUp_0.8s_0.8s_cubic-bezier(0.16,1,0.3,1)_both]"
            style={{
              background: 'var(--color-bg-card)',
              border: '1px solid var(--color-border, rgba(0,0,0,0.08))',
              minHeight: '100px',
            }}
          >
            <div className="relative z-10 text-center">
              <span className="text-[10px] font-bold uppercase tracking-wider block mb-1.5" style={{ color: 'var(--color-text-secondary)' }}>Latest Available</span>
              <strong className="text-2xl font-extrabold tracking-tighter leading-none block" style={{ color: 'var(--color-text-primary)' }}>
                {latestVersion ? `v${latestVersion}` : '...'}
              </strong>
              {isOutdated && (
                <span className="block mt-2 px-2 py-0.5 rounded text-[10px] font-bold text-amber-600 dark:text-amber-400"
                  style={{ background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.2)' }}>
                  Newer version available
                </span>
              )}
              {!isOutdated && currentVersion && latestVersion && (
                <span className="block mt-2 px-2 py-0.5 rounded text-[10px] font-bold text-emerald-600 dark:text-emerald-400"
                  style={{ background: 'rgba(16,185,129,0.1)', border: '1px solid rgba(16,185,129,0.2)' }}>
                  You&apos;re on the latest
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ── Footer ── */}
      <p className="text-center text-xs mt-6" style={{ color: 'var(--color-text-secondary)' }}>
        © {new Date().getFullYear()} MW FutureTech Pvt. Ltd. All rights reserved.
      </p>
    </div>
  )
}
