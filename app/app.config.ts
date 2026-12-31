// The outline of a field is what shows where to type or choose, so it is stronger than a card's edge.
const field = {
  variants: {
    variant: { outline: 'ring-(--ui-border-control)', subtle: 'ring-(--ui-border-control)' }
  }
}

export default defineAppConfig({
  ui: {
    colors: {
      primary: 'green',
      gray: 'neutral',
      neutral: 'zinc',
      success: 'green',
      warning: 'amber',
      error: 'red',
      info: 'blue'
    },
    // The icons the components of Nuxt UI draw themselves.
    icons: {
      arrowDown: 'i-ph-arrow-down-bold',
      arrowLeft: 'i-ph-arrow-left-bold',
      arrowRight: 'i-ph-arrow-right-bold',
      arrowUp: 'i-ph-arrow-up-bold',
      caution: 'i-ph-warning-circle-bold',
      check: 'i-ph-check-bold',
      chevronDoubleLeft: 'i-ph-caret-double-left-bold',
      chevronDoubleRight: 'i-ph-caret-double-right-bold',
      chevronDown: 'i-ph-caret-down-bold',
      chevronLeft: 'i-ph-caret-left-bold',
      chevronRight: 'i-ph-caret-right-bold',
      chevronUp: 'i-ph-caret-up-bold',
      close: 'i-ph-x-bold',
      copy: 'i-ph-copy-bold',
      copyCheck: 'i-ph-checks-bold',
      dark: 'i-ph-moon-bold',
      drag: 'i-ph-dots-six-vertical-bold',
      edit: 'i-ph-pencil-simple-bold',
      ellipsis: 'i-ph-dots-three-bold',
      error: 'i-ph-x-circle-bold',
      external: 'i-ph-arrow-up-right-bold',
      eye: 'i-ph-eye-bold',
      eyeOff: 'i-ph-eye-slash-bold',
      file: 'i-ph-file-bold',
      folder: 'i-ph-folder-bold',
      folderOpen: 'i-ph-folder-open-bold',
      hash: 'i-ph-hash-bold',
      info: 'i-ph-info-bold',
      light: 'i-ph-sun-bold',
      loading: 'i-ph-circle-notch-bold',
      menu: 'i-ph-list-bold',
      minus: 'i-ph-minus-bold',
      panelClose: 'i-ph-sidebar-simple-bold',
      panelOpen: 'i-ph-sidebar-simple-bold',
      plus: 'i-ph-plus-bold',
      reload: 'i-ph-arrow-counter-clockwise-bold',
      search: 'i-ph-magnifying-glass-bold',
      star: 'i-ph-star-bold',
      stop: 'i-ph-square-bold',
      success: 'i-ph-check-circle-bold',
      system: 'i-ph-monitor-bold',
      tip: 'i-ph-lightbulb-bold',
      trash: 'i-ph-trash-bold',
      upload: 'i-ph-upload-simple-bold',
      warning: 'i-ph-warning-bold'
    },
    // Custom design tokens overrides
    // One card look: white on the tinted canvas, a hairline, no inner lines.
    card: {
      slots: {
        root: 'rounded-xl',
        header: 'p-4 pb-0 sm:p-5 sm:pb-0',
        body: 'p-4 sm:p-5',
        footer: 'p-4 pt-0 sm:p-5 sm:pt-0'
      },
      variants: {
        variant: {
          outline: { root: 'bg-default ring ring-default divide-y-0' },
          soft: { root: 'bg-elevated/50 divide-y-0' },
          subtle: { root: 'bg-elevated/50 ring ring-default divide-y-0' }
        }
      }
    },
    // Notices: ordinary text on a faint tint of the card colour (not see-through: the page is tinted), only the icon carries the color.
    alert: {
      slots: {
        root: 'rounded-xl',
        title: 'font-semibold text-highlighted',
        description: 'text-toned opacity-100'
      },
      // Nuxt UI's own default is `solid`, on which these text colors can't be read.
      defaultVariants: { variant: 'soft' },
      compoundVariants: [
        {
          color: 'primary',
          variant: 'soft',
          class: {
            root: 'bg-[color-mix(in_srgb,var(--ui-primary)_9%,var(--ui-bg))] text-default ring-0',
            icon: 'text-primary'
          }
        },
        {
          color: 'primary',
          variant: 'subtle',
          class: {
            root: 'bg-[color-mix(in_srgb,var(--ui-primary)_9%,var(--ui-bg))] text-default ring-0',
            icon: 'text-primary'
          }
        },
        {
          color: 'primary',
          variant: 'outline',
          class: {
            root: 'bg-[color-mix(in_srgb,var(--ui-primary)_9%,var(--ui-bg))] text-default ring-0',
            icon: 'text-primary'
          }
        },
        {
          color: 'success',
          variant: 'soft',
          class: {
            root: 'bg-[color-mix(in_srgb,var(--ui-success)_9%,var(--ui-bg))] text-default ring-0',
            icon: 'text-success'
          }
        },
        {
          color: 'success',
          variant: 'subtle',
          class: {
            root: 'bg-[color-mix(in_srgb,var(--ui-success)_9%,var(--ui-bg))] text-default ring-0',
            icon: 'text-success'
          }
        },
        {
          color: 'success',
          variant: 'outline',
          class: {
            root: 'bg-[color-mix(in_srgb,var(--ui-success)_9%,var(--ui-bg))] text-default ring-0',
            icon: 'text-success'
          }
        },
        {
          color: 'info',
          variant: 'soft',
          class: {
            root: 'bg-[color-mix(in_srgb,var(--ui-info)_9%,var(--ui-bg))] text-default ring-0',
            icon: 'text-info'
          }
        },
        {
          color: 'info',
          variant: 'subtle',
          class: {
            root: 'bg-[color-mix(in_srgb,var(--ui-info)_9%,var(--ui-bg))] text-default ring-0',
            icon: 'text-info'
          }
        },
        {
          color: 'info',
          variant: 'outline',
          class: {
            root: 'bg-[color-mix(in_srgb,var(--ui-info)_9%,var(--ui-bg))] text-default ring-0',
            icon: 'text-info'
          }
        },
        {
          color: 'warning',
          variant: 'soft',
          class: {
            root: 'bg-[color-mix(in_srgb,var(--ui-warning)_9%,var(--ui-bg))] text-default ring-0',
            icon: 'text-warning'
          }
        },
        {
          color: 'warning',
          variant: 'subtle',
          class: {
            root: 'bg-[color-mix(in_srgb,var(--ui-warning)_9%,var(--ui-bg))] text-default ring-0',
            icon: 'text-warning'
          }
        },
        {
          color: 'warning',
          variant: 'outline',
          class: {
            root: 'bg-[color-mix(in_srgb,var(--ui-warning)_9%,var(--ui-bg))] text-default ring-0',
            icon: 'text-warning'
          }
        },
        {
          color: 'error',
          variant: 'soft',
          class: {
            root: 'bg-[color-mix(in_srgb,var(--ui-error)_9%,var(--ui-bg))] text-default ring-0',
            icon: 'text-error'
          }
        },
        {
          color: 'error',
          variant: 'subtle',
          class: {
            root: 'bg-[color-mix(in_srgb,var(--ui-error)_9%,var(--ui-bg))] text-default ring-0',
            icon: 'text-error'
          }
        },
        {
          color: 'error',
          variant: 'outline',
          class: {
            root: 'bg-[color-mix(in_srgb,var(--ui-error)_9%,var(--ui-bg))] text-default ring-0',
            icon: 'text-error'
          }
        },
        {
          color: 'neutral',
          variant: 'soft',
          class: { root: 'bg-muted text-default ring-0' }
        },
        {
          color: 'neutral',
          variant: 'subtle',
          class: { root: 'bg-muted text-default ring-0' }
        },
        {
          color: 'neutral',
          variant: 'outline',
          class: { root: 'bg-muted text-default ring-0' }
        }
      ]
    },
    button: {
      slots: {
        base: 'font-medium'
      },
      defaultVariants: {
        size: 'md'
      },
      // On dark cards a filled button is the deep green with white text; mint is for links and data.
      compoundVariants: [
        {
          color: 'primary' as const,
          variant: 'solid' as const,
          class:
            'dark:bg-green-700 dark:text-white dark:hover:bg-green-800 dark:active:bg-green-800 dark:disabled:bg-green-700 dark:aria-disabled:bg-green-700'
        }
      ]
    },
    // Small badges use the same readable text size everywhere, and no outline on a tint.
    badge: {
      variants: {
        size: {
          xs: { base: 'rounded-md px-1.5 py-0.5 text-2xs' },
          sm: { base: 'rounded-md px-1.5 py-0.5 text-2xs' }
        },
        variant: { subtle: 'ring-0' }
      },
      compoundVariants: [{ variant: 'subtle', class: 'ring-0' }]
    },
    dashboardPanel: {
      slots: {
        root: 'bg-canvas lg:not-last:border-e-0 max-lg:min-h-0',
        // The page title follows the toolbar closely; pages add no padding of their own.
        body: 'p-4 pt-1 pb-8 sm:p-6 sm:pt-1 sm:pb-20 lg:px-10'
      }
    },
    dashboardSidebar: {
      slots: {
        root: 'app-sidebar bg-default dark:bg-canvas',
        content: 'app-sidebar bg-default dark:bg-canvas'
      }
    },
    // Fields fill their form field; main.css has the rule.
    input: field,
    textarea: field,
    select: field,
    selectMenu: field,
    inputMenu: field,
    inputNumber: field,
    inputTags: field,
    inputDate: field,
    inputTime: field,
    pinInput: field,
    checkbox: { slots: { base: 'ring-(--ui-border-control)' } },
    radioGroup: { slots: { base: 'ring-(--ui-border-control)' } },
    formField: { slots: { container: 'field-control' } },
    modal: {
      slots: {
        overlay: 'backdrop-blur-sm',
        content: 'rounded-xl shadow-xl ring-1 ring-default',
        // Leaves room for the close button; never squeezed by a long body.
        header: 'shrink-0 pe-14 sm:pe-14',
        footer: 'justify-end gap-2'
      }
    },
    slideover: {
      slots: { header: 'shrink-0 pe-14 sm:pe-14', footer: 'justify-end gap-2' }
    },
    dashboardNavbar: {
      slots: {
        root: 'border-transparent',
        // On phones and tablets every action is large enough for a finger.
        right:
          'max-lg:[&_a]:min-h-11 max-lg:[&_a]:min-w-11 max-lg:[&_a]:justify-center max-lg:[&_button]:min-h-11 max-lg:[&_button]:min-w-11 max-lg:[&_button]:justify-center',
        // A plain-text title has to be a block: `truncate` draws no ellipsis on the
        // text of a flex container. Titles built from elements keep the flex row.
        title:
          'flex min-w-0 items-center gap-1.5 truncate text-sm font-semibold text-highlighted sm:text-base [&:not(:has(*))]:block [&>span]:truncate',
        icon: 'hidden sm:block shrink-0 size-5 self-center me-1.5'
      }
    },
    tabs: {
      slots: {
        // On phones, let long tab rows scroll instead of cutting every label to two letters.
        list: 'max-sm:overflow-x-auto no-scrollbar',
        trigger: 'max-sm:shrink-0'
      },
      // Green is for actions. The chosen segment is a raised white chip instead.
      compoundVariants: [
        {
          color: 'primary',
          variant: 'pill',
          class: {
            indicator: 'bg-default ring ring-default dark:bg-accented',
            // The second part: the same chip until the browser has measured where it goes
            trigger: [
              'data-[state=active]:text-highlighted',
              'in-[[data-slot=list]:not(:has([data-slot=indicator]))]:data-[state=active]:before:bg-default in-[[data-slot=list]:not(:has([data-slot=indicator]))]:data-[state=active]:before:ring in-[[data-slot=list]:not(:has([data-slot=indicator]))]:data-[state=active]:before:ring-default dark:in-[[data-slot=list]:not(:has([data-slot=indicator]))]:data-[state=active]:before:bg-accented'
            ]
          }
        }
      ]
    },
    dashboardSidebarToggle: {
      base: 'size-11 min-h-11 min-w-11'
    }
  },
  // Custom design tokens for consistent usage
  theme: {
    colors: {
      success: 'green',
      warning: 'amber',
      error: 'red',
      info: 'blue'
    }
  }
})
