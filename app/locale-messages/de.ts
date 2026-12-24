export default import.meta.glob<Record<string, string>>('../i18n/de/*.json', {
  eager: true,
  import: 'default'
})
