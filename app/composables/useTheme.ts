export const useTheme = () => {
  const colorMode = useColorMode()

  const isDark = computed(() => colorMode.value === 'dark')

  // Helper to get hex color from Tailwind color name
  // This is a simplified mapping. For a full production system, you might want to use a library or a more complete map.
  // Using standard Tailwind 500/600 shades for light/dark modes
  const getHex = (colorName: string, shade: number = 500) => {
    // These are approximations for standard Tailwind colors to be used in Canvas/Charts
    // where CSS classes can't be used directly.
    const colors: Record<string, Record<number, string>> = {
      orange: { 400: '#e5813a', 500: '#e5813a', 600: '#e5813a' },
      indigo: { 400: '#6577d6', 500: '#6577d6', 600: '#6577d6' },
      rose: { 400: '#d9534f', 500: '#d9534f', 600: '#d9534f' },
      green: { 400: '#1f9d68', 500: '#1f9d68', 600: '#1f9d68' },
      amber: { 400: '#dfa52d', 500: '#dfa52d', 600: '#dfa52d' },
      red: { 400: '#d9534f', 500: '#d9534f', 600: '#d9534f' },
      blue: { 400: '#3f7fd9', 500: '#3f7fd9', 600: '#3f7fd9' },
      zinc: { 400: '#a1a1aa', 500: '#71717a', 600: '#52525b', 800: '#27272a' },
      purple: { 400: '#8c6fd1', 500: '#8c6fd1', 600: '#8c6fd1' },
      cyan: { 400: '#2aa3b0', 500: '#2aa3b0', 600: '#2aa3b0' }
    }

    return colors[colorName]?.[shade] || colors.zinc?.[500] || '#71717a'
  }

  // Semantic color getters that adapt to light/dark mode
  const themeColors = computed(() => {
    // We default to the primary color configured in app.config
    const success = 'green'
    const warning = 'amber'
    const error = 'red'
    const info = 'blue'

    return {
      // The brand green of --ui-primary, as hex for canvas charts.
      primary: isDark.value ? '#00dc82' : '#00743e',
      success: isDark.value ? getHex(success, 400) : getHex(success, 600),
      warning: isDark.value ? getHex(warning, 400) : getHex(warning, 600),
      error: isDark.value ? getHex(error, 400) : getHex(error, 600),
      info: isDark.value ? getHex(info, 400) : getHex(info, 600),

      // Category Specific
      performance: isDark.value ? getHex('amber', 400) : getHex('amber', 600),
      wellness: isDark.value ? getHex('indigo', 400) : getHex('indigo', 600),
      nutrition: isDark.value ? getHex('purple', 400) : getHex('purple', 600),
      effort: isDark.value ? getHex('rose', 400) : getHex('rose', 600),

      // Chart specific
      chartGrid: isDark.value ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.06)',
      chartText: isDark.value ? '#a1a1aa' : '#71717a', // zinc-400 / zinc-500
      chartMuted: isDark.value ? '#71717a' : '#a1a1aa', // comparison lines
      chartTooltip: {
        backgroundColor: isDark.value ? '#27272a' : '#ffffff',
        titleColor: isDark.value ? '#fafafa' : '#18181b',
        bodyColor: isDark.value ? '#d4d4d8' : '#52525b',
        borderColor: isDark.value ? '#3f3f46' : '#e4e4e7',
        borderWidth: 1,
        padding: 10,
        cornerRadius: 8
      },

      // Raw hex access for custom needs
      get: getHex
    }
  })

  return {
    isDark,
    colors: themeColors
  }
}
