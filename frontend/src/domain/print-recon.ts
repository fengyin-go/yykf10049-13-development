// 打印核销单领域逻辑：批量补印、逐张核销、交付确认与贴标办理。
// 本文件刻意不引用 @/ 别名，保持自包含，方便独立编译做场景校验。

/** 交付确认方式：设备实时确认 / 打印端事后补记 / 贴标人持实物贴标时补证 */
export type ConfirmChannel = '设备确认' | '打印端补记' | '实物贴标'

export interface DeliveryRecord {
  channel: ConfirmChannel
  actor: string
  at: string
  /** 出纸所属打印批次（第几次派发），补证也归到实际出纸的那一批 */
  attemptNo: number
}

export type CopyStatus = '待打印' | '已交付' | '已贴标'

/** 一张实物标签的全生命周期 */
export interface LabelCopy {
  copyId: string
  specimen: string
  seq: number
  status: CopyStatus
  delivery: DeliveryRecord | null
  labeledBy: string
  labeledAt: string
}

export interface ReconLine {
  lineId: string
  specimen: string
  copies: LabelCopy[]
}

export type AttemptStatus = '进行中' | '已完成' | '已中断'

/** 一次打印派发（首批或补打批） */
export interface PrintAttempt {
  attemptNo: number
  operator: string
  at: string
  dispatchedCopyIds: string[]
  status: AttemptStatus
  note: string
}

export interface ReconOrder {
  orderNo: string
  title: string
  createdBy: string
  createdAt: string
  lines: ReconLine[]
  attempts: PrintAttempt[]
}

export interface ReconState {
  orders: ReconOrder[]
}

export interface OpResult {
  ok: boolean
  message: string
}

export function emptyState(): ReconState {
  return { orders: [] }
}

export function nextOrderNo(state: ReconState): string {
  const used = state.orders.map((order) => Number(order.orderNo.replace(/\D/g, '')) || 0)
  return `PR-${String(Math.max(0, ...used) + 1).padStart(4, '0')}`
}

export function findOrder(state: ReconState, orderNo: string): ReconOrder | undefined {
  return state.orders.find((order) => order.orderNo === orderNo)
}

export function allCopies(order: ReconOrder): LabelCopy[] {
  return order.lines.flatMap((line) => line.copies)
}

export function findCopy(order: ReconOrder, copyId: string): LabelCopy | undefined {
  return allCopies(order).find((copy) => copy.copyId === copyId)
}

/** 尚未证实交付的份数：补打只处理这些 */
export function outstandingCopies(order: ReconOrder): LabelCopy[] {
  return allCopies(order).filter((copy) => copy.status === '待打印')
}

export function activeAttempt(order: ReconOrder): PrintAttempt | undefined {
  return order.attempts.find((attempt) => attempt.status === '进行中')
}

/** 这张标签实际归哪一次派发（补证时用来把交付记到出纸的那一批） */
export function attemptOfCopy(order: ReconOrder, copyId: string): PrintAttempt | undefined {
  const hits = order.attempts.filter((attempt) => attempt.dispatchedCopyIds.includes(copyId))
  return hits[hits.length - 1]
}

/** 新建核销单：多选不同样品标签，一次提交，之后逐条跟进交付 */
export function createOrder(
  state: ReconState,
  lines: Array<{ specimen: string; count: number }>,
  operator: string,
  now: string,
  title = '',
): OpResult & { orderNo?: string } {
  const cleaned = lines
    .map((line) => ({ specimen: line.specimen.trim(), count: Math.floor(line.count) }))
    .filter((line) => line.specimen !== '' || line.count > 0)
  if (cleaned.length === 0) {
    return { ok: false, message: '请至少勾选一条待补的样品标签' }
  }
  const seen = new Set<string>()
  for (const line of cleaned) {
    if (!line.specimen) {
      return { ok: false, message: '存在没有填写样品编号的条目' }
    }
    if (!Number.isFinite(line.count) || line.count < 1) {
      return { ok: false, message: `样品 ${line.specimen} 的份数至少为 1` }
    }
    if (seen.has(line.specimen)) {
      return { ok: false, message: `样品 ${line.specimen} 重复选择，请合并成一条再提交` }
    }
    seen.add(line.specimen)
  }
  const orderNo = nextOrderNo(state)
  const order: ReconOrder = {
    orderNo,
    title: title || `${cleaned.map((line) => `${line.specimen}×${line.count}`).join('、')} 补印`,
    createdBy: operator || '未留名',
    createdAt: now,
    lines: cleaned.map((line, index) => ({
      lineId: `${orderNo}-L${index + 1}`,
      specimen: line.specimen,
      copies: Array.from({ length: line.count }, (_, i) => ({
        copyId: `${orderNo}-${line.specimen}-${i + 1}`,
        specimen: line.specimen,
        seq: i + 1,
        status: '待打印' as CopyStatus,
        delivery: null,
        labeledBy: '',
        labeledAt: '',
      })),
    })),
    attempts: [],
  }
  state.orders.push(order)
  return { ok: true, message: `核销单 ${orderNo} 已登记，共 ${allCopies(order).length} 张待打印`, orderNo }
}

