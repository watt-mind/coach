export default import.meta.glob<Record<string, string>>('../i18n/ja/*.json', {
  eager: true,
  import: 'default'
})
