export default import.meta.glob<Record<string, string>>('../i18n/fr/*.json', {
  eager: true,
  import: 'default'
})
