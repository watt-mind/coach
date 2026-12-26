<template>
  <div class="bg-default rounded-xl p-4 sm:p-5 border border-default">
    <div
      v-if="!hideTitle || hasNotes || isEditing"
      class="flex items-center justify-between gap-3 mb-4"
      :class="hideTitle && 'justify-end'"
    >
      <h2
        v-if="!hideTitle"
        class="text-base font-semibold text-highlighted flex items-center gap-2"
      >
        <UIcon name="i-ph-file-text-bold" class="w-5 h-5 text-primary" />
        {{ title || t('notes_title') }}
      </h2>
      <UButton
        v-if="!isEditing && hasNotes"
        icon="i-ph-pencil-simple-bold"
        color="neutral"
        variant="ghost"
        size="sm"
        @click="
          () => {
            void startEditing()
          }
        "
      >
        {{ t('notes_edit') }}
      </UButton>
      <div v-else-if="isEditing" class="flex gap-2">
        <UButton
          icon="i-ph-check-bold"
          color="primary"
          size="sm"
          :loading="saving"
          :disabled="saving"
          @click="
            () => {
              void saveNotes()
            }
          "
        >
          {{ t('notes_save') }}
        </UButton>
        <UButton
          icon="i-ph-x-bold"
          color="neutral"
          variant="ghost"
          size="sm"
          :disabled="saving"
          @click="
            () => {
              void cancelEditing()
            }
          "
        >
          {{ t('notes_cancel') }}
        </UButton>
      </div>
    </div>

    <!-- Empty State (not editing, no notes) -->
    <div v-if="!isEditing && !hasNotes" :class="hideTitle ? '' : 'text-center py-4'">
      <p class="text-sm font-semibold text-highlighted">
        {{ t('notes_empty_title') }}
      </p>
      <p class="mt-1 max-w-prose text-sm text-muted">
        {{ t('notes_empty_hint') }}
      </p>
      <UButton
        size="xs"
        color="neutral"
        variant="outline"
        class="mt-3"
        @click="
          () => {
            void startEditing()
          }
        "
      >
        {{ t('notes_initialize') }}
      </UButton>
    </div>

    <!-- Display Notes (not editing, has notes) - Rendered HTML -->
    <div v-if="!isEditing && hasNotes" class="space-y-4">
      <div>
        <!-- eslint-disable vue/no-v-html -- markdown-rendered notes -->
        <div
          class="prose prose-sm dark:prose-invert max-w-none font-medium leading-relaxed text-default"
          v-html="renderedNotes"
        />
        <!-- eslint-enable vue/no-v-html -->
      </div>
      <div
        v-if="notesUpdatedAt"
        class="flex items-center justify-center gap-2 text-xs font-medium text-muted pt-2"
      >
        <UIcon name="i-ph-clock-bold" class="w-3 h-3" />
        <span>{{ t('notes_synchronized', { date: formatDate(notesUpdatedAt) }) }}</span>
      </div>
    </div>

    <!-- Editor (is editing) -->
    <div v-if="isEditing" class="space-y-4">
      <div class="overflow-hidden">
        <!-- Custom Toolbar -->
        <div
          v-if="editor"
          class="bg-muted border-b border-default px-3 py-2.5 flex flex-wrap gap-1.5"
        >
          <!-- Bold -->
          <UButton
            :aria-pressed="editor?.isActive('bold')"
            :aria-label="$t({ key: 'a11y_bold', ns: 'common' })"
            icon="i-ph-text-b-bold"
            size="xs"
            color="neutral"
            variant="ghost"
            class="hover:bg-primary/10"
            :class="{
              'bg-primary/10 text-primary': editor?.isActive('bold')
            }"
            @click="
              () => {
                editor?.chain().focus().toggleBold().run()
              }
            "
          />
          <!-- Italic -->
          <UButton
            :aria-pressed="editor?.isActive('italic')"
            :aria-label="$t({ key: 'a11y_italic', ns: 'common' })"
            icon="i-ph-text-italic-bold"
            size="xs"
            color="neutral"
            variant="ghost"
            class="hover:bg-primary/10"
            :class="{
              'bg-primary/10 text-primary': editor?.isActive('italic')
            }"
            @click="
              () => {
                editor?.chain().focus().toggleItalic().run()
              }
            "
          />

          <div class="w-px h-5 bg-accented mx-1 align-middle" />

          <!-- Heading -->
          <UButton
            :aria-pressed="editor?.isActive('heading', { level: 2 })"
            :aria-label="$t({ key: 'a11y_heading', ns: 'common' })"
            icon="i-ph-text-h-two-bold"
            size="xs"
            color="neutral"
            variant="ghost"
            class="hover:bg-primary/10"
            :class="{
              'bg-primary/10 text-primary': editor?.isActive('heading', { level: 2 })
            }"
            @click="
              () => {
                editor?.chain().focus().toggleHeading({ level: 2 }).run()
              }
            "
          />

          <div class="w-px h-5 bg-accented mx-1" />

          <!-- Bullet List -->
          <UButton
            :aria-pressed="editor?.isActive('bulletList')"
            :aria-label="$t({ key: 'a11y_bullet_list', ns: 'common' })"
            icon="i-ph-list-bullets-bold"
            size="xs"
            color="neutral"
            variant="ghost"
            class="hover:bg-primary/10"
            :class="{
              'bg-primary/10 text-primary': editor?.isActive('bulletList')
            }"
            @click="
              () => {
                editor?.chain().focus().toggleBulletList().run()
              }
            "
          />
          <!-- Ordered List -->
          <UButton
            :aria-pressed="editor?.isActive('orderedList')"
            :aria-label="$t({ key: 'a11y_numbered_list', ns: 'common' })"
            icon="i-ph-list-numbers-bold"
            size="xs"
            color="neutral"
            variant="ghost"
            class="hover:bg-primary/10"
            :class="{
              'bg-primary/10 text-primary': editor?.isActive('orderedList')
            }"
            @click="
              () => {
                editor?.chain().focus().toggleOrderedList().run()
              }
            "
          />

          <div class="w-px h-5 bg-accented mx-1" />

          <!-- Undo -->
          <UButton
            :aria-label="$t({ key: 'a11y_undo', ns: 'common' })"
            icon="i-ph-arrow-counter-clockwise-bold"
            size="xs"
            color="neutral"
            variant="ghost"
            class="hover:bg-primary/10"
            :disabled="!editor?.can().undo()"
            @click="
              () => {
                editor?.chain().focus().undo().run()
              }
            "
          />
        </div>

        <!-- Editor Content -->
        <EditorContent :editor="editor" class="px-6 py-4 min-h-[250px]" />
      </div>
      <div class="flex items-start gap-3">
        <UIcon name="i-ph-info-bold" class="w-4 h-4 mt-0.5 text-muted flex-shrink-0" />
        <div class="space-y-1">
          <p class="text-xs font-semibold text-default">
            {{ t('notes_format_title') }}
          </p>
          <p class="text-2xs font-medium text-default leading-relaxed">
            {{ t('notes_format_intro') }}
            <span class="font-semibold">CMD+B</span> {{ t('notes_shortcut_bold') }},
            <span class="font-semibold">CMD+I</span> {{ t('notes_shortcut_italic') }},
            <span class="font-semibold">CMD/CTRL+ENTER</span> {{ t('notes_shortcut_save') }}.
          </p>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { useEditor, EditorContent } from '@tiptap/vue-3'
  import StarterKit from '@tiptap/starter-kit'
  import Placeholder from '@tiptap/extension-placeholder'
  import TurndownService from 'turndown'
  import { renderSafeNotes } from '~/utils/publicRichText'
  import { unsavedNotes, unsavedNotesKey, type SavedNotes } from '~/utils/unsaved-notes'

  const { errorText } = useServerMessage()

  const { t } = useTranslate('workout')

  const { formatDateTime, timezone } = useFormat()
  const { formatLocalizedDate } = useLocalizedDate()

  const props = defineProps<{
    /** The section around the editor already names it. */
    hideTitle?: boolean
    modelValue?: string | null
    notesUpdatedAt?: string | Date | null
    apiEndpoint: string
    title?: string
  }>()

  // Initialize Turndown for HTML to Markdown conversion
  const turndownService = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    // A plain line break, as it was typed, instead of one with two spaces before it
    br: ''
  })

  /** Two breaks in a row are a blank line, which Turndown would drop. */
  const toMarkdown = (html: string) =>
    turndownService.turndown(html.replace(/(?:<br\s*\/?>\s*){2,}/gi, '</p><p>'))

  const emit = defineEmits<{
    'update:modelValue': [value: string | null]
    'update:notesUpdatedAt': [value: Date | null]
  }>()

  const toast = useToast()

  const isEditing = ref(false)
  const saving = ref(false)

  const hasNotes = computed(() => {
    return props.modelValue && props.modelValue.trim().length > 0
  })

  // Convert markdown to HTML for display
  const renderedNotes = computed(() => {
    return renderSafeNotes(props.modelValue)
  })

  const userStore = useUserStore()
  const draftKey = () => unsavedNotesKey(userStore.user?.id, props.apiEndpoint)
  let openedHtml = ''
  let runningSave: Promise<SavedNotes | null> | undefined
  let isUnmounted = false

  // Registered before `useEditor`, which destroys the editor in the same hook
  onBeforeUnmount(() => {
    isUnmounted = true
    if (!isEditing.value || !editor.value) return
    const html = editor.value.getHTML()
    if (html !== openedHtml) {
      unsavedNotes.set(draftKey(), { html, openedHtml, saving: runningSave })
    }
  })

  const editor = useEditor({
    extensions: [
      StarterKit,
      Placeholder.configure({
        placeholder: () => t.value('notes_placeholder')
      })
    ],
    content: '',
    editable: true,
    editorProps: {
      attributes: () => ({
        'aria-label': props.title || t.value('notes_title'),
        'aria-multiline': 'true',
        class: 'prose prose-sm dark:prose-invert max-w-none focus:outline-none min-h-[300px]'
      }),
      // Runs before TipTap's keymap, so Cmd/Ctrl+Enter adds no line break.
      handleKeyDown: (_view, event) => {
        if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return false
        if (!saving.value) void saveNotes()
        return true
      }
    }
  })

  onMounted(async () => {
    const draft = unsavedNotes.get(draftKey())
    if (!draft) return
    unsavedNotes.delete(draftKey())
    isEditing.value = true
    openedHtml = draft.openedHtml
    runningSave = draft.saving
    await nextTick()
    editor.value?.commands.setContent(draft.html)
    if (draft.saving) await finishSave(draft.saving)
  })

  function startEditing() {
    isEditing.value = true
    nextTick(() => {
      if (editor.value) {
        // Convert markdown to HTML for editing
        const htmlContent = props.modelValue ? renderSafeNotes(props.modelValue) : ''
        editor.value.commands.setContent(htmlContent)
        openedHtml = editor.value.getHTML()
        editor.value.commands.focus()
      }
    })
  }

  function cancelEditing() {
    isEditing.value = false
    if (editor.value) {
      editor.value.commands.setContent('')
    }
  }

  /** Waits for a save, also one that an earlier editor of these notes started. */
  async function finishSave(save: Promise<SavedNotes | null>) {
    const key = draftKey()
    runningSave = save
    saving.value = true
    const saved = await save
    runningSave = undefined
    saving.value = false
    if (!saved) return

    if (isUnmounted) {
      if (unsavedNotes.get(key)?.html === saved.html) unsavedNotes.delete(key)
      return
    }
    emit('update:modelValue', saved.content)
    if (saved.updatedAt) emit('update:notesUpdatedAt', saved.updatedAt)
    if (editor.value?.getHTML() === saved.html) isEditing.value = false
    // Typed on while saving: the rest is still to be saved
    else openedHtml = saved.html
  }

  async function saveNotes() {
    if (!editor.value) return
    const html = editor.value.getHTML()
    // Convert HTML to Markdown before saving
    const content = editor.value.getText().trim() ? toMarkdown(html) : null
    await finishSave(sendNotes(html, content))
  }

  async function sendNotes(html: string, content: string | null): Promise<SavedNotes | null> {
    try {
      const response = await $fetch<any, string & {}>(props.apiEndpoint, {
        method: 'PATCH',
        body: {
          notes: content
        }
      })
      if (!response?.success) return null

      toast.add({
        title: t.value('notes_saved_title'),
        description: t.value('notes_saved_description'),
        color: 'success',
        icon: 'i-ph-check-circle-bold'
      })
      const { notesUpdatedAt } = response.workout ?? response.nutrition ?? {}
      return { html, content, updatedAt: notesUpdatedAt }
    } catch (e: any) {
      console.error('Error saving notes:', e)
      toast.add({
        title: t.value('notes_save_failed_title'),
        description: errorText(e) || t.value('notes_save_failed'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
      return null
    }
  }

  function formatDate(date: string | Date) {
    const day = formatLocalizedDate(date, {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      timeZone: timezone.value
    })
    return `${day} ${formatDateTime(date, 'h:mm a')}`
  }
</script>

<style scoped>
  :deep(.ProseMirror) {
    outline: none;
  }

  :deep(.ProseMirror p.is-editor-empty:first-child::before) {
    content: attr(data-placeholder);
    float: left;
    color: var(--ui-text-dimmed);
    pointer-events: none;
    height: 0;
  }
</style>
