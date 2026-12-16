import { PLAN_TEMPLATES } from '@/lib/planFeatures'

export default function PlanSummary({ plan, company }) {
  const template = PLAN_TEMPLATES[plan]
  if (!template) return null
  return (
    <section aria-label="Plan entitlements" className="rounded-2xl border border-purple-200 bg-purple-50 p-5 text-sm text-gray-800">
      <h3 className="font-semibold text-purple-900">{template.label} plan</h3>
      <p className="mt-1">{template.priceLabel}{template.annualPrice ? ` · ₹${template.annualPrice}/user/month billed annually` : ''}</p>
      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
        <span>{plan === 'enterprise' && !company ? '500+ active users (quoted capacity)' : `Up to ${company?.subscription?.maxUsers ?? template.maxUsers} active users`}</span>
        <span>{company?.subscription?.maxStorageGB ?? template.maxStorageGB} GB storage</span>
        <span>{!company && ['enterprise', 'custom'].includes(plan) ? 'Mira credits based on the net monthly seat price' : `${company?.miraTokens?.perUserAllocation ?? template.miraTokensPerUser} Mira credits/user/${plan === 'trial' && (!company || company.miraTokens?.policyVersion === 2) ? 'trial' : 'month'}`}</span>
      </div>
      <p className="mt-3 text-xs text-gray-600">{plan === 'custom' ? 'Custom limits and features are configurable below.' : plan === 'enterprise' ? '500 is the default user allocation, not a plan ceiling. Set the agreed user cap and Mira allowance for this company.' : 'Features follow this plan. Select Custom for negotiated overrides.'} Zero Mira units means no allowance, not unlimited usage. Role permissions still apply.</p>
    </section>
  )
}
