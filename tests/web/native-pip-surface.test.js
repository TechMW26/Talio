import { createRef, useEffect } from 'react'
import { act, render, screen } from '@testing-library/react'
import NativePipSurface from '@/components/ui/NativePipSurface'

function fakeWindow() {
  const events = new EventTarget()
  const target = {
    document: document.implementation.createHTMLDocument('PiP'), closed: false,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    close: jest.fn(() => { target.closed = true; events.dispatchEvent(new Event('pagehide')) }),
  }
  return target
}

beforeEach(() => { jest.spyOn(document, 'hasFocus').mockReturnValue(true) })
test('desktop meeting host and panel share one clipped outline', async () => {
  const target = fakeWindow()
  target.resizeTo = jest.fn()
  window.electronAPI = { nativePip: true }
  jest.spyOn(window, 'open').mockReturnValue(target)
  const ref = createRef()
  render(<NativePipSurface ref={ref}><section data-meeting-pip="expanded">Radius test</section></NativePipSurface>)
  await act(async () => { await ref.current.open() })
  const css = target.document.head.textContent
  expect(css).toContain('overflow:hidden;border-radius:var(--meeting-pip-radius,24px)')
  expect(css).toContain('border-radius:var(--meeting-pip-radius,24px)!important;box-shadow:none!important')
  expect(css).toContain('--meeting-pip-radius:16px')
  expect(css).toContain('--meeting-pip-radius:9999px')
  act(() => target.close())
  delete window.electronAPI
})
test('meeting preserves inline dimensions instead of shrinking with the child viewport', async () => {
  const target = fakeWindow()
  Object.assign(target, { innerWidth: 200, innerHeight: 100, resizeTo: jest.fn() })
  window.electronAPI = { nativePip: true }
  const open = jest.spyOn(window, 'open').mockReturnValue(target)
  const ref = createRef()
  render(<NativePipSurface ref={ref}><section data-meeting-pip="expanded">Meeting video<button>Mute</button></section></NativePipSurface>)
  const panel = screen.getByText('Meeting video')
  panel.getBoundingClientRect = () => panel.ownerDocument === document ? { width: 512, height: 416 } : { width: 188, height: 68 }
  await act(async () => { await ref.current.open() })
  expect(open).toHaveBeenCalledWith('about:blank', 'talio-live-pip', 'width=512,height=416')
  expect(target.resizeTo).toHaveBeenLastCalledWith(512, 416)
  expect(target.document.body.contains(panel)).toBe(true)
  expect(target.document.head.textContent).not.toContain('[data-meeting-pip] footer{')
  expect(target.document.head.textContent).not.toContain('[data-meeting-pip] button svg{')
  expect(target.document.head.textContent).toContain('max-height:none!important')
  await act(async () => { panel.setAttribute('data-meeting-pip', 'compact') })
  expect(target.resizeTo).toHaveBeenLastCalledWith(352, 84)
  await act(async () => { panel.setAttribute('data-meeting-pip', 'expanded') })
  expect(target.resizeTo).toHaveBeenLastCalledWith(512, 416)
  act(() => target.close())
})
test('MIRA supports dragging, flushes the final position, and leaves buttons clickable', async () => {
  const target = fakeWindow()
  Object.assign(target, { screenX: 100, screenY: 200, requestAnimationFrame: jest.fn(() => 1), cancelAnimationFrame: jest.fn() })
  const moveLivePip = jest.fn().mockResolvedValue({ success: true })
  window.electronAPI = { nativePip: true, moveLivePip }
  jest.spyOn(window, 'open').mockReturnValue(target)
  const ref = createRef()
  render(<NativePipSurface ref={ref}><div className="mira-workspace">Drag here<button>Close</button></div></NativePipSurface>)
  await act(async () => { await ref.current.open() })
  const panel = target.document.querySelector('.mira-workspace')
  const pointer = (node, type, x, y) => node.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, screenX: x, screenY: y }))
  pointer(panel, 'pointerdown', 110, 210)
  pointer(panel, 'pointermove', 160, 240)
  pointer(panel, 'pointerup', 160, 240)
  expect(moveLivePip).toHaveBeenLastCalledWith({ x: 150, y: 230 })
  const click = new MouseEvent('click', { bubbles: true, cancelable: true })
  panel.dispatchEvent(click)
  expect(click.defaultPrevented).toBe(true)
  moveLivePip.mockClear()
  const button = panel.querySelector('button')
  pointer(button, 'pointerdown', 110, 210)
  pointer(button, 'pointermove', 160, 240)
  pointer(button, 'pointerup', 160, 240)
  expect(moveLivePip).not.toHaveBeenCalled()
  act(() => target.close())
})
test('desktop MIRA starts at stable dimensions and fits without phantom browser chrome', async () => {
  const target = fakeWindow()
  Object.assign(target, { innerWidth: 340, innerHeight: 300, outerWidth: 360, outerHeight: 350, resizeTo: jest.fn() })
  window.electronAPI = { nativePip: true }
  const open = jest.spyOn(window, 'open').mockReturnValue(target)
  const ref = createRef()
  render(<NativePipSurface ref={ref}><div className="mira-workspace">Captions</div></NativePipSurface>)
  const panel = screen.getByText('Captions')
  Object.defineProperties(panel, { offsetWidth: { value: 340 }, offsetHeight: { value: 240 } })
  panel.getBoundingClientRect = () => ({ width: 310, height: 200 })
  await act(async () => { await ref.current.open() })
  expect(open).toHaveBeenCalledWith('about:blank', 'talio-live-pip', 'width=400,height=240')
  expect(target.resizeTo).toHaveBeenCalledWith(400, 240)
  expect(target.document.head.textContent).toContain('aspect-ratio:auto!important;min-height:180px!important')
  expect(target.document.head.textContent).toContain('min-height:0!important;height:auto!important;overflow:hidden!important')
  act(() => target.close())
})
afterEach(() => { delete window.documentPictureInPicture; delete window.electronAPI; delete document.visibilityState; delete navigator.mediaSession; jest.restoreAllMocks(); jest.useRealTimers() })

