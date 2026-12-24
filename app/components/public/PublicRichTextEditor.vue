<template>
  <div class="overflow-hidden rounded-lg border border-default bg-default">
    <div v-if="editor" class="flex flex-wrap gap-1 border-b border-default bg-muted px-2 py-2">
      <UButton
        :aria-label="$t({ key: 'a11y_paragraph', ns: 'common' })"
        icon="i-ph-text-t-bold"
        size="xs"
        color="neutral"
        variant="ghost"
        :aria-pressed="!!editor?.isActive('paragraph')"
        :active="editor?.isActive('paragraph')"
        active-color="primary"
        active-variant="soft"
        @click="
          () => {
            editor?.chain().focus().setParagraph().run()
          }
        "
      />
      <UButton
        :aria-label="$t({ key: 'a11y_heading', ns: 'common' })"
        icon="i-ph-text-h-two-bold"
        size="xs"
        color="neutral"
        variant="ghost"
        :aria-pressed="!!editor?.isActive('heading', { level: 2 })"
        :active="editor?.isActive('heading', { level: 2 })"
        active-color="primary"
        active-variant="soft"
        @click="
          () => {
            editor?.chain().focus().toggleHeading({ level: 2 }).run()
          }
        "
      />
      <div class="mx-1 h-5 w-px bg-accented" />
      <UButton
        :aria-label="$t({ key: 'a11y_bold', ns: 'common' })"
        icon="i-ph-text-b-bold"
        size="xs"
        color="neutral"
        variant="ghost"
        :aria-pressed="!!editor?.isActive('bold')"
        :active="editor?.isActive('bold')"
        active-color="primary"
        active-variant="soft"
        @click="
          () => {
            editor?.chain().focus().toggleBold().run()
          }
        "
      />
      <UButton
        :aria-label="$t({ key: 'a11y_italic', ns: 'common' })"
        icon="i-ph-text-italic-bold"
        size="xs"
        color="neutral"
        variant="ghost"
        :aria-pressed="!!editor?.isActive('italic')"
        :active="editor?.isActive('italic')"
        active-color="primary"
        active-variant="soft"
        @click="
          () => {
            editor?.chain().focus().toggleItalic().run()
          }
        "
      />
      <div class="mx-1 h-5 w-px bg-accented" />
      <UButton
        :aria-label="$t({ key: 'a11y_bullet_list', ns: 'common' })"
        icon="i-ph-list-bullets-bold"
        size="xs"
        color="neutral"
        variant="ghost"
        :aria-pressed="!!editor?.isActive('bulletList')"
        :active="editor?.isActive('bulletList')"
        active-color="primary"
        active-variant="soft"
        @click="
          () => {
            editor?.chain().focus().toggleBulletList().run()
          }
        "
      />
      <UButton
        :aria-label="$t({ key: 'a11y_numbered_list', ns: 'common' })"
        icon="i-ph-list-numbers-bold"
        size="xs"
        color="neutral"
        variant="ghost"
        :aria-pressed="!!editor?.isActive('orderedList')"
        :active="editor?.isActive('orderedList')"
        active-color="primary"
        active-variant="soft"
        @click="
          () => {
            editor?.chain().focus().toggleOrderedList().run()
          }
        "
      />
      <div class="mx-1 h-5 w-px bg-accented" />
      <UButton
        :aria-label="$t({ key: 'a11y_undo', ns: 'common' })"
        icon="i-ph-arrow-counter-clockwise-bold"
        size="xs"
        color="neutral"
        variant="ghost"
        :disabled="!editor?.can().undo()"
        @click="
          () => {
            editor?.chain().focus().undo().run()
          }
        "
      />
      <div class="mx-1 h-5 w-px bg-accented" />
      <label class="inline-flex">
        <input
          ref="imageInputRef"
          class="hidden"
          type="file"
          accept="image/*"
          @change="onImageUpload"
        />
        <span class="inline-flex">
          <UButton
            :aria-label="$t({ key: 'a11y_insert_image', ns: 'common' })"
            icon="i-ph-image-bold"
            size="xs"
            color="neutral"
            variant="ghost"
            :loading="uploadingImage"
            @click="
              () => {
                void triggerImageUpload()
              }
            "
          />
        </span>
      </label>
    </div>

    <EditorContent :editor="editor" class="min-h-40 px-4 py-4" />
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import Image from '@tiptap/extension-image'
  import { EditorContent, useEditor } from '@tiptap/vue-3'
  import Placeholder from '@tiptap/extension-placeholder'
  import StarterKit from '@tiptap/starter-kit'
  import { marked } from 'marked'
  import TurndownService from 'turndown'

  const { errorText } = useServerMessage()

  const { t } = useTranslate('public-coach')

  const props = withDefaults(
    defineProps<{
      modelValue?: string | null
      placeholder?: string
      /** What the text is for, read by screen readers. */
      label?: string
    }>(),
    {
      modelValue: null,
      placeholder: undefined,
      label: undefined
    }
  )

  const emit = defineEmits<{
    'update:modelValue': [value: string | null]
  }>()

  const toast = useToast()
  const turndownService = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced'
  })
  const imageInputRef = ref<HTMLInputElement | null>(null)
  const lastSyncedValue = ref<string | null>(null)
  const uploadingImage = ref(false)

  const editor = useEditor({
    extensions: [
      StarterKit,
      Image.configure({
        inline: false,
        allowBase64: false
      }),
      Placeholder.configure({
        placeholder: () => props.placeholder || t.value('pp_editor_placeholder')
      })
    ],
    content: '',
    editable: true,
    editorProps: {
      attributes: () => ({
        'aria-label': props.label || props.placeholder || t.value('pp_editor_placeholder'),
        'aria-multiline': 'true',
        class:
          'prose prose-sm max-w-none focus:outline-none min-h-40 text-highlighted dark:prose-invert prose-img:rounded-lg'
      })
    },
    onUpdate: ({ editor }) => {
      let content: string | null = null
      if (editor.getText().trim()) {
        content = turndownService.turndown(editor.getHTML())
      }
      lastSyncedValue.value = content
      emit('update:modelValue', content)
    }
  })

  // The editor exists only once mounted, so saved text has to wait for it too.
  watch(
    [() => props.modelValue, editor] as const,
    ([value]) => {
      if (!editor.value) return
      if ((value || null) === lastSyncedValue.value) return
      const htmlContent = value ? (marked.parse(value) as string) : ''
      editor.value.commands.setContent(htmlContent, { emitUpdate: false })
      lastSyncedValue.value = value || null
    },
    { immediate: true }
  )

  function triggerImageUpload() {
    imageInputRef.value?.click()
  }

  async function onImageUpload(event: Event) {
    const input = event.target as HTMLInputElement | null
    const file = input?.files?.[0]
    if (!file || !editor.value) return

    uploadingImage.value = true
    try {
      const formData = new FormData()
      formData.append('file', file)
      const result = await $fetch<any, string & {}>('/api/storage/upload', {
        method: 'POST',
        body: formData
      })
      const url = (result as any)?.url
      if (!url) {
        throw new Error(t.value('pp_no_image_url'))
      }
      const alt = file.name.replace(/\.[^.]+$/, '')
      editor.value.chain().focus().setImage({ src: url, alt }).run()
    } catch (error: any) {
      toast.add({
        title: t.value('pp_image_upload_failed'),
        description: errorText(error) || t.value('toast_upload_failed_desc'),
        color: 'error'
      })
    } finally {
      uploadingImage.value = false
      if (input) input.value = ''
    }
  }

  onBeforeUnmount(() => {
    editor.value?.destroy()
  })
</script>

<style scoped>
  :deep(.ProseMirror) {
    outline: none;
  }

  :deep(.ProseMirror p.is-editor-empty:first-child::before) {
    content: attr(data-placeholder);
    float: left;
    color: var(--ui-text-muted);
    pointer-events: none;
    height: 0;
  }
</style>
