export default import.meta.glob<Record<string, string>>('../i18n/hu/*.json', {
  eager: true,
  import: 'default'
})
