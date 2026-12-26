import { describe, expect, it } from 'vitest'
import {
  chatPreviewText,
  chatRoomName,
  pacingDescriptionText,
  workoutDescriptionText
} from '../../../../app/utils/stored-texts'
import { uploadOutcome } from '../../../../app/utils/upload-result'

const t = (key: string, params?: Record<string, string>) =>
  params ? `${key}:${Object.values(params).join()}` : key

describe('texts stored in English', () => {
  it('translates the note of an uploaded file and keeps other descriptions', () => {
    expect(workoutDescriptionText('Imported from Morning_Ride.fit', t)).toBe(
      'detail_imported_from:Morning_Ride.fit'
    )
    expect(workoutDescriptionText('Imported from a friend', t)).toBe('Imported from a friend')
    expect(workoutDescriptionText(null, t)).toBe('')
  })

  it('chooses the pacing sentence by its strategy', () => {
    expect(pacingDescriptionText({ strategy: 'even', description: 'x' }, t)).toBe(
      'pacing_desc_even'
    )
    expect(pacingDescriptionText({ strategy: 'other', description: 'x' }, t)).toBe('x')
  })

  it('translates the placeholders of a new chat only', () => {
    expect(chatRoomName('New Chat', t)).toBe('nav_new_chat')
    expect(chatRoomName('Race week', t)).toBe('Race week')
    expect(chatPreviewText('Room created', t)).toBe('room_created')
    expect(chatPreviewText('Hello', t)).toBe('Hello')
  })
})

describe('uploadOutcome', () => {
  it('says nothing is new only when nothing is left to process', () => {
    expect(uploadOutcome({ processed: 0, duplicates: 1, queued: false })).toBe('nothing_new')
    expect(uploadOutcome({ processed: 0, duplicates: 1, queued: true })).toBe('processing')
    expect(uploadOutcome({ processed: 2, duplicates: 1, queued: false })).toBe('processing')
    expect(uploadOutcome({ processed: 0, duplicates: 0, queued: false })).toBeNull()
  })
})
