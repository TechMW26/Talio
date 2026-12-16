import { quotedMiraCredits } from '@/lib/planEntitlements'

export default function MiraSeatQuote({ value, onChange }) {
  return <label className="block text-sm text-gray-700">
    Net monthly contract price per seat (₹, excluding tax)
    <input type="number" min="0" step="0.01" max="1000000000" value={value}
      onChange={e => onChange(Math.max(0, Math.min(1e9, Number(e.target.value) || 0)))}
      className="mt-2 block w-full rounded-xl border border-gray-200 px-4 py-3" />
    <span className="mt-1 block text-xs">{quotedMiraCredits(value)} Mira credits/user/month when Mira is enabled. Annual contracts: enter the monthly equivalent.</span>
  </label>
}