test('face-only browser mode stays in-page without opening an opaque native window', async () => {
  const ref = createRef()
  window.documentPictureInPicture = { requestWindow: jest.fn() }
  render(<NativePipSurface ref={ref} faceOnly><div className="mira-workspace" data-mira-face-only="true">Face</div></NativePipSurface>)
  await act(async () => { await ref.current.open() })
  expect(window.documentPictureInPicture.requestWindow).not.toHaveBeenCalled()
  expect(screen.getByText('Face').ownerDocument).toBe(document)
})

test('desktop floating face opens a transparent 224px window with no card clipping', async () => {
  const target = fakeWindow(), ref = createRef()
  window.electronAPI = { nativePip: true }
  const open = jest.spyOn(window, 'open').mockReturnValue(target)
  render(<NativePipSurface ref={ref} faceOnly><div className="mira-workspace" data-mira-face-only="true">Face</div></NativePipSurface>)
  await act(async () => { await ref.current.open() })
  expect(open).toHaveBeenCalledWith('about:blank', 'talio-live-pip', 'width=224,height=224')
  expect(target.document.body.style.backgroundColor).toBe('transparent')
  expect(target.document.head.textContent).toContain('clip-path:none!important;overflow:visible!important;background:transparent!important')
  act(() => target.close())
})

test('native details grow upward and closing them restores face-only bounds atomically', async () => {
  const target = fakeWindow(), ref = createRef()
  Object.assign(target, { screenX: 500, screenY: 600, innerWidth: 224, innerHeight: 224 })
  const moveLivePip = jest.fn(async geometry => { Object.assign(target, { screenX: geometry.x, screenY: geometry.y, innerWidth: geometry.width, innerHeight: geometry.height }); return { success: true } })
  window.electronAPI = { nativePip: true, nativePipGeometry: true, moveLivePip }
  jest.spyOn(window, 'open').mockReturnValue(target)
  render(<NativePipSurface ref={ref} faceOnly><div className="mira-workspace" data-mira-face-only="true" data-mira-details="false">Face</div></NativePipSurface>)
  await act(async () => { await ref.current.open() })
  const panel = target.document.querySelector('.mira-workspace')
  await act(async () => { panel.dataset.miraDetails = 'true' })
  expect(moveLivePip).toHaveBeenLastCalledWith({ x: 432, y: 380, width: 360, height: 444, insets: { top: 0, left: 0, right: 0, bottom: 40 }, layoutOnly: true })
  await act(async () => { panel.dataset.miraDetails = 'false' })
  expect(moveLivePip).toHaveBeenLastCalledWith({ x: 500, y: 600, width: 224, height: 224, insets: { top: 40, left: 40, right: 40, bottom: 40 }, layoutOnly: true })
  act(() => target.close())
})

