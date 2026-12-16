import { createRef, useState } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MiraTextarea, MiraWritingScope, withMiraWriting } from '@/components/ui/MiraWriting'
import { NativeTextarea } from '@/components/ui/fernly/native'

const oldFetch = global.fetch
const result = text => ({ ok: true, json: async () => ({ success: true, text }) })
const scope = children => <MiraWritingScope.Provider value="talio">{children}</MiraWritingScope.Provider>
const click = name => fireEvent.click(screen.getByRole('button', { name }))
const open = async () => {
  click(/Write with Mira/)
  return screen.findByRole('dialog', { name: 'Write with Mira' })
}
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})
beforeEach(() => {
  global.fetch = jest.fn().mockResolvedValue(result('Revised text'))
  localStorage.setItem('token', 'tenant-session')
  localStorage.setItem('superadmin_token', 'admin-session')
})
afterEach(() => { localStorage.clear(); global.fetch = oldFetch })

test('a named native field preserves the original until explicit acceptance and never submits the form', async () => {
  const submit = jest.fn(event => event.preventDefault())
  const ref = createRef()
  function Form() {
    const [text, setText] = useState('My notes')
    return <form onSubmit={submit}>
      <NativeTextarea name="description" aria-label="Description" ref={ref} value={text}
        onChange={({ target }) => { expect(target.name).toBe('description'); setText(target.value) }} />
      <input defaultValue="Not part of this request" />
    </form>
  }
  render(scope(<Form />))
  expect(ref.current).toBe(screen.getByLabelText('Description'))
  await open()
  expect(fetch).not.toHaveBeenCalled()
  click('Rewrite')
  expect(await screen.findByDisplayValue('Revised text')).toHaveFocus()
  expect(ref.current).toHaveValue('My notes')
  const [url, options] = fetch.mock.calls[0]
  expect(url).toBe('/api/ai/generate-text')
  expect(options.headers.Authorization).toBe('Bearer tenant-session')
  expect(options.body).not.toContain('Not part of this request')
  click('Use draft')
  expect(ref.current).toHaveValue('Revised text')
  expect(submit).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('empty fields require guidance; retry and editing respect the original length limit', async () => {
  const apply = jest.fn()
  fetch.mockResolvedValueOnce({ ok: false, json: async () => ({ message: 'Try later' }) })
  const Field = withMiraWriting(({ label, value }) => <textarea aria-label={label} readOnly value={value} />)
  render(scope(<Field value="" label="Notes" maxLength={6} onValueChange={apply} />))
  await open()
  expect(screen.getByRole('button', { name: 'Create draft' })).toBeDisabled()
  fireEvent.change(screen.getByLabelText(/What should/), { target: { value: 'Call back Friday' } })
  click('Create draft')
  expect(await screen.findByRole('alert')).toHaveTextContent('Try later')
  click('Try again')
  const draft = await screen.findByDisplayValue('Revised text')
  expect(screen.getByRole('button', { name: 'Use draft' })).toBeDisabled()
  fireEvent.change(draft, { target: { value: 'Friday' } })
  click('Use draft')
  expect(apply).toHaveBeenCalledWith('Friday')
})

test('keeps the existing title-based writer and blocks stale overwrites', async () => {
  const apply = jest.fn()
  const config = { label: 'Task description', topic: 'Task A', type: 'task_description', context: { taskName: 'Task A' } }
  const field = value => scope(<MiraTextarea value={value} onChange={apply} mira={config} />)
  const view = render(field(''))
  await open()
  click('Create draft')
  await screen.findByDisplayValue('Revised text')
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ type: config.type, context: config.context })
  view.rerender(field('Changed externally'))
  expect(screen.getByRole('button', { name: 'Use draft' })).toBeDisabled()
  click('Cancel')
  expect(apply).not.toHaveBeenCalled()
})

test('expands a sandbox idea with the specialist writer but lets the author discard the result', async () => {
  const apply = jest.fn()
  fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ success: true, data: { expandedDescription: 'Expanded notes' } }) })
  const config = { type: 'idea', label: 'Idea description', topic: 'Better onboarding', context: { category: 'process' } }
  render(scope(<NativeTextarea value="Start with a checklist" onChange={apply} mira={config} />))
  await open()
  click('Expand idea')
  expect(await screen.findByDisplayValue('Expanded notes')).toHaveFocus()
  const [url, options] = fetch.mock.calls[0]
  expect(url).toBe('/api/ideas/expand')
  expect(JSON.parse(options.body)).toEqual({ title: config.topic, description: 'Start with a checklist', category: 'process' })
  click('Cancel')
  expect(apply).not.toHaveBeenCalled()
})

test('disabled, read-only, opted-out, and unauthorized controls do not offer writing', () => {
  render(<><NativeTextarea onChange={jest.fn()} />{scope(<>
    <NativeTextarea readOnly onChange={jest.fn()} />
    <MiraTextarea disabled onChange={jest.fn()} />
    <NativeTextarea mira={false} onChange={jest.fn()} />
  </>)}</>)
  expect(screen.queryByRole('button')).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
})

test('separate admin credentials and cancellation of a pending generation', async () => {
  fetch.mockReturnValue(new Promise(() => {}))
  render(<MiraWritingScope.Provider value="superadmin"><MiraTextarea value="Notes" onChange={jest.fn()} /></MiraWritingScope.Provider>)
  await open()
  click('Rewrite')
  const [url, options] = fetch.mock.calls[0]
  expect(url).toBe('/api/superadmin/generate-text')
  expect(options.headers.Authorization).toBe('Bearer admin-session')
  expect(screen.getByRole('button', { name: 'Writing…' })).toBeDisabled()
  click('Cancel')
  await waitFor(() => expect(options.signal.aborted).toBe(true))
})
