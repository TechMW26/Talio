import { balanceAlternatives, leaveTypeKey } from '@/lib/leavePolicy'

const CL = { leaveType: { code: 'CL', name: 'Casual Leave' }, available: 1.17 }
const SL = { leaveType: { code: 'SL', name: 'Sick Leave' }, available: 0.83 }
const EL = { leaveType: { code: 'EL', name: 'Earned Leave' }, available: 7.5 }
const lockedEL = { ...EL, available: 3, isLocked: true }
const LOP = { leaveType: { code: 'LWP', name: 'Loss of Pay' }, isLeaveWithoutPay: true, requiresBalance: false }

test('short CL with no other cover offers Loss of Pay only', () => {
  const { switchTo, lop } = balanceAlternatives([CL, SL, lockedEL, LOP], 'CL', 2)
  expect(switchTo).toEqual([])
  expect(leaveTypeKey(lop)).toBe('LWP')
})

test('short CL with enough Earned Leave offers EL and hides Loss of Pay', () => {
  const { switchTo, lop } = balanceAlternatives([CL, SL, EL, LOP], 'CL', 2)
  expect(switchTo.map(leaveTypeKey)).toEqual(['EL'])
  expect(lop).toBeNull()
})

test('the selected type, locked, manual and too-small types are never offered', () => {
  const manual = { leaveType: { code: 'BL', name: 'Bereavement' }, available: 5, manualAllocation: true }
  const { switchTo } = balanceAlternatives([CL, lockedEL, manual, { ...SL, available: 3 }], 'SL', 2)
  expect(switchTo.map(leaveTypeKey)).toEqual([])
})

test('the Apply Leave page shows the alternatives and lets the user switch type', () => {
  const source = require('fs').readFileSync('app/dashboard/leave/apply/page.js', 'utf8')
  expect(source).toContain('const alternatives = balanceError ? balanceAlternatives(leaveBalance, formData.leaveType, days) : null')
  expect(source).toContain('Apply as Loss of Pay (unpaid)')
  expect(source).toContain("setFormData(prev => ({ ...prev, leaveType: leaveTypeKey(balance) }))")
})