test('a background browser wake attempts PiP and explains blocked activation without losing the panel', async () => {
  jest.useFakeTimers()
  jest.spyOn(document, 'hasFocus').mockReturnValue(false)
  window.documentPictureInPicture = { requestWindow: jest.fn().mockRejectedValue(new DOMException('Requires activation', 'NotAllowedError')) }
  render(<NativePipSurface automatic>Listening after wake</NativePipSurface>)
  await act(async () => { jest.advanceTimersByTime(100) })
  expect(window.documentPictureInPicture.requestWindow).toHaveBeenCalledTimes(1)
  expect(screen.getByText('Listening after wake')).toBeInTheDocument()
  expect(screen.getByRole('alert')).toHaveTextContent('browser blocked the external window')
})

test('desktop blur opens a transparent external panel and focus restores the same live component', async () => {
  jest.useFakeTimers()
  window.electronAPI = { nativePip: true }
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
  const focus = jest.spyOn(document, 'hasFocus').mockReturnValue(true)
  const target = fakeWindow()
  jest.spyOn(window, 'open').mockReturnValue(target)
  const onBackgroundChange = jest.fn()
  render(<NativePipSurface automatic onBackgroundChange={onBackgroundChange}>Desktop MIRA</NativePipSurface>)
  const element = screen.getByText('Desktop MIRA')
  focus.mockReturnValue(false)
  await act(async () => { window.dispatchEvent(new Event('blur')); jest.advanceTimersByTime(100) })
  expect(onBackgroundChange).toHaveBeenLastCalledWith(true)
  expect(target.document.body.contains(element)).toBe(true)
  expect(target.document.head.textContent).toContain('background:transparent!important')
  expect(target.document.body.style.getPropertyValue('background')).toBe('transparent')
  expect(target.document.body.style.getPropertyPriority('background')).toBe('important')
  expect(target.document.documentElement.style.backgroundImage).toBe('none')
  expect(target.document.head.textContent).toContain('.mira-workspace[data-mira-face-only="true"]')
  expect(target.document.head.textContent).toContain('clip-path:inset(0 round var(--mira-window-radius,22px))')
  expect(target.document.documentElement.style.getPropertyValue('--mira-window-radius')).toBe('22px')
  expect(target.document.head.textContent).toContain('.mira-workspace::after{content:none!important;display:none!important}')
  expect(target.document.head.textContent).toContain('box-shadow:none!important;outline:none!important;backdrop-filter:none!important')
  focus.mockReturnValue(true)
  act(() => window.dispatchEvent(new Event('focus')))
  expect(document.body.contains(element)).toBe(true)
  expect(onBackgroundChange).toHaveBeenLastCalledWith(false)
  expect(target.close).toHaveBeenCalledTimes(1)
})

test('desktop already minimized opens on mount and a quick refocus cancels pending opening', async () => {
  jest.useFakeTimers()
  window.electronAPI = { nativePip: true }
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
  const focus = jest.spyOn(document, 'hasFocus').mockReturnValue(false)
  const target = fakeWindow()
  jest.spyOn(window, 'open').mockReturnValue(target)
  render(<NativePipSurface automatic>MIRA</NativePipSurface>)
  await act(async () => { jest.advanceTimersByTime(100) })
  expect(window.open).toHaveBeenCalledTimes(1)
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
  focus.mockReturnValue(true)
  act(() => window.dispatchEvent(new Event('focus')))
  focus.mockReturnValue(false)
  act(() => window.dispatchEvent(new Event('blur')))
  focus.mockReturnValue(true)
  act(() => window.dispatchEvent(new Event('focus')))
  await act(async () => { jest.advanceTimersByTime(100) })
  expect(window.open).toHaveBeenCalledTimes(1)
})

