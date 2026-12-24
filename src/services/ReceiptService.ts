/**
 * ReceiptService
 *
 * Receipt photos live on the transaction they prove (`receiptImage`, a
 * compressed data URL). This service lists, attaches, removes, downloads and
 * bulk-exports them, so the gallery is a real vault and not a read-only view.
 */
import { db, type Transaction } from '@/db/schema'
import { csvRow } from '@/lib/csv'
import { compressImageToBase64 } from '@/lib/receipt-utils'

export type ReceiptTransaction = Transaction & { receiptImage: string }

export const hasReceipt = (tx: Transaction): tx is ReceiptTransaction => Boolean(tx.receiptImage)

/** Approximate bytes of a base64 data URL. */
export function dataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',')
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl
  return Math.floor((b64.length * 3) / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0)
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [meta, b64] = dataUrl.split(',')
  const mime = /data:([^;]+)/.exec(meta)?.[1] ?? 'image/jpeg'
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: mime })
}

const extensionFor = (dataUrl: string) => {
  const mime = /data:image\/([a-z0-9+.-]+)/i.exec(dataUrl)?.[1]?.toLowerCase() ?? 'jpeg'
  return mime === 'jpeg' ? 'jpg' : mime.split('+')[0]
}

const safeName = (value: string) => value.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'receipt'

export function receiptFilename(tx: ReceiptTransaction): string {
  return `${tx.date}_${safeName(tx.description || tx.category)}_${Math.round(tx.amount)}.${extensionFor(tx.receiptImage)}`
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
}

export class ReceiptService {
  static async attach(transactionId: string, file: File): Promise<void> {
    if (!file.type.startsWith('image/')) throw new Error('Choose a photo or image file.')
    const tx = await db.transactions.get(transactionId)
    if (!tx) throw new Error('That transaction no longer exists.')
    const receiptImage = await compressImageToBase64(file)
    await db.transactions.update(transactionId, { receiptImage })
  }

  /** Returns the removed image so the caller can offer Undo. */
  static async remove(transactionId: string): Promise<string | undefined> {
    const tx = await db.transactions.get(transactionId)
    if (!tx?.receiptImage) return undefined
    await db.transactions.update(transactionId, { receiptImage: undefined })
    return tx.receiptImage
  }

  static async restore(transactionId: string, receiptImage: string): Promise<void> {
    await db.transactions.update(transactionId, { receiptImage })
  }

  static download(tx: ReceiptTransaction): void {
    triggerDownload(dataUrlToBlob(tx.receiptImage), receiptFilename(tx))
  }

  /** Every receipt in one .zip, with an index.csv describing each file. */
  static async exportZip(transactions: ReceiptTransaction[]): Promise<number> {
    if (transactions.length === 0) throw new Error('There are no receipts to export.')
    const { default: JSZip } = await import('jszip')
    const zip = new JSZip()
    const folder = zip.folder('receipts')!
    const used = new Set<string>()
    const rows: string[] = [csvRow(['File', 'Date', 'Description', 'Category', 'Amount', 'Type'])]
    for (const tx of transactions) {
      let name = receiptFilename(tx)
      for (let n = 2; used.has(name); n += 1) name = name.replace(/(\.[a-z0-9]+)$/i, `_${n}$1`)
      used.add(name)
      folder.file(name, dataUrlToBlob(tx.receiptImage))
      rows.push(csvRow([name, tx.date, tx.description, tx.category, tx.amount, tx.type]))
    }
    zip.file('index.csv', `\uFEFF${rows.join('\r\n')}`)
    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' })
    triggerDownload(blob, `pennyflow-receipts-${new Date().toISOString().slice(0, 10)}.zip`)
    return transactions.length
  }
}
