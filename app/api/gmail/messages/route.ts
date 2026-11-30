import { loadGmailConnection, gmailFetch, gmailBatchFetch, getHeader, jsonError } from '@/lib/gmail/server'
import { createGmailMessagesHandler } from '@/lib/gmail/message-list.mjs'

export const GET = createGmailMessagesHandler({ loadConnection: loadGmailConnection, gmailFetch, gmailBatchFetch, getHeader, jsonError })
