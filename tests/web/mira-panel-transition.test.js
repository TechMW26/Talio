import { render } from '@testing-library/react'
import useMiraPipStack from '@/hooks/useMiraPipStack'
import fs from 'fs'

function Panel({ pip }) {
  const ref = useMiraPipStack()
  return <div><div data-native-pip-surface><div className="mira-workspace">
    {pip && <div data-testid="face" ref={ref} />}
  </div></div></div>
}

test('only a mounted compact panel reserves space and watches its own host', () => {
  const observe = jest.spyOn(MutationObserver.prototype, 'observe')
  const key = '--mira-pip-stack-height'
  const height = () => document.documentElement.style.getPropertyValue(key)
  try {
    const { rerender, unmount } = render(<Panel pip={false} />)
    expect(observe).not.toHaveBeenCalled()
    expect(height()).toBe('')
    rerender(<Panel pip />)
    expect(height()).toBe('12px') // jsdom has zero layout height plus the stack gutter.
    expect(observe).toHaveBeenCalledWith(document.querySelector('[data-native-pip-surface]').parentElement, { childList: true })
    expect(observe).not.toHaveBeenCalledWith(document.body, expect.anything())
    rerender(<Panel pip={false} />)
    expect(height()).toBe('')
    rerender(<Panel pip />)
    unmount()
    expect(height()).toBe('')
  } finally { observe.mockRestore() }
})

test('Mira becomes interactive immediately, without pausing for two paint frames', () => {
  const source = fs.readFileSync('components/MiraChatSidebar.js', 'utf8')
  expect(source).toContain("isOpen && !pip ? 'talio-popup-panel' : ''")
  expect(source).toContain("visibility: isOpen ? 'visible' : 'hidden'")
  expect(source).toContain('hidden={!isOpen || pip}')
  expect(source).toContain('inert={!isOpen ? true : undefined}')
  expect(source).not.toContain('useMiraPanelVisible')
  expect(source).not.toContain('mounts.observe(document.body')
})
