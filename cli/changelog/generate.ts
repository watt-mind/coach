import { Command } from 'commander'
import chalk from 'chalk'
import * as fs from 'fs'
import * as path from 'path'
import { execFileSync } from 'child_process'
import 'dotenv/config'
import { generateCoachAnalysis } from '../../server/utils/gemini'

export const generateCommand = new Command('generate')
  .description('Generate user-friendly changelog using Gemini')
  .option('-i, --input <file>', 'Input changelog file', 'CHANGELOG.md')
  .option('-o, --output <file>', 'Output file', 'USER_CHANGELOG.md')
  .option('-w, --write', 'Write to output file instead of stdout', false)
  .option('-v, --release-version <version>', 'Release version (overrides extraction from file)')
  .option(
    '-f, --from <tag>',
    'Git tag to start from (e.g. v0.5.5) - uses git log instead of input file'
  )
  .action(async (options) => {
    console.log(chalk.blue('=== Generating User Changelog ==='))

    const projectRoot = process.cwd()
    const outputFile = path.resolve(projectRoot, options.output)

    let latestVersionBlock = ''
    let version = ''

    if (options.releaseVersion && options.from) {
      // Mode 1: Use Git Log
      console.log(chalk.gray(`Using git log from ${options.from} to HEAD`))
      try {
        version = options.releaseVersion
        // Get commits: subject, hash
        latestVersionBlock = execFileSync(
          'git',
          ['log', `${options.from}..HEAD`, '--pretty=format:- %s (%h)', '--no-merges'],
          { encoding: 'utf-8' }
        )
      } catch (error) {
        console.error(chalk.red('Error reading git log:'), error)
        process.exit(1)
      }
    } else {
      // Mode 2: Read Input File
      const inputFile = path.resolve(projectRoot, options.input)

      if (!fs.existsSync(inputFile)) {
        console.error(chalk.red(`Error: Input file '${options.input}' not found.`))
        process.exit(1)
      }

      const content = fs.readFileSync(inputFile, 'utf-8')

      // Extract the latest version block
      // Assuming format:
      // ## [version] (date)
      // ... content ...
      // ## [previous version] ...

      const lines = content.split('\n')
      let foundFirstHeader = false

      for (const line of lines) {
        // Changed regex to match single # for version header (standard-version/release-it default)
        // Matches both # [1.0.0] and ## [1.0.0]
        const match = line.match(/^#{1,2}\s+\[(\d+\.\d+\.\d+)\]/)
        if (match) {
          if (foundFirstHeader) {
            break // Stop when we hit the second header
          }
          foundFirstHeader = true
          version = match[1]!
        }

        if (foundFirstHeader) {
          latestVersionBlock += line + '\n'
        }
      }

      // If version was explicitly provided, check if it matches
      if (options.releaseVersion && version !== options.releaseVersion) {
        console.warn(
          chalk.yellow(
            `Warning: Extracted version (${version}) does not match provided version (${options.releaseVersion}). Using extracted version.`
          )
        )
      }
    }

    if (!latestVersionBlock.trim()) {
      console.error(chalk.red('Error: Could not find changelog content.'))
      process.exit(1)
    }

    console.log(chalk.gray(`Found latest version: ${version}`))
    console.log(chalk.gray('Generating summary...'))

    const prompt = `
You are a helpful assistant for Coach Watts, a cycling coaching app.
Here is the technical changelog/commits for the latest release (v${version}):

${latestVersionBlock}

Write release notes for our users (athletes and coaches) in plain words, without emojis or marketing language.
Say what is different for them. Leave out internal and technical work, ticket numbers and anything about security.
The first line is a title that names the two or three most important changes, in at most 80 characters, without any markup.
After an empty line, use the sections "### New", "### Improved" and "### Fixed", leaving out empty ones.
Each section is a list of entries like "- **Food search.** One or two short sentences."
    `

    try {
      const userChangelog = await generateCoachAnalysis(prompt, 'flash', {
        operation: 'generate_changelog',
        entityType: 'System'
      })

      if (options.write) {
        // 1. Update master USER_CHANGELOG.md
        let existingContent = ''
        try {
          existingContent = fs.readFileSync(outputFile, 'utf-8')
        } catch {
          // File does not exist yet
        }
        const newContent = userChangelog + '\n\n' + existingContent
        fs.writeFileSync(outputFile, newContent)
        console.log(chalk.green(`✓ Updated ${options.output}`))

        // 2. Create version-specific release file
        const releasesDir = path.resolve(projectRoot, 'public/content/releases')
        fs.mkdirSync(releasesDir, { recursive: true })

        const releaseFile = path.join(releasesDir, `v${version}.md`)

        // Format: docs/04-guides/release-notes.md
        const [title = '', ...body] = userChangelog.trim().split('\n')
        const releaseContent = `---
date: ${new Date().toISOString().slice(0, 10)}
title: ${title.replace(/^[#*\s]+|[*\s]+$/g, '')}
---

# Release v${version}

${body.join('\n').trim()}
`

        fs.writeFileSync(releaseFile, releaseContent)
        console.log(chalk.green(`✓ Created ${path.relative(projectRoot, releaseFile)}`))
      } else {
        console.log(chalk.green(`\n--- User Friendly Changelog (v${version}) ---\n`))
        console.log(userChangelog)
        console.log(chalk.green('\n---------------------------------------------\n'))
      }
    } catch (error) {
      console.error(chalk.red('Error generating changelog with Gemini:'), error)
      process.exit(1)
    }
  })
