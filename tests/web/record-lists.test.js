import fs from 'fs'
import postcss from 'postcss'
import { render, screen } from '@testing-library/react'
import RecordIdentity from '@/components/profile/RecordIdentity'

test('directory identities preserve the supplied link and detail, not other account fields', () => {
  const person = { employeeId: { firstName: 'Sam', lastName: 'Lee', avatar: '/photo.jpg' }, email: 'hidden@example.test' }
  const { container, rerender } = render(
    <RecordIdentity person={person} detail="T123"><a href="/member">Sam Lee</a></RecordIdentity>
  )
  expect(screen.getByRole('link', { name: 'Sam Lee' })).toHaveAttribute('href', '/member')
  expect(screen.getByText('T123')).toBeVisible()
  expect(container.querySelector('img')).toHaveAttribute('src', '/photo.jpg')
  expect(container).not.toHaveTextContent(person.email)

  rerender(<RecordIdentity person={{ firstName: 'Sam', lastName: 'Lee' }}>Sam Lee</RecordIdentity>)
  expect(screen.getByText('SL')).toBeVisible()
  expect(screen.queryByText('T123')).toBeNull()
})

test('both table types share a desktop frame and sticky actions follow the row, not spanning cells', () => {
  const css = postcss.parse(fs.readFileSync('styles/record-lists.css', 'utf8'))
  const rules = []
  css.walkRules(rule => rules.push(rule))
  const frame = rules.find(rule => rule.selector.includes('div:has(> table') && rule.selector.includes('data-surface'))
  const actions = rules.find(rule => rule.selector.includes('data-sticky-actions'))
  for (const rule of [frame, actions]) {
    expect(rule.parent.params).toContain('min-width: 768px')
    expect(rule.selector).toContain('data-compact-records')
    expect(rule.selector).toContain('data-record-list')
  }
  expect(frame.toString()).toContain('overflow-x: auto')
  expect(actions.selector).toContain(':not([colspan])')
  expect(actions.toString()).toContain('background-color: inherit')
})
