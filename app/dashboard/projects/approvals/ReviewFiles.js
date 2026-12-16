import { useEffect, useState } from 'react'
import { HiOutlineArrowDownTray, HiOutlineArrowUpRight, HiOutlineDocumentText, HiOutlinePhoto } from 'react-icons/hi2'
import { NativeButton } from '@/components/ui/fernly/native'
import { downloadDocumentFile, fetchDocumentFile } from '@/lib/client/documentFile'
import { relatedFiles, safeLink } from './approvalDisplay'
import styles from './approvals.module.css'

export function TextWithLinks({ text }) {
  return String(text || '').split(/(https?:\/\/[^\s<>"']+)/gi).map((part, index) => {
    if (!(index % 2)) return part
    const link = part.replace(/[.,;!?)\]]+$/, '')
    const url = safeLink(link)
    return url ? <span key={index}><a href={url} rel="noopener noreferrer" target="_blank">{link}</a>{part.slice(link.length)}</span> : part
  })
}

function ReviewFile({ file }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [preview, setPreview] = useState('')
  const picture = /\.(png|jpe?g|webp|gif|avif)$/i.test(file.name)
  const Icon = picture ? HiOutlinePhoto : HiOutlineDocumentText
  const label = <><Icon aria-hidden="true" /><span><strong>{file.name}</strong>
    <small>{file.source}{Number(file.size) > 0 ? ' · ' + (file.size < 1048576
      ? Math.ceil(file.size / 1024) + ' KB' : (file.size / 1048576).toFixed(1) + ' MB') : ''}</small></span></>
  const [imageUrl, setImageUrl] = useState('')
  useEffect(() => {
    if (!preview) { setImageUrl(''); return }
    const url = URL.createObjectURL(preview)
    setImageUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [preview])

  async function open() {
    if (preview) { setPreview(''); return }
    setBusy(true)
    setError(false)
    try {
      if (!picture) return await downloadDocumentFile(file)
      const blob = await fetchDocumentFile(file.url)
      if (!/^image\/(png|jpeg|webp|gif|avif)$/i.test(blob.type)) return await downloadDocumentFile(file)
      setPreview(blob)
    } catch { setError(true) } finally { setBusy(false) }
  }

  return <li>
    {!file.url ? <div className={styles.file}>{label}<small>Unavailable</small></div>
      : !file.url.startsWith('/') ? <a href={file.url} target="_blank" rel="noopener noreferrer" className={styles.file}>
        {label}<HiOutlineArrowUpRight aria-label="Open file" /></a>
        : <NativeButton type="button" disabled={busy} onClick={open} className={styles.file}>
          {label}{busy ? 'Loading…' : preview ? 'Close preview' : picture ? 'Preview' : <HiOutlineArrowDownTray aria-label="Download" />}
        </NativeButton>}
    {error && <span role="alert">Couldn’t open this file. Check your access or try again.</span>}
    {imageUrl && <div className={styles.preview}>
      {/* Local authenticated blob URLs cannot go through the Next image optimizer. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={imageUrl} alt={file.name} />
      <a download={file.name} href={imageUrl}>Download file</a>
    </div>}
  </li>
}

export default function ReviewFiles({ row, task }) {
  const files = relatedFiles(row, task)
  return <section>
    <h3>Attachments {files.length > 0 && <span>{files.length}</span>}</h3>
    {files.length ? <ul className={styles.files}>{files.map((file, i) => <ReviewFile key={file.url || i} file={file} />)}</ul>
      : <p className={styles.muted}>No files attached.</p>}
  </section>
}
