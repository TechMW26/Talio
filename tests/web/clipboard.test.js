import { copyTextToClipboard } from '@/utils/clipboard'

describe('copyTextToClipboard', () => {
  afterEach(() => {
    jest.restoreAllMocks()
    delete navigator.clipboard
  })

  test('uses the Clipboard API when available', async () => {
    const writeText = jest.fn().mockResolvedValue()
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    await copyTextToClipboard('https://talio.test/join/example')

    expect(writeText).toHaveBeenCalledWith('https://talio.test/join/example')
  })

  test('falls back when Clipboard API access is denied', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: jest.fn().mockRejectedValue(new Error('Denied')) },
    })
    document.execCommand = jest.fn().mockReturnValue(true)

    await copyTextToClipboard('https://talio.test/join/example')

    expect(document.execCommand).toHaveBeenCalledWith('copy')
    expect(document.querySelector('textarea')).toBeNull()
  })
})

describe('copyTextToClipboard inside a dialog', () => {
  afterEach(() => {
    jest.restoreAllMocks()
    delete navigator.clipboard
    document.body.innerHTML = ''
  })

  test('puts the fallback helper inside the open dialog and restores focus', async () => {
    document.body.innerHTML = '<div role="dialog"><button id="copy">Copy</button></div>'
    const button = document.getElementById('copy')
    button.focus()
    let host = null
    document.execCommand = jest.fn(() => {
      host = document.querySelector('textarea')?.parentElement
      return true
    })

    await copyTextToClipboard('https://talio.test/join/abc')

    expect(host?.getAttribute('role')).toBe('dialog')
    expect(document.querySelector('textarea')).toBeNull()
    expect(document.activeElement).toBe(button)
  })

  test('reports failure when the browser refuses to copy', async () => {
    document.execCommand = jest.fn().mockReturnValue(false)
    await expect(copyTextToClipboard('x')).rejects.toThrow('Clipboard access was denied')
  })
})
