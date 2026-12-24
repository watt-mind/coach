/**
 * Downloads a file from an API route without leaving the page, so a refusal can be
 * shown as a message instead of opening an error page.
 */
export async function downloadFile(url: string) {
  const response = await fetch(url)
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(body?.message || 'Could not download the file')
  }

  const disposition = response.headers.get('content-disposition') || ''
  const objectUrl = URL.createObjectURL(await response.blob())
  const link = document.createElement('a')
  link.href = objectUrl
  link.download = disposition.match(/filename="([^"]+)"/)?.[1] || ''
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(objectUrl)
}
