'use client'

import { useState, useEffect } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, Asset, Lending, generateUUID, syncAccountToAsset } from '@/db/schema'
import { localDateKey } from '@/lib/planned-payment-schedule'
import { AccountBalanceService } from '@/services/AccountBalanceService'
import { Card, CardTitle, CardDescription } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { CurrencyIcon } from '@/components/ui/currency-icon'
import { Button } from '@/components/ui/button'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { PageHeader } from '@/components/ui/page-header'
import { formatCurrency, getCurrencySymbol } from '@/lib/utils'
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts'
import { TrendingUp, Handshake, Shield, CheckCircle, Calculator, Trash2, Plus, Landmark, Banknote, LineChart as StockIcon, Bitcoin, Home, Coins, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { motion } from 'framer-motion'
import { NetWorthCard } from '@/components/ui/net-worth-card'
import { LendingService } from '@/services/LendingService'
import { useConfirm } from '@/components/ui/use-confirm'

const ASSET_TYPES: { value: Asset['type']; label: string; icon: LucideIcon; example: string }[] = [
  { value: 'bank', label: 'Bank', icon: Landmark, example: 'e.g., Savings account' },
  { value: 'cash', label: 'Cash', icon: Banknote, example: 'e.g., Cash at home' },
  { value: 'stock', label: 'Stock', icon: StockIcon, example: 'e.g., Apple shares' },
  { value: 'crypto', label: 'Crypto', icon: Bitcoin, example: 'e.g., Bitcoin' },
  { value: 'real_estate', label: 'Property', icon: Home, example: 'e.g., Apartment' },
  { value: 'gold', label: 'Gold', icon: Coins, example: 'e.g., Gold jewellery' },
]

export function AssetsTracker() {
  const { confirm, dialog: confirmDialog } = useConfirm()
  const [subTab, setSubTab] = useState<'assets' | 'lending'>('assets')
  const [mounted, setMounted] = useState(false)
  const [editingAssetId, setEditingAssetId] = useState<string | null>(null)
  const [newValuation, setNewValuation] = useState('')
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [newType, setNewType] = useState<Asset['type']>('bank')
  const [newValue, setNewValue] = useState('')

  const selected = ASSET_TYPES.find((t) => t.value === newType) ?? ASSET_TYPES[0]

  useEffect(() => {
    setMounted(true)
  }, [])

  // Dexie Queries
  const assets = useLiveQuery(() => db.assets.toArray()) || []
  const lending = useLiveQuery(() => db.lending.toArray()) || []
  const accounts = useLiveQuery(() => db.accounts.toArray()) || []

  // Sums
  
  const totalLent = lending
    .filter(l => l.type === 'lent' && l.status === 'active')
    .reduce((sum, l) => sum + l.amount, 0)

  const totalBorrowed = lending
    .filter(l => l.type === 'borrowed' && l.status === 'active')
    .reduce((sum, l) => sum + l.amount, 0)


  // Recharts Data Aggregator (historical net asset valuations over time)
  // Let's gather the dates and sum values of assets on those dates
  const getChartData = () => {
    const dates = new Set<string>()
    assets.forEach((a) => {
      a.valuationHistory.forEach((v) => dates.add(v.date))
    })

    const sortedDates = Array.from(dates).sort((a, b) => new Date(a).getTime() - new Date(b).getTime())

    return sortedDates.map((dateStr) => {
      let total = 0
      assets.forEach((a) => {
        // Find the valuation on or closest before this date
        const match = a.valuationHistory.find((v) => v.date === dateStr)
        if (match) {
          total += match.value
        } else {
          // Fallback to previous closest valuation or initial balance
          const pastHistory = a.valuationHistory
            .filter((v) => new Date(v.date) < new Date(dateStr))
            .sort((x, y) => new Date(y.date).getTime() - new Date(x.date).getTime())
          total += pastHistory[0] ? pastHistory[0].value : a.balance
        }
      })

      // Convert date format for clean labels
      const d = new Date(dateStr + 'T00:00:00')
      const formattedDate = d.toLocaleString('en-US', { month: 'short', day: 'numeric' })

      return {
        date: formattedDate,
        amount: total,
      }
    })
  }

  // Check if an asset is linked to an account (pre-determined / system asset)
  const isSystemAsset = (asset: Asset) => {
    return accounts.some(acc => acc.name.toLowerCase() === asset.name.toLowerCase())
  }

  const handleAddAsset = async () => {
    const name = newName.trim()
    const value = parseFloat(newValue)
    if (!name || isNaN(value) || value < 0) return
    try {
      await db.assets.add({
        id: generateUUID(), name, type: newType, balance: value,
        valuationHistory: [{ date: localDateKey(), value }],
      })
      await syncAccountToAsset(name, value)
      setNewName(''); setNewValue(''); setNewType('bank'); setAdding(false)
    } catch (err) {
      console.error('Failed to add asset:', err)
    }
  }

  // Delete a user-added asset (non-system only)
  const handleDeleteAsset = async (asset: Asset) => {
    if (isSystemAsset(asset)) return
    if (!(await confirm({ title: 'Delete asset?', message: `"${asset.name}" will be removed from your portfolio.` }))) return
    try {
      await db.transaction('rw', [db.assets, db.systemLogs], async () => {
        await db.assets.delete(asset.id)
        await db.systemLogs.add({
          id: generateUUID(),
          timestamp: new Date().toISOString(),
          type: 'asset',
          description: `Removed asset "${asset.name}" (${formatCurrency(asset.balance)}) from portfolio.`,
        })
      })
    } catch (err) {
      console.error('Failed to delete asset:', err)
    }
  }

  // Update Asset Valuation
  const handleUpdateValuation = async (asset: Asset) => {
    if (!newValuation || isNaN(Number(newValuation))) return
    const val = parseFloat(newValuation)
    const todayStr = new Date().toISOString().split('T')[0]

    try {
      await db.transaction('rw', [db.assets, db.systemLogs], async () => {
        const updatedHistory = [...asset.valuationHistory]
        const existingIndex = updatedHistory.findIndex((v) => v.date === todayStr)

        if (existingIndex >= 0) {
          updatedHistory[existingIndex].value = val
        } else {
          updatedHistory.push({ date: todayStr, value: val })
        }

        await db.assets.update(asset.id, {
          balance: val,
          valuationHistory: updatedHistory,
        })


        await db.systemLogs.add({
          id: generateUUID(),
          timestamp: new Date().toISOString(),
          type: 'asset',
          description: `Updated valuation for "${asset.name}" to ${formatCurrency(val)}`,
        })
      })
      // If this asset mirrors an account, update the account through the balance
      // service so its opening balance moves and transactions keep adding up.
      const mirrored = await db.accounts.where('name').equalsIgnoreCase(asset.name).first()
      if (mirrored) await AccountBalanceService.setBalance(mirrored.id, val)

      setEditingAssetId(null)
      setNewValuation('')
    } catch (err) {
      console.error('Failed to update asset value:', err)
    }
  }

  // Same shared calculation as the Lending screen.
  const calculateAccruedInterest = (item: Lending) => LendingService.accruedInterest(item)
  // Handle Debt Settlement (Mark as paid)
  const handleSettleDebt = async (item: Lending) => {
    try {
      const cashAccount = accounts.find(a => a.type === 'cash') || accounts[0]
      const accrued = calculateAccruedInterest(item)
      const totalAmount = Math.round((item.amount + accrued) * 100) / 100

      await db.transaction('rw', LendingService.TABLES, async () => {
        // Lent: the repayment comes back in. Borrowed: you pay it back out.
        // Recorded as a real transaction and in the borrower's history.
        await LendingService.record({
          recordId: item.id,
          kind: item.type,
          contact: item.contactName,
          event: 'settlement',
          amount: totalAmount,
          accountId: cashAccount && totalAmount > 0 ? cashAccount.id : undefined,
          note: accrued > 0 ? 'Settled, including interest' : 'Settled',
        })
      })
    } catch (err) {
      console.error('Failed to settle debt:', err)
    }
  }

  // Delete lending entry
  const handleDeleteLend = async (id: string) => {
    if (!(await confirm({ title: 'Delete this record?', message: 'Every payment on it is reversed and your account balances go back.' }))) return
    try {
      // Same as the Lending screen: reverse every payment so balances stay right.
      await LendingService.removeRecord(id)
      await db.systemLogs.add({
        id: generateUUID(),
        timestamp: new Date().toISOString(),
        type: 'system',
        description: `Removed lending record and reversed its transactions.`
      })
    } catch (err) {
      console.error('Failed to delete lending entry:', err)
    }
  }

  return (
    <div className="flex flex-col space-y-5 pb-6">
      {confirmDialog}
      <PageHeader title="Assets & Lending" subtitle="Manage your properties, investments, and loan ledger." />

      {/* Switch Sub-tabs */}
      <SegmentedControl
        ariaLabel="Assets or lending"
        value={subTab}
        onChange={setSubTab}
        options={[
          { value: 'assets', label: 'Assets & Equity' },
          { value: 'lending', label: 'Lending Ledger' },
        ]}
      />

      {subTab === 'assets' ? (
        <div className="space-y-5">
          {/* Super total: accounts + other assets + investments + lent out, minus borrowed */}
          <NetWorthCard />

          {/* Valuation History Line Chart */}
          {mounted && getChartData().length > 1 && (
            <motion.div
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.4 }}
            >
              <Card>
                <div className="flex justify-between items-start mb-4">
                  <div>
                    <CardDescription className="text-[10px] tracking-wider uppercase font-semibold text-muted-foreground">
                      Valuation History
                    </CardDescription>
                    <CardTitle className="text-sm font-semibold mt-1">Portfolio Valuation Trend</CardTitle>
                  </div>
                  <TrendingUp className="h-4.5 w-4.5 text-primary" />
                </div>

                <div className="h-44 w-full mt-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={getChartData()} margin={{ top: 5, right: 10, left: -20, bottom: 5 }}>
                      <XAxis 
                        dataKey="date" 
                        stroke="var(--muted-foreground)" 
                        fontSize={9} 
                        tickLine={false} 
                        axisLine={false} 
                      />
                      <YAxis 
                        stroke="var(--muted-foreground)" 
                        fontSize={9} 
                        tickLine={false} 
                        axisLine={false} 
                        tickFormatter={(value) => `${getCurrencySymbol()}${value}`} 
                      />
                      <Tooltip
                        contentStyle={{
                          background: 'var(--card)',
                          border: '1px solid var(--border)',
                          borderRadius: '12px',
                          fontSize: '11px',
                          color: 'var(--foreground)'
                        }}
                        formatter={(value) => [formatCurrency(Number(value)), 'Valuation']}
                      />
                      <Line 
                        type="monotone" 
                        dataKey="amount" 
                        stroke="var(--primary)" 
                        strokeWidth={2.5} 
                        dot={{ r: 3 }} 
                        activeDot={{ r: 6 }} 
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </Card>
            </motion.div>
          )}

          {/* Assets Inventory List */}
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <h3 className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                Registered Assets
              </h3>
              <Button size="sm" onClick={() => setAdding(a => !a)}>
                <Plus className="h-3.5 w-3.5 mr-1" /> Add Asset
              </Button>
            </div>

            {adding && (
              <motion.div
                initial={{ opacity: 0, y: -8, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                className="overflow-hidden rounded-[1.75rem] border border-border/50 bg-card shadow-card"
              >
                {/* Live preview header */}
                <div className="hero-gradient relative p-5 text-white">
                  <div className="flex items-center gap-3">
                    <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/20 ring-1 ring-white/30">
                      <selected.icon className="h-5 w-5" strokeWidth={2.2} />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-white/70">New asset · {selected.label}</p>
                      <p className="truncate text-sm font-semibold">{newName.trim() || 'Name your asset'}</p>
                    </div>
                  </div>
                  <p className="mt-4 text-3xl font-bold tabular-nums tracking-tight">
                    {formatCurrency(parseFloat(newValue) || 0)}
                  </p>
                </div>

                <div className="space-y-4 p-4">
                  <div>
                    <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Type</p>
                    <div className="grid grid-cols-3 gap-2">
                      {ASSET_TYPES.map((t) => {
                        const on = newType === t.value
                        return (
                          <button
                            key={t.value}
                            type="button"
                            onClick={() => setNewType(t.value)}
                            aria-pressed={on}
                            className={cn(
                              'flex flex-col items-center gap-1.5 rounded-2xl border px-2 py-3 text-[11px] font-semibold transition-all active:scale-95',
                              on ? 'border-primary bg-primary/10 text-primary' : 'border-border/60 bg-secondary/40 text-muted-foreground'
                            )}
                          >
                            <t.icon className="h-5 w-5" strokeWidth={2} />
                            {t.label}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  <div>
                    <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Name</p>
                    <Input placeholder={selected.example} value={newName} onChange={(e) => setNewName(e.target.value)} className="h-11 rounded-xl text-sm" />
                  </div>

                  <div>
                    <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Current value</p>
                    <div className="relative">
                      <CurrencyIcon className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                      <Input type="number" inputMode="decimal" step="0.01" placeholder="0.00" value={newValue} onChange={(e) => setNewValue(e.target.value)} className="h-11 rounded-xl pl-9 text-base font-semibold" />
                    </div>
                  </div>

                  <div className="flex gap-2 pt-1">
                    <Button variant="ghost" onClick={() => setAdding(false)}>Cancel</Button>
                    <Button className="flex-1" onClick={handleAddAsset} disabled={!newName.trim() || newValue === '' || isNaN(parseFloat(newValue))}>
                      <Plus className="mr-1 h-4 w-4" /> Save Asset
                    </Button>
                  </div>
                </div>
              </motion.div>
            )}

            {assets.length > 0 ? (
              assets.map((asset) => (
                <div
                  key={asset.id}
                  className="flex flex-col p-4 rounded-2xl bg-card border border-border/50 shadow-sm space-y-3"
                >
                  <div className="flex justify-between items-center">
                    <div className="flex items-center space-x-3">
                      <div className="w-9 h-9 rounded-xl bg-secondary flex items-center justify-center text-primary">
                        <Shield className="h-4.5 w-4.5" />
                      </div>
                      <div>
                        <p className="text-xs font-bold text-foreground">{asset.name}</p>
                        <p className="text-[9px] text-muted-foreground uppercase tracking-wider">{asset.type}</p>
                      </div>
                    </div>

                    <div className="flex items-center space-x-2">
                      <div className="text-right">
                        <p className="text-xs font-bold text-foreground">{formatCurrency(asset.balance)}</p>
                        <button
                          onClick={() => {
                            setEditingAssetId(editingAssetId === asset.id ? null : asset.id)
                            setNewValuation(asset.balance.toString())
                          }}
                          className="text-[10px] text-primary font-semibold hover:underline mt-0.5"
                        >
                          Adjust Value
                        </button>
                      </div>
                      {!isSystemAsset(asset) && (
                        <button
                          onClick={() => handleDeleteAsset(asset)}
                          className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-destructive transition-colors"
                          title="Delete asset"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {editingAssetId === asset.id && (
                    <motion.div 
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      className="flex items-center space-x-2 pt-2 border-t border-border/30"
                    >
                      <Input
                        type="number"
                        step="0.01"
                        placeholder="New balance"
                        value={newValuation}
                        onChange={(e) => setNewValuation(e.target.value)}
                        className="h-9 text-xs rounded-xl"
                      />
                      <Button
                        size="sm"
                        onClick={() => handleUpdateValuation(asset)}
                      >
                        Save
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setEditingAssetId(null)}
                      >
                        Cancel
                      </Button>
                    </motion.div>
                  )}
                </div>
              ))
            ) : (
              <div className="text-center py-8 bg-secondary/20 rounded-3xl border border-dashed border-border/60">
                <Shield className="h-8 w-8 text-muted-foreground/50 mx-auto mb-2" />
                <p className="text-xs font-semibold text-muted-foreground">No assets added</p>
                <p className="text-[10px] text-muted-foreground/80 mt-1">Tap Add Asset to log a property.</p>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Lending & Interest Ledger */
        <div className="space-y-4">
          <NetWorthCard />
          <div className="grid grid-cols-2 gap-4">
            <Card className="p-4">
              <p className="text-[9px] text-muted-foreground font-bold uppercase tracking-wider">Lent Out</p>
              <h4 className="text-base font-bold text-emerald-500 mt-0.5">{formatCurrency(totalLent)}</h4>
            </Card>
            <Card className="p-4">
              <p className="text-[9px] text-muted-foreground font-bold uppercase tracking-wider">Borrowed</p>
              <h4 className="text-base font-bold text-rose-500 mt-0.5">{formatCurrency(totalBorrowed)}</h4>
            </Card>
          </div>

          <div className="space-y-3">
            <h3 className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider px-1">
              Active Lending Records
            </h3>

            {lending.filter(l => l.status === 'active').length > 0 ? (
              lending
                .filter(l => l.status === 'active')
                .map((item) => {
                  const accrued = calculateAccruedInterest(item)
                  
                  return (
                    <div
                      key={item.id}
                      className="flex flex-col p-4 rounded-2xl bg-card border border-border/50 shadow-sm space-y-3"
                    >
                      <div className="flex justify-between items-center">
                        <div className="flex items-center space-x-3">
                          <div className={cn(
                            "w-9 h-9 rounded-xl flex items-center justify-center",
                            item.type === 'lent' ? "bg-emerald-500/10 text-emerald-500" : "bg-rose-500/10 text-rose-500"
                          )}>
                            <Handshake className="h-4.5 w-4.5" />
                          </div>
                          <div>
                            <div className="flex items-center space-x-1.5">
                              <p className="text-xs font-bold text-foreground">{item.contactName}</p>
                              <span className={cn(
                                "text-[9px] px-1.5 py-0.5 rounded-full font-semibold uppercase tracking-wider",
                                item.type === 'lent' ? "bg-emerald-500/10 text-emerald-500" : "bg-rose-500/10 text-rose-500"
                              )}>
                                {item.type === 'lent' ? 'Lent' : 'Borrowed'}
                              </span>
                            </div>
                            <p className="text-[9px] text-muted-foreground">
                              Opened {item.createdAt.split('-')[2]} {new Date(item.createdAt).toLocaleString('en-US', {month: 'short'})}
                            </p>
                          </div>
                        </div>

                        <div className="text-right">
                          <p className="text-xs font-bold text-foreground">{formatCurrency(item.amount)}</p>
                          {item.interestType !== 'none' && (
                            <p className="text-[9px] text-muted-foreground">
                              Rate: {LendingService.rateLabel(item)}
                            </p>
                          )}
                        </div>
                      </div>

                      {item.interestType !== 'none' && (
                        <div className="flex justify-between items-center bg-secondary/40 p-2.5 rounded-xl border border-border/30 text-[10px]">
                          <div className="flex items-center text-muted-foreground font-medium">
                            <Calculator className="h-3.5 w-3.5 mr-1" />
                            <span>Accrued Interest:</span>
                          </div>
                          <span className="font-bold text-foreground">{formatCurrency(accrued)}</span>
                        </div>
                      )}

                      <div className="flex justify-between items-center text-xs pt-1">
                        <div className="text-[10px] text-muted-foreground/80 font-medium truncate max-w-[60%]">
                          {item.description || 'No description provided'}
                        </div>
                        <div className="flex space-x-1">
                          <button
                            onClick={() => handleSettleDebt(item)}
                            className="inline-flex items-center space-x-1 px-3 py-1 rounded-xl bg-primary text-primary-foreground font-semibold text-[10px] hover:opacity-90 transition-opacity"
                          >
                            <CheckCircle className="h-3 w-3" />
                            <span>Settle</span>
                          </button>
                          <button
                            onClick={() => handleDeleteLend(item.id)}
                            className="p-1 rounded-lg hover:bg-muted text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  )
                })
            ) : (
              <div className="text-center py-8 bg-secondary/20 rounded-3xl border border-dashed border-border/60">
                <Handshake className="h-8 w-8 text-muted-foreground/50 mx-auto mb-2" />
                <p className="text-xs font-semibold text-muted-foreground">No active debts or lending logs</p>
                <p className="text-[10px] text-muted-foreground/80 mt-1">Tap the central + button to record a loan entry.</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
