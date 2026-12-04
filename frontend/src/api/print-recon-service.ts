import { listRows, saveRows } from '@/data/local-store'
import { loadReconState, resetReconState, saveReconState } from '@/data/print-recon-store'
import type { EntryRow } from '@/data/types'
import * as recon from '@/domain/print-recon'
import type { OpResult, ReconOrder, ReconState } from '@/domain/print-recon'

// 打印核销服务：核销单增查、打印派发、设备确认、中断补证、贴标办理，并把贴标结果同步到样品登记。

function now(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function cloneState(): ReconState {
  return JSON.parse(JSON.stringify(loadReconState())) as ReconState
}

/** 把核销单里的贴标进度回写到样品登记的「贴标状态」列 */
function syncSpecimens(state: ReconState): void {
  const rows = listRows('specimen')
  if (!rows.length) return
  let changed = false
  const next = rows.map((row) => {
    const code = String(row['样品编号'] ?? '')
    if (!code) return row
    const progress = recon.specimenProgress(state, code)
    if (progress.total === 0) return row
    const labelState = recon.labelStateOf(progress)
    if (row['贴标状态'] === labelState) return row
    changed = true
    return { ...row, 贴标状态: labelState }
  })
  if (changed) saveRows('specimen', next)
}

function commit(state: ReconState, result: OpResult): OpResult {
  if (result.ok) {
    saveReconState(state)
    syncSpecimens(state)
  }
  return result
}

function mutate(orderNo: string, fn: (order: ReconOrder) => OpResult): OpResult {
  const state = cloneState()
  const order = recon.findOrder(state, orderNo)
  if (!order) {
    return { ok: false, message: `没有找到核销单 ${orderNo}` }
  }
  return commit(state, fn(order))
}

export function listReconOrders(): ReconOrder[] {
  return loadReconState().orders
}

export function getReconOrder(orderNo: string): ReconOrder | undefined {
  return recon.findOrder(loadReconState(), orderNo)
}

export function createReconOrder(
  lines: Array<{ specimen: string; count: number }>,
  operator: string,
  title = '',
): OpResult & { orderNo?: string } {
  const known = new Set(listRows('specimen').map((row) => String(row['样品编号'] ?? '')))
  for (const line of lines) {
    const code = line.specimen.trim()
    if (code && !known.has(code)) {
      return { ok: false, message: `样品 ${code} 不在样品登记里，请先在样品登记中登记` }
    }
  }
  const state = cloneState()
  const result = recon.createOrder(state, lines, operator, now(), title)
  if (result.ok) {
    saveReconState(state)
    markSpecimensUnlabeled(lines.map((line) => line.specimen.trim()))
    syncSpecimens(state)
  }
  return result
}

function markSpecimensUnlabeled(codes: string[]): void {
  const rows = listRows('specimen')
  let changed = false
  const next = rows.map((row) => {
    if (codes.includes(String(row['样品编号'] ?? '')) && !row['贴标状态']) {
      changed = true
      return { ...row, 贴标状态: '未贴标' }
    }
    return row
  })
  if (changed) saveRows('specimen', next)
}

export function dispatchPrint(orderNo: string, operator: string): OpResult {
  return mutate(orderNo, (order) => recon.dispatch(order, operator, now()))
}

export function confirmByDevice(orderNo: string, attemptNo: number, copyIds: string[], actor: string): OpResult {
  return mutate(orderNo, (order) => recon.confirmByDevice(order, attemptNo, copyIds, actor, now()))
}

/** 模拟卡纸：首张已出纸但保存打印结果前页面断开，交付结果不入帐，批次登记为已中断 */
export function simulateJam(orderNo: string): OpResult {
  const state = cloneState()
  const order = recon.findOrder(state, orderNo)
  if (!order) {
    return { ok: false, message: `没有找到核销单 ${orderNo}` }
  }
  const attempt = recon.activeAttempt(order)
  if (!attempt) {
    return { ok: false, message: '当前没有进行中的打印批次，请先派发打印' }
  }
  const firstOut = attempt.dispatchedCopyIds.find((copyId) => !recon.findCopy(order, copyId)?.delivery)
  const note = firstOut
    ? `卡纸中断：${firstOut} 已出纸，保存打印结果前页面断开，交付结果未入帐`
    : '卡纸中断：交付结果未入帐'
  return commit(state, recon.interruptAttempt(order, attempt.attemptNo, note))
}

export function backfillDelivered(orderNo: string, copyId: string, actor: string): OpResult {
  return mutate(orderNo, (order) => recon.backfillDelivered(order, copyId, actor, now()))
}

export function applyLabel(orderNo: string, copyId: string, actor: string): OpResult {
  const current = getReconOrder(orderNo)
  const copy = current ? recon.findCopy(current, copyId) : undefined
  if (!copy) {
    return { ok: false, message: `没有找到标签 ${copyId}` }
  }
  return mutate(orderNo, (order) => recon.applyLabel(order, copyId, copy.specimen, actor, now()))
}

const DEMO_TITLE = '卡纸中断演示（S1×2 + S2×1）'

function ensureSpecimen(code: string, type: string): void {
  const rows = listRows('specimen')
  if (rows.some((row) => row['样品编号'] === code)) return
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    status: '待确认',
    pending: true,
    abnormal: false,
    样品编号: code,
    样品类型: type,
    采集深度: '演示',
    采集重量: '演示',
    负责人: '采样员',
    附注: '打印核销演示样品',
    贴标状态: '未贴标',
  }
  saveRows('specimen', [...rows, entry])
}

/** 载入演示核销单：S1 两张、S2 一张，首批三张一次派发，随后可模拟卡纸续打 */
export function seedDemoOrder(): OpResult & { orderNo?: string } {
  ensureSpecimen('S1', '演示岩样')
  ensureSpecimen('S2', '演示土壤样')
  const existing = loadReconState().orders.find(
    (order) => order.title === DEMO_TITLE && recon.summarize(order).status !== '已核销',
  )
  if (existing) {
    return { ok: true, message: `演示核销单 ${existing.orderNo} 还在跟进中，直接打开`, orderNo: existing.orderNo }
  }
  const created = createReconOrder(
    [
      { specimen: 'S1', count: 2 },
      { specimen: 'S2', count: 1 },
    ],
    '采样员',
    DEMO_TITLE,
  )
  if (!created.ok || !created.orderNo) return created
  const dispatched = dispatchPrint(created.orderNo, '打印员')
  if (!dispatched.ok) return dispatched
  return {
    ok: true,
    message: `演示核销单 ${created.orderNo} 已就绪：S1 两张、S2 一张，第 1 批三张已派发，可模拟卡纸`,
    orderNo: created.orderNo,
  }
}

export function resetRecon(): OpResult {
  resetReconState()
  const rows = listRows('specimen')
  const next = rows.map((row) => (row['贴标状态'] ? { ...row, 贴标状态: '未贴标' } : row))
  saveRows('specimen', next)
  return { ok: true, message: '打印核销数据已清空，样品贴标状态已复位' }
}

export function specimenLabelStates(): Record<string, string> {
  const map: Record<string, string> = {}
  for (const row of listRows('specimen')) {
    const code = String(row['样品编号'] ?? '')
    if (code) map[code] = String(row['贴标状态'] ?? '') || '未贴标'
  }
  return map
}

export function specimenOptions(): Array<{ code: string; labelState: string }> {
  return listRows('specimen')
    .map((row) => ({
      code: String(row['样品编号'] ?? ''),
      labelState: String(row['贴标状态'] ?? '') || '未贴标',
    }))
    .filter((item) => item.code !== '')
}
