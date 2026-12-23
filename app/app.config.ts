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
    card: {
      slots: {
        // root: 'bg-white dark:bg-gray-900 rounded-xl shadow-sm ring-1 ring-gray-200 dark:ring-gray-800',
        body: 'p-4 sm:p-6',
        header: 'p-4 sm:p-6',
        footer: 'p-4 sm:p-6'
      }
    },
    button: {
      defaultVariants: {
        size: 'md'
      }
    },
    modal: {
      slots: {
        overlay: 'backdrop-blur-sm',
        content: 'rounded-xl shadow-xl ring-1 ring-gray-200 dark:ring-gray-800'
      }
    },
    dashboardNavbar: {
      slots: {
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
      }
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
