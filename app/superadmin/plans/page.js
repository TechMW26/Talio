'use client'
import CompactSection from '@/components/mobile/CompactSection'

import Link from 'next/link'
import PlanSummary from '@/components/superadmin/PlanSummary'
import { PLAN_TEMPLATES, FEATURE_DEFINITIONS, getFeaturesForPlan } from '@/lib/planFeatures'

export default function PlansPage() {
  return <main className="space-y-6">
    <header>
      <h1 className="text-2xl font-bold text-gray-900">Plans & entitlements</h1>
      <p className="mt-2 text-sm text-gray-600">Assign a plan from a company’s Subscription tab. Every user inherits its entitlements, subject to their existing role permissions.</p>
      <Link className="mt-3 inline-block font-medium text-purple-700" href="/superadmin/companies">Manage company subscriptions →</Link>
    </header>
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
      {Object.keys(PLAN_TEMPLATES).map(plan => <article key={plan} className="rounded-2xl border border-gray-200 bg-white p-4">
        <PlanSummary plan={plan} />
        <CompactSection title="Included features" tablet>
        <h2 data-compact-caption="" className="mt-4 mb-2 text-sm font-semibold text-gray-900">Included features</h2>
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm text-gray-600">
          {Object.entries(getFeaturesForPlan(plan)).filter(([, enabled]) => enabled).map(([key]) => <li key={key}>✓ {FEATURE_DEFINITIONS[key]?.label || key}</li>)}
        </ul>
        </CompactSection>
      </article>)}
    </div>
  </main>
}
