'use client'

import React, { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, Bill, generateUUID } from '@/db/schema'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { AmountInput } from '@/components/ui/amount-input'
import { Select } from '@/components/ui/select'
import { CategorySelect } from '@/components/ui/category-select'
import { DatePicker } from '@/components/ui/date-picker'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/page-header'
import { formatCurrency } from '@/lib/utils'
import { Plus, Edit2, Trash2, CheckCircle2, Calendar, Tag, AlertCircle, X, Check } from 'lucide-react'
import { cn } from '@/lib/utils'
import { motion, AnimatePresence } from 'framer-motion'
import { useToast } from '@/components/ui/toast-notification'
import { useUndo } from '@/components/ui/undo-toast'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { AccountSelect } from '@/components/ui/account-select'
import { MoneyMovementService } from '@/services/MoneyMovementService'
import { advancePlannedDate, localDateKey } from '@/lib/planned-payment-schedule'

export function BillsManager() {
  const [isAddingBill, setIsAddingBill] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [filterStatus, setFilterStatus] = useState<'all' | 'unpaid' | 'paid'>('all')
  const { showToast } = useToast()
  const { showUndo } = useUndo()
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; id?: string; title?: string }>({ open: false })
  const [payingBill, setPayingBill] = useState<Bill | null>(null)
  const [paymentAccountId, setPaymentAccountId] = useState('')
  const [paymentBusy, setPaymentBusy] = useState(false)

  // Form state
  const [formData, setFormData] = useState({
    title: '',
    amount: 0,
    dueDate: localDateKey(),
    category: 'Utilities',
    isPaid: false,
    isRecurring: false,
  })

  // Dexie Queries
  const allBills = useLiveQuery(() => db.bills.toArray()) ?? []
  const accounts = useLiveQuery(() => db.accounts.toArray()) ?? []
  const safeBills = Array.isArray(allBills) ? allBills : []

  // Filter & Search
  const filteredBills = safeBills
    .filter(bill => {
      const matchSearch = bill.title.toLowerCase().includes(search.toLowerCase())
      const matchStatus = filterStatus === 'all' || 
                         (filterStatus === 'paid' ? bill.isPaid : !bill.isPaid)
      return matchSearch && matchStatus
    })
    .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime())

  const unpaidBills = safeBills.filter(b => !b.isPaid)
  const totalUnpaid = unpaidBills.reduce((sum, b) => sum + b.amount, 0)

  // Handle Add/Update
  const handleSave = async () => {
    if (!formData.title || formData.amount <= 0) {
      showToast('Please fill in the bill name and amount')
      return
    }

    try {
      if (editingId) {
        // Update existing bill
        await db.bills.update(editingId, {
          title: formData.title,
          amount: formData.amount,
          dueDate: formData.dueDate,
          category: formData.category,
          isPaid: formData.isPaid,
          isRecurring: formData.isRecurring,
          recurrenceRule: formData.isRecurring ? 'monthly' : undefined,
        })
      } else {
        // Add new bill
        await db.bills.add({
          id: generateUUID(),
          title: formData.title,
          amount: formData.amount,
          dueDate: formData.dueDate,
          category: formData.category,
          isPaid: formData.isPaid,
          isRecurring: formData.isRecurring,
          recurrenceRule: formData.isRecurring ? 'monthly' : undefined,
        })
      }

      // Reset form
      setFormData({
        title: '',
        amount: 0,
        dueDate: localDateKey(),
        category: 'Utilities',
        isPaid: false,
        isRecurring: false,
      })
      setEditingId(null)
      setIsAddingBill(false)
    } catch (err) {
      console.error('Error saving bill:', err)
    }
  }

  // Handle Edit
  const handleEdit = (bill: Bill) => {
    setFormData({
      title: bill.title,
      amount: bill.amount,
      dueDate: bill.dueDate,
      category: bill.category,
      isPaid: bill.isPaid,
      isRecurring: bill.isRecurring,
    })
    setEditingId(bill.id)
    setIsAddingBill(true)
  }

  // Handle Delete
  const handleDelete = async (id: string) => {
    const bill = safeBills.find(b => b.id === id)
    if (bill?.paymentTransactionId) {
      showToast('Reopen the bill first so PennyFlow can reverse its linked payment.', 'error')
      return
    }
    setDeleteConfirm({ open: true, id, title: bill?.title || 'this bill' })
  }

  const handleConfirmDelete = async () => {
    const id = deleteConfirm.id
    if (!id) return
    const bill = safeBills.find(b => b.id === id)
    try {
      await db.bills.delete(id)
      if (bill) {
        showUndo(`"${bill.title}" deleted`, async () => {
          await db.bills.add(bill)
        })
      }
    } catch {
      // Delete failed
    }
    setDeleteConfirm({ open: false })
  }

  // Paying a bill creates a real ledger movement. Reverting a one-time bill
  // reverses that exact transaction instead of only changing a boolean.
  const handleTogglePaid = async (bill: Bill) => {
    try {
      if (bill.isPaid) {
        await db.transaction('rw', [db.bills, db.accounts, db.assets, db.transactions], async () => {
          if (bill.paymentTransactionId) await MoneyMovementService.reverse(bill.paymentTransactionId)
          await db.bills.update(bill.id, {
            isPaid: false,
            paymentTransactionId: undefined,
            paidAt: undefined,
          })
        })
        showToast('Bill reopened and its payment was reversed', 'success')
        return
      }
      const defaultAccount = accounts.find(account => account.id === bill.accountId)
        ?? accounts.find(account => account.type === 'bank')
        ?? accounts.find(account => account.type === 'cash')
        ?? accounts[0]
      setPaymentAccountId(defaultAccount?.id ?? '')
      setPayingBill(bill)
    } catch (error) {
      console.error('Error updating bill:', error)
      showToast(error instanceof Error ? error.message : 'Bill could not be updated', 'error')
    }
  }

  const confirmBillPayment = async () => {
    const bill = payingBill
    if (!bill || !paymentAccountId) {
      showToast('Choose the account that paid this bill', 'error')
      return
    }
    setPaymentBusy(true)
    try {
      await db.transaction('rw', [db.bills, db.accounts, db.assets, db.transactions, db.systemLogs], async () => {
        const result = await MoneyMovementService.apply({
          accountId: paymentAccountId,
          type: 'expense',
          amount: bill.amount,
          category: bill.category,
          accounting: 'expense',
          sourceEntityType: 'bill',
          sourceEntityId: bill.id,
          description: `Bill payment: ${bill.title}`,
          logType: 'bill',
          date: localDateKey(),
          tags: ['bill', bill.title],
        })

        if (bill.isRecurring) {
          const rule = bill.recurrenceRule ?? 'monthly'
          await db.bills.update(bill.id, {
            dueDate: advancePlannedDate(bill.dueDate, rule, bill.dueDate),
            isPaid: false,
            accountId: paymentAccountId,
            paymentTransactionId: undefined,
            paidAt: undefined,
          })
        } else {
          await db.bills.update(bill.id, {
            isPaid: true,
            accountId: paymentAccountId,
            paymentTransactionId: result.transactionId,
            paidAt: new Date().toISOString(),
          })
        }
      })
      showToast(
        bill.isRecurring
          ? 'Payment added to Transactions and the next bill was scheduled'
          : 'Bill paid and added to Transactions',
        'success',
      )
      setPayingBill(null)
    } catch (error) {
      console.error('Bill payment failed:', error)
      showToast(error instanceof Error ? error.message : 'Bill payment could not be saved', 'error')
    } finally {
      setPaymentBusy(false)
    }
  }

  // Handle Cancel
  const handleCancel = () => {
    setIsAddingBill(false)
    setEditingId(null)
    setFormData({
      title: '',
      amount: 0,
      dueDate: localDateKey(),
      category: 'Utilities',
      isPaid: false,
      isRecurring: false,
    })
  }

  const getCategoryIcon = (category: string) => {
    const icons: { [key: string]: string } = {
      'Utilities': '💡',
      'Subscription': '📱',
      'Insurance': '🛡️',
      'Rent': '🏠',
      'Healthcare': '🏥',
      'Transport': '🚗',
      'Other': '📋',
    }
    return icons[category] || '📋'
  }

  return (
    <div className="flex flex-col space-y-5 pb-6">
      <PageHeader title="Bills & Obligations" subtitle="Manage recurring and one-time payments." />

      {/* Summary Cards */}
      <div className="grid grid-cols-2 gap-3">
        <Card className="bg-gradient-to-br from-card to-secondary/20">
          <CardContent className="pt-4">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase">Unpaid Bills</p>
            <p className="text-lg font-bold text-foreground mt-2">{unpaidBills.length}</p>
          </CardContent>
        </Card>
        <Card className="bg-gradient-to-br from-red-950/20 to-red-900/10 border-red-500/30">
          <CardContent className="pt-4">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase">Total Due</p>
            <p className="text-lg font-bold text-red-500 mt-2">{formatCurrency(totalUnpaid)}</p>
          </CardContent>
        </Card>
      </div>

      {/* Search & Filters */}
      <div className="space-y-3">
        <div className="relative">
          <Input
            type="text"
            placeholder="Search bills..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-10"
          />
        </div>

        <div className="flex gap-2 flex-wrap">
          {(['all', 'unpaid', 'paid'] as const).map(status => (
            <button
              key={status}
              onClick={() => setFilterStatus(status)}
              className={cn(
                'px-3 py-1.5 rounded-full text-xs font-semibold uppercase transition-all',
                filterStatus === status
                  ? 'bg-foreground text-background'
                  : 'bg-secondary text-muted-foreground hover:bg-secondary/80'
              )}
            >
              {status.charAt(0).toUpperCase() + status.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {/* Add/Edit Form */}
      <AnimatePresence>
        {isAddingBill && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="bg-secondary/50 border border-border/50 rounded-3xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-sm">{editingId ? 'Edit Bill' : 'Add New Bill'}</h3>
              <button
                onClick={handleCancel}
                className="p-2 hover:bg-secondary rounded-full transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="text-xs font-semibold text-muted-foreground uppercase">Bill Title</label>
              <Input
                placeholder="e.g., Netflix Subscription"
                value={formData.title}
                onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                className="mt-2"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-muted-foreground uppercase">Amount</label>
                <AmountInput
                  value={formData.amount ? formData.amount.toString() : ''}
                  onChange={(val) => setFormData({ ...formData, amount: parseFloat(val) || 0 })}
                  placeholder="0"
                  className="mt-2"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-muted-foreground uppercase">Due Date</label>
                <DatePicker value={formData.dueDate} onChange={(d) => setFormData({ ...formData, dueDate: d })} className="mt-2" />
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-muted-foreground uppercase">Category</label>
              <CategorySelect
                type="bill"
                value={formData.category}
                onChange={(val) => setFormData({ ...formData, category: val })}
                placeholder="Select Category"
              />
            </div>

            <div className="flex items-center gap-3 bg-card/50 p-3 rounded-2xl border border-border/50">
              <input
                type="checkbox"
                checked={formData.isRecurring}
                onChange={(e) => setFormData({ ...formData, isRecurring: e.target.checked })}
                id="recurring"
                className="w-4 h-4 rounded cursor-pointer"
              />
              <label htmlFor="recurring" className="text-xs font-medium text-foreground cursor-pointer">
                This is a recurring bill
              </label>
            </div>

            <div className="flex gap-2 pt-2">
              <Button onClick={handleSave} className="flex-1">Save Bill</Button>
              <Button variant="outline" onClick={handleCancel} className="flex-1">Cancel</Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bills List */}
      <div className="space-y-3">
        {filteredBills.length > 0 ? (
          filteredBills.map((bill) => (
            <motion.div
              key={bill.id}
              layout
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className={cn(
                'p-4 rounded-2xl border transition-all group',
                bill.isPaid
                  ? 'bg-emerald-950/20 border-emerald-500/30'
                  : 'bg-card border-border/50 hover:border-primary/30'
              )}
            >
              <div className="flex items-start justify-between">
                <div className="flex items-start gap-3 flex-1">
                  <div className="text-2xl">{getCategoryIcon(bill.category)}</div>
                  <div className="flex-1 min-w-0">
                    <p className={cn(
                      'text-sm font-bold truncate',
                      bill.isPaid && 'line-through text-muted-foreground'
                    )}>
                      {bill.title}
                    </p>
                    <div className="flex items-center gap-2 mt-1">
                      <span className="text-xs text-muted-foreground">{bill.category}</span>
                      {bill.isRecurring && (
                        <span className="text-[9px] font-semibold px-2 py-0.5 rounded-full bg-primary/10 text-primary">
                          Recurring
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 text-xs text-muted-foreground mt-1">
                      <Calendar className="w-3 h-3" />
                      {new Date(bill.dueDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                    </div>
                  </div>
                </div>

                <div className="flex flex-col items-end gap-2">
                  <p className={cn(
                    'text-sm font-bold',
                    bill.isPaid ? 'text-emerald-500' : 'text-foreground'
                  )}>
                    {formatCurrency(bill.amount)}
                  </p>

                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button
                      onClick={() => handleTogglePaid(bill)}
                      className={cn(
                        'p-2 rounded-lg transition-colors',
                        bill.isPaid
                          ? 'text-emerald-500 bg-emerald-500/10 hover:bg-emerald-500/20'
                          : 'text-muted-foreground hover:bg-secondary'
                      )}
                      title={bill.isPaid ? 'Mark as unpaid' : 'Mark as paid'}
                    >
                      <CheckCircle2 className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleEdit(bill)}
                      className="p-2 rounded-lg text-muted-foreground hover:bg-secondary transition-colors"
                      title="Edit bill"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleDelete(bill.id)}
                      className="p-2 rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors"
                      title="Delete bill"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          ))
        ) : (
          <div className="text-center py-10 bg-secondary/20 rounded-3xl border border-dashed border-border/50">
            <AlertCircle className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
            <p className="text-xs font-bold text-muted-foreground">No bills found</p>
            <p className="text-[10px] text-muted-foreground/75 mt-1">Add your first bill or adjust filters</p>
          </div>
        )}
      </div>

      {/* Add Bill Button */}
      {!isAddingBill && (
        <Button onClick={() => setIsAddingBill(true)} size="pill" className="w-full">
          <Plus className="w-4 h-4" /> Add New Bill
        </Button>
      )}

      <AnimatePresence>
        {payingBill && (
          <>
            <motion.button
              type="button"
              aria-label="Close bill payment"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="fixed inset-0 z-[9000] bg-black/60"
              onClick={() => !paymentBusy && setPayingBill(null)}
            />
            <motion.section
              role="dialog"
              aria-modal="true"
              aria-labelledby="bill-payment-title"
              initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}
              className="fixed inset-x-0 bottom-0 z-[9001] rounded-t-3xl bg-card p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl sm:left-1/2 sm:max-w-md sm:-translate-x-1/2"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h2 id="bill-payment-title" className="text-lg font-bold">Pay {payingBill.title}</h2>
                  <p className="mt-1 text-xs text-muted-foreground">{formatCurrency(payingBill.amount)} will appear in Transactions and reduce the selected account.</p>
                </div>
                <button type="button" aria-label="Close" onClick={() => setPayingBill(null)} className="flex h-10 w-10 items-center justify-center rounded-full bg-secondary"><X className="h-4 w-4" /></button>
              </div>
              <div className="mt-5">
                <p className="mb-2 text-xs font-semibold uppercase text-muted-foreground">Paid from</p>
                <AccountSelect value={paymentAccountId} onChange={setPaymentAccountId} placeholder="Choose account" />
              </div>
              <Button onClick={() => void confirmBillPayment()} disabled={paymentBusy || !paymentAccountId} className="mt-5 h-12 w-full">
                {paymentBusy ? 'Recording payment…' : 'Pay and record transaction'}
              </Button>
            </motion.section>
          </>
        )}
      </AnimatePresence>

      <ConfirmDialog
        isOpen={deleteConfirm.open}
        title="Delete Bill?"
        message={`Are you sure you want to delete "${deleteConfirm.title}"? You can undo this action.`}
        confirmLabel="Delete"
        cancelLabel="Cancel"
        variant="danger"
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteConfirm({ open: false })}
      />
    </div>
  )
}
