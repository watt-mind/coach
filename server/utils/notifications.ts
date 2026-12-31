import { v5 as uuidv5 } from 'uuid'
import type { Prisma, UserNotification } from '@prisma/client'
import { prisma } from './db'
import { sendToUser } from './ws-state'

export function notificationEventId(userId: string, event: string) {
  return uuidv5(JSON.stringify([userId, event]), uuidv5.URL)
}

export interface NotificationData {
  title: string
  message: string
  icon?: string
  link?: string
}

/** Stores a notification. Inside a transaction, push it only after the commit. */
export async function insertUserNotification(
  userId: string,
  data: NotificationData,
  client: Prisma.TransactionClient = prisma,
  event?: string
) {
  return client.userNotification.create({
    data: {
      ...(event ? { id: notificationEventId(userId, event) } : {}),
      userId,
      title: data.title,
      message: data.message,
      icon: data.icon,
      link: data.link
    }
  })
}

/** Sends a stored notification via WebSocket if the user is connected. */
export async function pushUserNotification(notification: UserNotification) {
  await sendToUser(notification.userId, {
    type: 'notification_new',
    channel: 'notification',
    notification: {
      id: notification.id,
      title: notification.title,
      message: notification.message,
      icon: notification.icon,
      link: notification.link,
      createdAt: notification.createdAt,
      read: notification.read
    }
  })
}

/**
 * Creates a notification in the database and sends it via WebSocket if the user is connected.
 */
export async function createUserNotification(
  userId: string,
  data: NotificationData,
  event?: string
) {
  try {
    const notification = await insertUserNotification(userId, data, prisma, event)
    await pushUserNotification(notification)
    return notification
  } catch (error) {
    if (event && (error as { code?: string })?.code === 'P2002') throw error
    console.error(`Failed to create notification for user ${userId}:`, error)
    throw error
  }
}

/** Rewrites the notification of an event that has changed, unless the user has read it. */
export async function updateUnreadNotification(
  userId: string,
  event: string,
  data: NotificationData
) {
  return prisma.userNotification.updateMany({
    where: { id: notificationEventId(userId, event), userId, read: false },
    data
  })
}

/** Lets the other open tabs and devices of the user follow. The change is saved either way. */
async function pushRead(userId: string, read: { id: string } | { all: true }) {
  try {
    await sendToUser(userId, { type: 'notification_read', channel: 'notification', ...read })
  } catch (error) {
    console.warn(`Failed to publish read notifications of user ${userId}:`, error)
  }
}

/**
 * Marks all notifications as read for a user.
 */
export async function markAllNotificationsAsRead(userId: string, exceptId?: string) {
  const result = await prisma.userNotification.updateMany({
    where: { userId, read: false, ...(exceptId ? { id: { not: exceptId } } : {}) },
    data: { read: true }
  })
  if (result.count > 0) await pushRead(userId, { all: true })
  return result
}

/**
 * Marks a single notification as read.
 */
export async function markNotificationAsRead(userId: string, notificationId: string) {
  const result = await prisma.userNotification.updateMany({
    where: { id: notificationId, userId },
    data: { read: true }
  })
  if (result.count > 0) await pushRead(userId, { id: notificationId })
  return result
}
