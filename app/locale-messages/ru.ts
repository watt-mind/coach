export default import.meta.glob<Record<string, string>>('../i18n/ru/*.json', {
  eager: true,
  import: 'default'
})
