import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { colorTokensCss } from '../shared/colors/css'

writeFileSync(join(import.meta.dirname, '../app/assets/css/tokens.css'), colorTokensCss())
