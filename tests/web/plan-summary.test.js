import { render, screen } from '@testing-library/react'
import PlanSummary from '@/components/superadmin/PlanSummary'
import PlansPage from '@/app/superadmin/plans/page'
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href, ...rest }) => <a href={href} {...rest}>{children}</a> }))
test('Starter displays monthly AI units, correct capacity and annual price', () => {
  render(<PlanSummary plan="starter" />)
  expect(screen.getByText('30 Mira credits/user/month')).toBeInTheDocument()
  expect(screen.getByText('Up to 100 active users')).toBeInTheDocument()
  expect(screen.getByText(/₹224\/user\/month billed annually/)).toBeInTheDocument()
})
test('Custom summary reflects negotiated company limits rather than defaults', () => {
  render(<PlanSummary plan="custom" company={{ subscription: { maxUsers: 80, maxStorageGB: 20 }, miraTokens: { perUserAllocation: 200 } }} />)
  expect(screen.getByText('Up to 80 active users')).toBeInTheDocument()
  expect(screen.getByText('20 GB storage')).toBeInTheDocument()
})
test('plan catalogue renders all six plans and the management route', () => {
  render(<PlansPage />)
  expect(screen.getAllByRole('region', { name: 'Plan entitlements' })).toHaveLength(6)
  expect(screen.getByRole('link', { name: /Manage company subscriptions/ })).toHaveAttribute('href', '/superadmin/companies')
})
test('Enterprise catalogue says 500+ while company view shows its purchased cap', () => {
  const { rerender } = render(<PlanSummary plan="enterprise" />)
  expect(screen.getByText('500+ active users (quoted capacity)')).toBeInTheDocument()
  rerender(<PlanSummary plan="enterprise" company={{ subscription: { maxUsers: 1500 } }} />)
  expect(screen.getByText('Up to 1500 active users')).toBeInTheDocument()
})
