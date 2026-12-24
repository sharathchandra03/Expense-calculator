import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const store = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, v) },
  removeItem: (k: string) => { store.delete(k) },
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() { return store.size },
})
vi.stubGlobal('window', { localStorage, location: { origin: 'http://test' } })
vi.stubGlobal('navigator', { serviceWorker: undefined })

const { db } = await import('@/db/schema')
const { TransferService } = await import('./TransferService')
const { DataExportService } = await import('./DataExportService')
const { LocalDataService } = await import('./LocalDataService')

async function reset() {
  store.clear()
  await db.transaction('rw', db.tables, async () => { for (const t of db.tables) await t.clear() })
  await db.accounts.bulkAdd([
    { id: 'bank', name: 'Bank', type: 'bank', balance: 10_000, openingBalance: 10_000 },
    { id: 'wallet', name: 'Wallet', type: 'wallet', balance: 0, openingBalance: 0 },
    { id: 'card', name: 'Card', type: 'card', balance: 80_000, openingBalance: 80_000, creditLimit: 100_000 },
  ])
}

describe('TransferService', () => {
  beforeEach(reset)

  it('creates two legs sharing a movement id and moves both balances', async () => {
    const { movementId } = await TransferService.create({ fromAccountId: 'bank', toAccountId: 'wallet', amount: 1_000 })
    const legs = await db.transactions.where('movementId').equals(movementId).toArray()
    expect(legs).toHaveLength(2)
    expect((await db.accounts.get('bank'))!.balance).toBe(9_000)
    expect((await db.accounts.get('wallet'))!.balance).toBe(1_000)
  })

  it('editing one leg updates the other so money is conserved', async () => {
    const { expenseId } = await TransferService.create({ fromAccountId: 'bank', toAccountId: 'wallet', amount: 1_000, date: '2026-12-01', time: '10:00' })
    await TransferService.updateFromLeg(expenseId, { amount: 800, accountId: 'bank', date: '2026-12-01', time: '10:00', description: 'x' })
    const legs = await db.transactions.toArray()
    expect(legs.map(l => l.amount)).toEqual([800, 800])
    expect((await db.accounts.get('bank'))!.balance).toBe(9_200)
    expect((await db.accounts.get('wallet'))!.balance).toBe(800)
  })

  it('rejects overpaying a card and overdrawing a source', async () => {
    await expect(TransferService.create({ fromAccountId: 'bank', toAccountId: 'card', amount: 30_000 })).rejects.toThrow()
    await expect(TransferService.create({ fromAccountId: 'wallet', toAccountId: 'bank', amount: 1 })).rejects.toThrow()
    expect(await db.transactions.count()).toBe(0)
  })

  it('classifies a card payment so reports never count it as spending', async () => {
    await TransferService.create({ fromAccountId: 'bank', toAccountId: 'card', amount: 5_000 })
    const kinds = (await db.transactions.toArray()).map(t => t.accounting)
    expect(kinds).toEqual(['card_bill_payment', 'card_bill_payment'])
    expect((await db.accounts.get('card'))!.balance).toBe(85_000)
  })
})

describe('backup and restore', () => {
  beforeEach(reset)

  it('round-trips every table and preferences with a verified checksum', async () => {
    localStorage.setItem('pennyflow-app-config', '{"x":1}')
    const backup = await DataExportService.buildFullBackup()
    expect(backup.tables.accounts).toHaveLength(3)
    await db.accounts.clear()
    await DataExportService.restoreFullBackup(JSON.parse(JSON.stringify(backup)))
    expect(await db.accounts.count()).toBe(3)
    expect(localStorage.getItem('pennyflow-app-config')).toBe('{"x":1}')
  })

  it('rejects a tampered backup before touching any data', async () => {
    const backup = await DataExportService.buildFullBackup()
    const tampered = JSON.parse(JSON.stringify(backup))
    tampered.tables.accounts[0].balance = 999_999
    await expect(DataExportService.restoreFullBackup(tampered)).rejects.toThrow(/checksum/i)
    expect((await db.accounts.get('bank'))!.balance).toBe(10_000)
  })

  it('rejects an incomplete backup instead of clearing tables', async () => {
    const backup = await DataExportService.buildFullBackup()
    const broken = JSON.parse(JSON.stringify(backup))
    delete broken.tables.transactions
    await expect(DataExportService.restoreFullBackup(broken)).rejects.toThrow(/incomplete/i)
    expect(await db.accounts.count()).toBe(3)
  })

  it('rolls back the whole restore when one row is invalid', async () => {
    const backup = JSON.parse(JSON.stringify(await DataExportService.buildFullBackup()))
    backup.version = 2
    delete backup.integrity
    backup.tables.accounts = [{ id: 'dup', name: 'A', type: 'bank', balance: 1 }, { id: 'dup', name: 'B', type: 'bank', balance: 2 }]
    await expect(DataExportService.restoreFullBackup(backup)).rejects.toThrow()
    expect(await db.accounts.count()).toBe(3)
  })
})

describe('local data ownership', () => {
  beforeEach(reset)

  it('blocks a different account from seeing another account\'s local data', async () => {
    LocalDataService.claimForUser('user-a')
    expect((await LocalDataService.resolveAccess('user-a')).allowed).toBe(true)
    const other = await LocalDataService.resolveAccess('user-b')
    expect(other).toMatchObject({ allowed: false, reason: 'different_account' })
    expect(await LocalDataService.resolveAccess(null)).toMatchObject({ allowed: false })
  })

  it('lets a signed-in user claim guest data once, then locks it to them', async () => {
    await LocalDataService.resolveAccess(null)
    const claim = await LocalDataService.resolveAccess('user-a')
    expect(claim.allowed).toBe(true)
    expect((await LocalDataService.resolveAccess('user-b')).allowed).toBe(false)
  })

  it('clearDevice empties every table and removes user preferences', async () => {
    localStorage.setItem('pennyflow-lock-pin-hash', 'x')
    localStorage.setItem('hiddenSuggestedTags', '[]')
    await LocalDataService.clearDevice()
    expect(await db.accounts.count()).toBe(0)
    expect(localStorage.getItem('pennyflow-lock-pin-hash')).toBeNull()
    expect(localStorage.getItem('hiddenSuggestedTags')).toBeNull()
  })
})
