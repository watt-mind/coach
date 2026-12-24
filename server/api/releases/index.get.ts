import { listReleaseNotes } from '../../utils/release-notes'

/** Public: the changelog page shows these to visitors too. */
export default defineEventHandler(() => listReleaseNotes())
