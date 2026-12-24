export default import.meta.glob<Record<string, string>>('../i18n/it/*.json', {
  eager: true,
  import: 'default'
})
