export default import.meta.glob<Record<string, string>>('../i18n/zh/*.json', {
  eager: true,
  import: 'default'
})