/** 派发打印：只派发尚未证实交付的份数，上一批未结束时不得再派 */
export function dispatch(
  order: ReconOrder,
  operator: string,
  now: string,
): OpResult & { attemptNo?: number; dispatched?: string[] } {
  if (activeAttempt(order)) {
    return { ok: false, message: '上一批打印还未结束，请先完成设备确认或登记中断' }
  }
  const targets = outstandingCopies(order)
  if (targets.length === 0) {
    return { ok: false, message: '没有尚未证实交付的份数，无需补打' }
  }
  const attemptNo = order.attempts.length + 1
  const dispatched = targets.map((copy) => copy.copyId)
  order.attempts.push({
    attemptNo,
    operator: operator || '未留名',
    at: now,
    dispatchedCopyIds: dispatched,
    status: '进行中',
    note: '',
  })
  return {
    ok: true,
    message: `第 ${attemptNo} 批已派发 ${dispatched.length} 张（仅含尚未证实交付的份数）`,
    attemptNo,
    dispatched,
  }
}

/** 设备逐张确认交付：一次批量请求里每张标签都要核对实际是否交付 */
export function confirmByDevice(
  order: ReconOrder,
  attemptNo: number,
  copyIds: string[],
  actor: string,
  now: string,
): OpResult {
  const attempt = order.attempts.find((item) => item.attemptNo === attemptNo)
  if (!attempt) {
    return { ok: false, message: `没有找到第 ${attemptNo} 批打印` }
  }
  if (attempt.status !== '进行中') {
    return { ok: false, message: `第 ${attemptNo} 批已${attempt.status}，不能再登记设备确认` }
  }
  for (const copyId of copyIds) {
    if (!attempt.dispatchedCopyIds.includes(copyId)) {
      return { ok: false, message: `${copyId} 不在第 ${attemptNo} 批派发清单里，不能据本批确认` }
    }
    const copy = findCopy(order, copyId)
    if (!copy) {
      return { ok: false, message: `没有找到标签 ${copyId}` }
    }
    if (copy.delivery) {
      return {
        ok: false,
        message: `${copyId} 已由「${copy.delivery.channel}」先确认（确认人：${copy.delivery.actor}），不能重复核对`,
      }
    }
  }
  for (const copyId of copyIds) {
    const copy = findCopy(order, copyId)
    if (!copy) continue
    copy.status = '已交付'
    copy.delivery = { channel: '设备确认', actor: actor || '未留名', at: now, attemptNo }
  }
  if (attempt.dispatchedCopyIds.every((copyId) => findCopy(order, copyId)?.delivery)) {
    attempt.status = '已完成'
    attempt.note = attempt.note || '设备逐张确认交付'
  }
  return { ok: true, message: `设备确认 ${copyIds.length} 张已出纸` }
}

/** 登记打印中断（卡纸等）：未确认的份数保持待打印，等补证或补打 */
export function interruptAttempt(order: ReconOrder, attemptNo: number, note: string): OpResult {
  const attempt = order.attempts.find((item) => item.attemptNo === attemptNo)
  if (!attempt) {
    return { ok: false, message: `没有找到第 ${attemptNo} 批打印` }
  }
  if (attempt.status !== '进行中') {
    return { ok: false, message: `第 ${attemptNo} 批已${attempt.status}，不能重复中断` }
  }
  attempt.status = '已中断'
  attempt.note = note || '打印中断'
  const left = attempt.dispatchedCopyIds.filter((copyId) => !findCopy(order, copyId)?.delivery)
  return { ok: true, message: `第 ${attemptNo} 批已登记中断，${left.length} 张仍未证实交付` }
}

