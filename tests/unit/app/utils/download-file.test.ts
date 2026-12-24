import { afterEach, describe, expect, it, vi } from 'vitest'
import { downloadFile } from '../../../../app/utils/download-file'

describe('downloadFile', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('saves the file under the name the server gives', async () => {
    const link = { href: '', download: '', click: vi.fn(), remove: vi.fn() }
    vi.stubGlobal('document', { createElement: () => link, body: { appendChild: vi.fn() } })
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response('data', {
          headers: { 'content-disposition': 'attachment; filename="Ride.zwo"' }
        })
    )

    await downloadFile('/download/zwo')

    expect(link.download).toBe('Ride.zwo')
    expect(link.click).toHaveBeenCalledOnce()
  })

  it('throws the message of a refused download', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json({ message: 'Set your FTP to export.' }, { status: 422 })
    )

    await expect(downloadFile('/download/erg')).rejects.toThrow('Set your FTP to export.')
  })
})
