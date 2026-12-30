import { useTranslate } from '@tolgee/vue'
import { computed, ref, watch, type Ref } from 'vue'

export function useResourceShare(
  resourceType: string,
  resourceId: Ref<string | undefined> | Ref<string | null>
) {
  const shareLink = ref('')
  const pendingIds = ref(new Set<string>())
  const generatingShareLink = computed(() => pendingIds.value.has(resourceId.value || ''))
  const toast = useToast()
  const { t } = useTranslate('common')
  const { t: tShare } = useTranslate('share')
  const { serverError } = useServerMessage()

  watch(
    resourceId,
    () => {
      shareLink.value = ''
    },
    { flush: 'sync' }
  )

  const generateShareLink = async (options?: { expiresIn?: number | null; forceNew?: boolean }) => {
    const id = resourceId.value
    if (!id || pendingIds.value.has(id)) return

    pendingIds.value.add(id)
    try {
      // API expects uppercase enum values
      const normalizedType = resourceType.toUpperCase()

      const body: Record<string, any> = {
        resourceType: normalizedType,
        resourceId: id
      }

      if (options?.expiresIn !== undefined) {
        body.expiresIn = options.expiresIn
      }

      if (options?.forceNew) {
        body.forceNew = true
      }

      const response = await ($fetch as any)('/api/share/generate', {
        method: 'POST',
        body
      })

      if (resourceId.value !== id) return

      shareLink.value = response.url
      return response.url
    } catch (error: any) {
      console.error('Failed to generate share link:', error)
      if (resourceId.value !== id) return
      toast.add({
        title: t.value('quick_capture_error_title'),
        description: serverError(error) || t.value('share_link_failed'),
        color: 'error'
      })
      throw error
    } finally {
      pendingIds.value.delete(id)
    }
  }

  /** Whether the links have ended. */
  const stopSharing = async (): Promise<boolean> => {
    const id = resourceId.value
    if (!id || pendingIds.value.has(id)) return false

    pendingIds.value.add(id)
    try {
      await ($fetch as any)('/api/share/stop', {
        method: 'POST',
        body: { resourceType: resourceType.toUpperCase(), resourceId: id }
      })
      if (resourceId.value === id) shareLink.value = ''
      toast.add({
        title: tShare.value('stop_done_title'),
        description: tShare.value('stop_done_text'),
        color: 'success'
      })
      return true
    } catch (error: any) {
      toast.add({
        title: t.value('quick_capture_error_title'),
        description: serverError(error) || tShare.value('stop_failed'),
        color: 'error'
      })
      return false
    } finally {
      pendingIds.value.delete(id)
    }
  }

  return {
    shareLink,
    generatingShareLink,
    generateShareLink,
    stopSharing
  }
}
