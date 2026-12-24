export default import.meta.glob<Record<string, string>>('../i18n/es/*.json', {
  eager: true,
  import: 'default'
})
