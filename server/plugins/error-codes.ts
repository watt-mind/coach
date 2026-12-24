import { addErrorCode } from '../utils/error-codes'

// Nitro runs this hook before it writes the error response.
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('error', addErrorCode)
})
