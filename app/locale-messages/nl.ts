export default import.meta.glob<Record<string, string>>('../i18n/nl/*.json', {
  eager: true,
  import: 'default'
})
