'use client'

import widgetStyles from './WidgetDesign.module.css'

import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/fernly'
import { useCompanyFeatures } from '@/contexts/CompanyFeaturesContext'

export default function QuickActionsWidget() {
    const router = useRouter()
    const { isFeatureEnabled } = useCompanyFeatures()

    const actions = [
        { label: 'Request Leave', path: '/dashboard/leave/requests', color: 'primary', featureKey: 'leaveManagement' },
        { label: 'My Tasks', path: '/dashboard/projects', color: 'secondary', featureKey: 'projects' },
        { label: 'Payroll', path: '/dashboard/payroll', color: 'success', featureKey: 'payroll' },
        { label: 'Travel Request', path: '/dashboard/travel', color: 'warning' },
        { label: 'Documents', path: '/dashboard/documents', color: 'default', featureKey: 'documents' },
        { label: 'My Profile', path: '/dashboard/profile', color: 'primary' },
    ].filter((action) => !action.featureKey || isFeatureEnabled(action.featureKey))

    return (
        <div className={`${widgetStyles.surface} p-4 sm:p-6 flex-1 flex flex-col h-full`}>
            <div className="mb-4">
                <h3 className={`${widgetStyles.title} text-base sm:text-lg font-bold text-default-900`}>Quick Actions</h3>
            </div>

            <div className={`${widgetStyles.quickActionsGrid} grid gap-3 flex-1`}>
                {actions.map((action) => {
                    return (
                        <Button data-widget-card="" data-widget-tone={action.color}
                            key={action.path}
                            variant="flat"
                            color={action.color}
                            onPress={() => router.push(action.path)}
                            className="px-4 py-3 sm:px-5 h-auto min-h-[48px] w-full min-w-0 flex flex-row justify-start items-center text-left whitespace-normal border border-default-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500"
                            radius="lg"
                        >
                            <span className="min-w-0 text-base sm:text-lg leading-snug font-semibold text-default-900">{action.label}</span>
                        </Button>
                    )
                })}
            </div>
        </div>
    )
}
