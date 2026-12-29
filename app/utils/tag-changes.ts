/** What the athlete did to a tag list, so that tags added elsewhere in the meantime stay. */
export function tagChanges(opened: string[], entered: string[]) {
  return {
    addTags: entered.filter((tag) => !opened.includes(tag)),
    removeTags: opened.filter((tag) => !entered.includes(tag))
  }
}
