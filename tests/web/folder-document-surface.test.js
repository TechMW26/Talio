import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { HeroUIProvider } from '@heroui/react'
import FolderDocumentSurface from '@/components/employees/FolderDocumentSurface'
import { folderGenieFrames } from '@/lib/client/folderGenie'

jest.mock('@/components/employees/DocumentThumbnail', () => () => <span>Preview</span>)
const folder = { name: 'Asha', documents: [{ _id: 'one', fileName: 'Letter' }] }
const sourceElement = { getBoundingClientRect: () => ({ left: 100, top: 300, width: 240, height: 300 }) }

beforeEach(() => { global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } })
afterEach(() => { delete Element.prototype.animate })

test('original lightweight geometry unfurls from the source without clone layers', () => {
  const target = { left: 20, top: 80, width: 200, height: 300 }
  const frames = folderGenieFrames(sourceElement.getBoundingClientRect(), target)
  expect(frames).toHaveLength(4)
  expect(frames[0].transform).toBe('translate(100px, 190px) scale(0.65, .04)')
  expect(frames[3]).toMatchObject({ opacity: 1, transform: 'translate(0, 0) scale(1, 1)' })
})

test.each([-400, 700])('transforms stay finite with the folder at y=%i', top => {
  const frames = folderGenieFrames({ left: 800, top, width: 240, height: 300 }, { left: 30, top: 100, width: 220, height: 350 })
  frames.forEach(frame => expect(frame.transform).not.toMatch(/NaN|Infinity/))
})

test('document actions remain available and close does not wait for any animation', async () => {
  Element.prototype.animate = jest.fn(() => ({ cancel: jest.fn(), finished: new Promise(() => {}) }))
  const onClose = jest.fn()
  const onPreview = jest.fn()
  render(<HeroUIProvider disableAnimation><FolderDocumentSurface folder={folder} onClose={onClose} onPreview={onPreview} /></HeroUIProvider>)
  fireEvent.click(await screen.findByRole('button', { name: 'View' }))
  expect(screen.getByLabelText('Documents grid')).toHaveClass('lg:grid-cols-5')
  expect(screen.getByLabelText('Documents grid')).not.toHaveClass('lg:grid-cols-4')
  expect(onPreview).toHaveBeenCalledWith(folder.documents[0])
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(onClose).toHaveBeenCalledTimes(1)
})

test('empty folders show an accessible full-screen empty state', async () => {
  const onClose = jest.fn()
  render(<HeroUIProvider disableAnimation><FolderDocumentSurface folder={{ name: 'Empty', documents: [] }} onClose={onClose} /></HeroUIProvider>)
  expect(await screen.findByRole('dialog')).toHaveClass('!bg-transparent')
  expect(screen.getByText('No documents in this folder yet.')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(onClose).toHaveBeenCalled())
})

test('one shared panel pop replaces per-document measurement and backdrop animation', async () => {
  Element.prototype.animate = jest.fn()
  const many = { ...folder, documents: Array.from({ length: 12 }, (_, index) => ({ _id: String(index), fileName: 'Letter ' + index })) }
  render(<HeroUIProvider><FolderDocumentSurface folder={many} onClose={jest.fn()} /></HeroUIProvider>)
  const dialog = await screen.findByRole('dialog')
  expect(dialog).toHaveClass('talio-popup-panel')
  expect(dialog.querySelectorAll('article')).toHaveLength(12)
  expect(dialog.querySelectorAll('.talio-popup-panel')).toHaveLength(0)
  expect(Element.prototype.animate).not.toHaveBeenCalled()
})

test('reduced motion needs no scripted animations', async () => {
  const original = window.matchMedia
  window.matchMedia = query => ({ matches: query.includes('prefers-reduced-motion'), addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  Element.prototype.animate = jest.fn()
  const onClose = jest.fn()
  try {
    render(<HeroUIProvider disableAnimation><FolderDocumentSurface folder={folder} onClose={onClose} /></HeroUIProvider>)
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(Element.prototype.animate).not.toHaveBeenCalled()
  } finally { window.matchMedia = original }
})
