import { Command } from 'commander'
import { generateCommand } from './generate'

const changelogCommand = new Command('changelog')

changelogCommand.description('Manage changelogs').addCommand(generateCommand, { isDefault: true })

export default changelogCommand