test('moves a stable portal without remounting and returns it on window close', async () => {
  const mounted = jest.fn()
  function Session() { useEffect(mounted, []); return <button>Live session</button> }
  const target = fakeWindow()
  window.documentPictureInPicture = { requestWindow: jest.fn().mockResolvedValue(target) }
  const ref = createRef()
  render(<NativePipSurface ref={ref}><Session /></NativePipSurface>)
  const button = screen.getByText('Live session')
  await act(async () => { await ref.current.open() })
  expect(target.document.body.contains(button)).toBe(true)
  expect(mounted).toHaveBeenCalledTimes(1)
  act(() => target.close())
  expect(document.body.contains(button)).toBe(true)
  expect(mounted).toHaveBeenCalledTimes(1)
})

test('shares one native window and restores each panel independently', async () => {
  const target = fakeWindow()
  const requestWindow = jest.fn().mockResolvedValue(target)
  window.documentPictureInPicture = { requestWindow }
  const meeting = createRef(), mira = createRef()
  render(<><NativePipSurface ref={meeting}>Meeting</NativePipSurface><NativePipSurface ref={mira}>MIRA</NativePipSurface></>)
  await act(async () => { await meeting.current.open(); await mira.current.open() })
  expect(requestWindow).toHaveBeenCalledTimes(1)
  expect(target.document.querySelectorAll('[data-native-pip-surface]')).toHaveLength(2)
  act(() => meeting.current.restore())
  expect(target.close).not.toHaveBeenCalled()
  expect(target.document.body.textContent).toContain('MIRA')
  act(() => mira.current.restore())
  expect(target.close).toHaveBeenCalledTimes(1)
})

test('overlapping inline sidebars show only one Mira and restore the previous owner on unmount', () => {
  const first = render(<NativePipSurface faceOnly><button>First Mira</button></NativePipSurface>)
  const second = render(<NativePipSurface faceOnly><button>Second Mira</button></NativePipSurface>)
  expect(screen.getByText('First Mira')).not.toBeVisible()
  expect(screen.getByText('Second Mira')).toBeVisible()
  second.unmount()
  expect(screen.getByText('First Mira')).toBeVisible()
  first.unmount()
})

test('a superseded open cannot close a window the next Mira is still claiming', async () => {
  const target = fakeWindow()
  window.electronAPI = { nativePip: true }
  jest.spyOn(window, 'open').mockReturnValue(target)
  const first = createRef(), second = createRef()
  render(<NativePipSurface ref={first} faceOnly>Previous</NativePipSurface>)
  const pending = first.current.open()
  render(<NativePipSurface ref={second} faceOnly>Current</NativePipSurface>)
  await act(async () => { await Promise.all([pending, second.current.open()]) })
  expect(target.close).not.toHaveBeenCalled()
  expect(target.document.body.textContent).toBe('Current')
})

test('a single floating face transfers between mounts without closing and reopening the window', async () => {
  const target = fakeWindow(), first = createRef()
  window.electronAPI = { nativePip: true }
  jest.spyOn(window, 'open').mockReturnValue(target)
  render(<NativePipSurface ref={first} faceOnly>Previous</NativePipSurface>)
  await act(async () => { await first.current.open() })
  render(<NativePipSurface faceOnly>Current</NativePipSurface>)
  await act(async () => {})
  expect(target.document.body.textContent).toBe('Current')
  expect(target.close).not.toHaveBeenCalled()
  expect(window.open).toHaveBeenCalledTimes(1)
})

test('a replacement Mira takes over the floating window without duplicating the face or removing a meeting', async () => {
  const target = fakeWindow()
  window.electronAPI = { nativePip: true }
  jest.spyOn(window, 'open').mockReturnValue(target)
  const meeting = createRef(), first = createRef(), second = createRef()
  const face = ref => <NativePipSurface ref={ref} faceOnly>
    <div className="mira-workspace" data-mira-face-only="true"><div data-mira-floating-face /></div>
  </NativePipSurface>
  render(<NativePipSurface ref={meeting}><section data-meeting-pip="compact">Call</section></NativePipSurface>)
  const old = render(face(first))
  await act(async () => { await meeting.current.open(); await first.current.open() })
  render(face(second))
  await act(async () => { await Promise.all([second.current.open(), second.current.open(), first.current.open()]) })
  expect(target.document.querySelectorAll('[data-mira-floating-face]')).toHaveLength(1)
  expect(document.querySelector('[data-mira-floating-face]')).not.toBeVisible()
  expect(target.document.querySelector('[data-meeting-pip]')).toBeTruthy()
  old.unmount()
  expect(target.document.querySelectorAll('[data-mira-floating-face]')).toHaveLength(1)
  expect(window.open).toHaveBeenCalledTimes(1)
  act(() => window.dispatchEvent(new Event('pagehide')))
  expect(target.close).toHaveBeenCalledTimes(1)
})

