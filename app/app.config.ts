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
    button: {
      slots: {
        base: 'font-medium'
      },
      defaultVariants: {
        size: 'md'
      }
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
      slots: { root: 'bg-canvas lg:not-last:border-e-0' }
    },
    dashboardSidebar: {
      slots: { root: 'bg-canvas' }
    },
    modal: {
      slots: {
        overlay: 'backdrop-blur-sm',
        content: 'rounded-xl shadow-xl ring-1 ring-default'
      }
    },
    dashboardNavbar: {
      slots: {
        root: 'border-transparent',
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
            trigger: 'data-[state=active]:text-highlighted'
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
