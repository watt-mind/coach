export default import.meta.glob<Record<string, string>>('../i18n/en/*.json', {
  eager: true,
  import: 'default'
})
