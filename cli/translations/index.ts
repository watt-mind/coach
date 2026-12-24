import { Command } from 'commander'
import checkCommand from './check'
import listMissingCommand from './list-missing'
import statusCommand from './status'
import untranslatedCommand from './untranslated'

const translationsCommand = new Command('translations').description(
  'Check the translation files in app/i18n'
)

translationsCommand.addCommand(checkCommand)
translationsCommand.addCommand(listMissingCommand)
translationsCommand.addCommand(statusCommand)
translationsCommand.addCommand(untranslatedCommand)

export default translationsCommand