test('unsupported browsers retain the usable inline panel and explain fallback', async () => {
  const ref = createRef()
  render(<NativePipSurface ref={ref}>Live captions</NativePipSurface>)
  await act(async () => { await ref.current.open() })
  expect(screen.getByText('Live captions')).toBeTruthy()
  expect(screen.getByRole('alert').textContent).toContain('not supported')
})

test('disabling or unmounting returns/closes the native surface', async () => {
  const target = fakeWindow()
  window.documentPictureInPicture = { requestWindow: jest.fn().mockResolvedValue(target) }
  const ref = createRef()
  const view = render(<NativePipSurface ref={ref}>Session</NativePipSurface>)
  await act(async () => { await ref.current.open() })
  view.rerender(<NativePipSurface ref={ref} enabled={false}>Session</NativePipSurface>)
  expect(target.close).toHaveBeenCalledTimes(1)
  expect(screen.getByText('Session')).toBeTruthy()
  view.unmount()
})

test('closing an inline panel does not reinsert its DOM and cancel the exit transition', () => {
  const ref = createRef()
  const view = render(<NativePipSurface ref={ref}>Inline panel</NativePipSurface>)
  const host = document.querySelector('[data-native-pip-surface]')
  const parent = host.parentNode
  const append = jest.spyOn(parent, 'append')
  view.rerender(<NativePipSurface ref={ref} enabled={false}>Inline panel</NativePipSurface>)
  act(() => ref.current.restore())
  expect(host.parentNode).toBe(parent)
  expect(append).not.toHaveBeenCalled()
  view.rerender(<NativePipSurface ref={ref} enabled>Inline panel</NativePipSurface>)
  act(() => ref.current.restore())
  expect(append).not.toHaveBeenCalled()
})

test('automatic PiP stays inline while visible, opens on browser activation, and returns on visibility', async () => {
  let handler
  Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: { setActionHandler: jest.fn((name, callback) => { handler = callback }) } })
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
  const target = fakeWindow()
  window.documentPictureInPicture = { requestWindow: jest.fn().mockResolvedValue(target) }
  const ref = createRef()
  render(<NativePipSurface ref={ref} automatic>Captions</NativePipSurface>)
  await act(async () => { await ref.current.open(); handler() })
  expect(window.documentPictureInPicture.requestWindow).not.toHaveBeenCalled()
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
  // Visibility alone never bypasses the browser's activation requirement.
  expect(window.documentPictureInPicture.requestWindow).not.toHaveBeenCalled()
  await act(async () => { handler(); await Promise.resolve() })
  expect(target.document.body.textContent).toContain('Captions')
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
  act(() => document.dispatchEvent(new Event('visibilitychange')))
  expect(screen.getByText('Captions')).toBeTruthy()
  expect(target.close).toHaveBeenCalledTimes(1)
})

test('initial native dimensions match the element rather than a fixed 480x640 window', async () => {
  const target = fakeWindow()
  window.documentPictureInPicture = { requestWindow: jest.fn().mockResolvedValue(target) }
  const ref = createRef()
  render(<NativePipSurface ref={ref}><div className="mira-workspace">Sized panel</div></NativePipSurface>)
  screen.getByText('Sized panel').getBoundingClientRect = () => ({ width: 340, height: 164 })
  await act(async () => { await ref.current.open() })
  expect(window.documentPictureInPicture.requestWindow).toHaveBeenCalledWith({ width: 400, height: 180 })
  expect(target.document.head.textContent).toContain('aspect-ratio:auto!important;min-height:180px!important')
  expect(target.document.head.textContent).toContain('margin:0;padding:0')
  expect(target.document.head.textContent).toContain('border-radius:0!important')
  expect(target.document.head.textContent).not.toContain('.mira-workspace [data-ai-activity-beam] *{border-radius:0')
  expect(target.document.head.textContent).toContain('border-radius:var(--mira-window-radius,22px)!important')
  act(() => target.close())
})