/** 打印端补记：中断重开后，由打印员补证某张已经出纸；已被确认的会拒掉并说明谁先确认 */
export function backfillDelivered(order: ReconOrder, copyId: string, actor: string, now: string): OpResult {
  const copy = findCopy(order, copyId)
  if (!copy) {
    return { ok: false, message: `没有找到标签 ${copyId}` }
  }
  if (copy.delivery) {
    return {
      ok: false,
      message: `${copyId} 已由「${copy.delivery.channel}」先确认（确认人：${copy.delivery.actor}，${copy.delivery.at}），无需补记`,
    }
  }
  const attempt = attemptOfCopy(order, copyId)
  copy.status = '已交付'
  copy.delivery = { channel: '打印端补记', actor: actor || '未留名', at: now, attemptNo: attempt?.attemptNo ?? 0 }
  return { ok: true, message: `${copyId} 已由打印端补记出纸，归入第 ${copy.delivery.attemptNo} 批` }
}

/** 贴标办理：样品登记领取实物标签贴到指定样品；实物在手即补证交付；一张实物标签只能贴一次 */
export function applyLabel(
  order: ReconOrder,
  copyId: string,
  specimen: string,
  actor: string,
  now: string,
): OpResult {
  const copy = findCopy(order, copyId)
  if (!copy) {
    return { ok: false, message: `没有找到标签 ${copyId}` }
  }
  if (copy.specimen !== specimen) {
    return {
      ok: false,
      message: `${copyId} 是样品 ${copy.specimen} 的实物标签，其他样品不能据同一交付记录贴标`,
    }
  }
  if (copy.status === '已贴标') {
    return {
      ok: false,
      message: `${copyId} 已贴到 ${copy.specimen}（贴标人：${copy.labeledBy}，${copy.labeledAt}），同一张实物标签不能重复贴标`,
    }
  }
  if (!copy.delivery) {
    // 贴标人带着实物标签来办理：实物在手即证明已出纸，补证交付并归到出纸批次
    const attempt = attemptOfCopy(order, copyId)
    copy.delivery = { channel: '实物贴标', actor: actor || '未留名', at: now, attemptNo: attempt?.attemptNo ?? 0 }
  }
  copy.status = '已贴标'
  copy.labeledBy = actor || '未留名'
  copy.labeledAt = now
  return { ok: true, message: `${copyId} 已贴到 ${specimen}（贴标人：${copy.labeledBy}）` }
}

export interface OrderSummary {
  total: number
  /** 已证实交付（含已贴标） */
  delivered: number
  /** 欠打：尚未证实交付 */
  owed: number
  labeled: number
  /** 待办：还没贴标的份数（欠打 + 已交付未贴标） */
  todo: number
  status: string
}

export function summarize(order: ReconOrder): OrderSummary {
  const copies = allCopies(order)
  const total = copies.length
  const labeled = copies.filter((copy) => copy.status === '已贴标').length
  const owed = copies.filter((copy) => copy.status === '待打印').length
  let status: string
  if (total > 0 && labeled === total) {
    status = '已核销'
  } else if (order.attempts.length === 0) {
    status = '待打印'
  } else if (owed > 0) {
    status = order.attempts.some((attempt) => attempt.status === '已中断') ? '待补打' : '打印中'
  } else {
    status = '待贴标'
  }
  return { total, delivered: total - owed, owed, labeled, todo: total - labeled, status }
}

export interface DeliveryView {
  copyId: string
  specimen: string
  seq: number
  channel: ConfirmChannel
  actor: string
  at: string
}

/** 按出纸批次归集的交付记录：旧批与补打批各自可查 */
export function deliveriesByAttempt(order: ReconOrder): Array<{ attemptNo: number; records: DeliveryView[] }> {
  const groups = new Map<number, DeliveryView[]>()
  for (const copy of allCopies(order)) {
    if (!copy.delivery) continue
    const list = groups.get(copy.delivery.attemptNo) ?? []
    list.push({
      copyId: copy.copyId,
      specimen: copy.specimen,
      seq: copy.seq,
      channel: copy.delivery.channel,
      actor: copy.delivery.actor,
      at: copy.delivery.at,
    })
    groups.set(copy.delivery.attemptNo, list)
  }
  return [...groups.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([attemptNo, records]) => ({ attemptNo, records }))
}

/** 某样品在所有核销单里的贴标进度，用来同步样品登记的贴标状态 */
export function specimenProgress(state: ReconState, specimen: string): { labeled: number; total: number } {
  let labeled = 0
  let total = 0
  for (const order of state.orders) {
    for (const line of order.lines) {
      if (line.specimen !== specimen) continue
      total += line.copies.length
      labeled += line.copies.filter((copy) => copy.status === '已贴标').length
    }
  }
  return { labeled, total }
}

export function labelStateOf(progress: { labeled: number; total: number }): string {
  if (progress.total === 0 || progress.labeled === 0) return '未贴标'
  if (progress.labeled === progress.total) return '已贴标'
  return '部分贴标'
}
