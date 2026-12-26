/** The code in what somebody typed or pasted: a code with spaces around it, or a join link. */
export function extractInviteCode(raw: string) {
  const trimmed = (raw || '').trim()
  const joinMatch = trimmed.match(/\/join\/([A-Za-z0-9]+)(?:[/?#]|$)/i)
  const code = (joinMatch?.[1] || trimmed).toUpperCase().replace(/[^A-Z0-9]/g, '')
  return code.slice(0, 10)
}
