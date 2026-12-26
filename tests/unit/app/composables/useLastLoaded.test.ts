import { describe, expect, it } from 'vitest'
import { nextTick, ref } from 'vue'
import { useLastLoaded } from '../../../../app/composables/useLastLoaded'

describe('useLastLoaded', () => {
  it('keeps the list of the same key when a request clears the data', async () => {
    const data = ref<string[] | undefined>(['a'])
    const key = ref('athlete')
    const shown = useLastLoaded(data, () => key.value)

    data.value = undefined
    await nextTick()
    expect(shown.value).toEqual(['a'])

    key.value = 'coach'
    expect(shown.value).toBeUndefined()
  })
})
