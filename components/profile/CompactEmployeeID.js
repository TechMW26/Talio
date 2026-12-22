'use client'

import { useState } from 'react'
import Image from 'next/image'
import { HiOutlineCamera } from 'react-icons/hi2'
import { formatDesignation, formatDepartments } from '@/lib/formatters'
import { LOGO_BACKGROUND_FALLBACK, sampleLogoBackground } from '@/lib/client/logoContrast'
import ProfileAvatar from './ProfileAvatar'
import styles from './CompactEmployeeID.module.css'

function dateLabel(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Not set'
  return new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

export default function CompactEmployeeID({ employee, onImageClick, uploadingImage }) {
  const [back, setBack] = useState(false)
  const [logo, setLogo] = useState(null)
  const company = employee.company?.name || 'Talio'
  const src = employee.company?.logo
  const appearance = logo?.src === src ? logo : null
  const name = [employee.firstName, employee.lastName].filter(Boolean).join(' ') || 'Employee'
  const status = employee.status === 'active' ? 'Active Employee' : employee.status?.replace(/_/g, ' ')
  const details = [
    ['Phone', employee.phone], ['Blood group', employee.bloodGroup],
    ['Date of birth', dateLabel(employee.dateOfBirth)], ['Joined', dateLabel(employee.dateOfJoining)],
    ['Email', employee.email], ['Address', employee.address],
  ]
  return <div className={styles.badge}>
    <div className={styles.company}>
      {src && !appearance?.failed && <Image key={src} src={src} alt="" width={38} height={26} unoptimized
        style={{ background: appearance?.background || LOGO_BACKGROUND_FALLBACK }}
        onLoad={event => setLogo({ src, background: sampleLogoBackground(event.currentTarget) })}
        onError={() => setLogo({ src, failed: true })} />}
      {company}
    </div>
    {!back ? <div className={styles.person}>
      <button type="button" className={styles.photo} onClick={onImageClick}
        disabled={uploadingImage} aria-label={uploadingImage ? 'Uploading photo' : 'Update profile photo'}>
        <ProfileAvatar person={employee} name={name} size={74} />
        <span>{uploadingImage ? '…' : <HiOutlineCamera aria-hidden="true" />}</span>
      </button>
      <div>
        <strong>{name}</strong>
        <p>{formatDesignation(employee.designation)}</p>
        <p>{[employee.employeeCode, formatDepartments(employee)].filter(s => s && s !== 'N/A').join(' · ')}</p>
      </div>
    </div> : <dl className={styles.fields}>
      {details.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || 'Not set'}</dd></div>)}
    </dl>}
    <div className={styles.footer}>
      <span>{back ? 'Return to ' + company : status || 'Employee ID'}</span>
      <button type="button" aria-expanded={back} onClick={() => setBack(value => !value)}>
        {back ? 'Show front' : 'Flip ID'}
      </button>
    </div>
  </div>
}
