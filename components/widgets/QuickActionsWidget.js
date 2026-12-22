'use client'

import widgetStyles from './WidgetDesign.module.css'

import { useRouter } from 'next/navigation'
import { NativeButton } from '@/components/ui/fernly/native'
import { useCompanyFeatures } from '@/contexts/CompanyFeaturesContext'

export default function QuickActionsWidget() {
    const router = useRouter()
    const { isFeatureEnabled } = useCompanyFeatures()

    const actions = [
        { label: 'Request Leave', path: '/dashboard/leave/requests', featureKey: 'leaveManagement' },
        { label: 'My Tasks', path: '/dashboard/projects', featureKey: 'projects' },
        { label: 'Payroll', path: '/dashboard/payroll', featureKey: 'payroll' },
        { label: 'Travel Request', path: '/dashboard/travel' },
        { label: 'Documents', path: '/dashboard/documents', featureKey: 'documents' },
        { label: 'My Profile', path: '/dashboard/profile' },
    ].filter((action) => !action.featureKey || isFeatureEnabled(action.featureKey))

    return (
        <section aria-label="Quick Actions" className={widgetStyles.quickActions}>
            <h3>Quick Actions</h3>
            <div className={widgetStyles.quickActionsGrid}>
                {actions.map(action => (
                    <NativeButton key={action.path} type="button" className={widgetStyles.actionButton}
                        onClick={() => router.push(action.path)}>
                        {action.label}
                    </NativeButton>
                ))}
            </div>
        </section>
    )
}
