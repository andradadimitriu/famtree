// Creates the development tables, waiting for DynamoDB Local to start. Safe
// to run again: existing tables and their data are kept. Run by
// `npm run db:up`.

import { setTimeout as sleep } from 'node:timers/promises'
import { createLocalTables } from './localTables.js'

const deadline = Date.now() + 30_000
for (;;) {
  try {
    await createLocalTables()
    break
  } catch (err) {
    const isStarting = ['ECONNREFUSED', 'ECONNRESET', 'EPIPE'].includes(err.code) || err.name === 'TimeoutError'
    if (!isStarting || Date.now() > deadline) throw err
    await sleep(500)
  }
}
console.log('DynamoDB Local is ready.')
