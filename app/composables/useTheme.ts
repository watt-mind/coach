import tokens from '~~/shared/colors/tokens.json'

/** Colours of the current mode as strings, for canvas charts. Data colours are in `chartColors`. */
export const useTheme = () => {
  const colorMode = useColorMode()

  const isDark = computed(() => colorMode.value === 'dark')

  const themeColors = computed(() => {
    const theme = isDark.value ? tokens.dark : tokens.light

    return {
      ...theme.status,
      chartGrid: isDark.value ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.06)',
      chartText: theme.text.muted,
      chartMuted: theme.data.gray, // comparison lines
      chartTooltip: {
        backgroundColor: isDark.value ? theme.surface.elevated : theme.surface.card,
        titleColor: theme.text.highlighted,
        bodyColor: theme.text.default,
        borderColor: isDark.value ? theme.border.accented : theme.border.default,
        borderWidth: 1,
        padding: 10,
        cornerRadius: 8
      }
    }
  })

  return {
    isDark,
    colors: themeColors
  }
}
