import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { Select, Popover } from '@/components/ui/PopupMotion'
import { SelectItem, PopoverTrigger, PopoverContent, Button } from '@heroui/react'
import { StrictMode } from 'react'
import ModalPortal from '@/components/ui/ModalPortal'
import LegacyPortal from '@/components/ModalPortal'
import Modal from '@/components/ui/Modal'
import { popupProps } from '@/lib/client/fernlyMotion'

beforeEach(() => {
  window.matchMedia = jest.fn(() => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  Element.prototype.scrollIntoView = jest.fn()
})

test('shared select preserves React Aria collection discovery and selection', async () => {
  const change = jest.fn()
  render(<Select label="Team" onSelectionChange={change}>
    <SelectItem key="operations">Operations</SelectItem>
    <SelectItem key="engineering">Engineering</SelectItem>
  </Select>)
  fireEvent.click(screen.getByRole('button'))
  expect(await screen.findByRole('listbox')).toBeVisible()
  expect(screen.getByRole('listbox').closest('.talio-popup-panel')).not.toBeNull()
  fireEvent.click(await screen.findByRole('option', { name: 'Engineering' }))
  await waitFor(() => expect(change).toHaveBeenCalled())
  expect([...change.mock.calls.at(-1)[0]]).toEqual(['engineering'])
})

test('shared popover retains accessible content and Escape dismissal', async () => {
  render(<Popover><PopoverTrigger><Button>Show details</Button></PopoverTrigger>
    <PopoverContent><p>Popover details</p></PopoverContent></Popover>)
  fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
  const dialog = await screen.findByRole('dialog')
  expect(dialog).toHaveClass('talio-popup-panel')
  expect(screen.getByText('Popover details')).toBeVisible()
  fireEvent.keyDown(dialog, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

test('popup classes preserve custom slots, avoid the second motion engine and respect explicit opt-outs', () => {
  const props = { classNames: { base: 'compact', header: 'title' } }
  expect(popupProps(props)).toEqual({ disableAnimation: true, classNames: { base: 'compact talio-popup-panel', header: 'title' } })
  expect(popupProps({ ...props, disableAnimation: true }).classNames).toEqual(props.classNames)
})

test('both portal APIs mount in the opening commit and restore the prior scroll lock only after the last close', () => {
  const original = document.body.style.overflow
  document.body.style.overflow = 'scroll'
  const ui = (one, two) => <StrictMode>
    <LegacyPortal show={one}>Parent</LegacyPortal>
    <ModalPortal isOpen={two}>Nested</ModalPortal>
  </StrictMode>
  const view = render(ui(false, false))
  try {
    view.rerender(ui(true, true))
    expect(screen.getByText('Nested')).toBeInTheDocument()
    expect(document.body.style.overflow).toBe('hidden')
    view.rerender(ui(false, true))
    expect(document.body.style.overflow).toBe('hidden')
    view.rerender(ui(false, false))
    expect(document.body.style.overflow).toBe('scroll')
    view.rerender(ui(true, false))
    expect(screen.getByText('Parent')).toBeVisible()
  } finally {
    view.unmount()
    expect(document.body.style.overflow).toBe('scroll')
    document.body.style.overflow = original
  }
})

test('Escape only requests dismissal from the topmost custom popup', () => {
  const one = jest.fn()
  const two = jest.fn()
  render(<><Modal isOpen onClose={one} /><Modal isOpen onClose={two} /></>)
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(two).toHaveBeenCalledTimes(1)
  expect(one).not.toHaveBeenCalled()
})

test('custom popup keeps Tab inside and restores focus to its trigger', () => {
  const ui = open => <><button>Open</button>
    <Modal isOpen={open} title="Task"><input aria-label="Description" /></Modal></>
  const view = render(ui(false))
  const trigger = screen.getByRole('button', { name: 'Open' })
  trigger.focus()
  view.rerender(ui(true))
  const panel = screen.getByRole('dialog', { name: 'Task' })
  expect(panel).toHaveFocus()
  fireEvent.keyDown(panel, { key: 'Tab', shiftKey: true })
  const field = screen.getByRole('textbox')
  expect(field).toHaveFocus()
  fireEvent.keyDown(field, { key: 'Tab' })
  expect(screen.getByRole('button', { name: 'Close modal' })).toHaveFocus()
  view.rerender(ui(false))
  expect(trigger).toHaveFocus()
})
