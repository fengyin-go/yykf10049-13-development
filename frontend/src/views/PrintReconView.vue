<template>
  <section class="page" data-module="print-recon">
    <header class="page-head">
      <div>
        <h2>打印核销</h2>
        <p class="page-desc">
          多选待补的样品标签一次提交生成核销单，打印按批次派发、逐张核对交付；卡纸中断后可由打印端补记或贴标人持实物补证，贴标结果同步样品登记与原批次待办。
        </p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">新建核销单</button>
        <button class="btn" data-testid="seed-demo" type="button" @click="seedDemo">载入卡纸演示单</button>
        <button class="btn ghost" data-testid="reset-recon" type="button" @click="resetAll">重置核销数据</button>
      </div>
    </header>

    <div class="stat-row">
      <article class="stat-card">
        <span class="stat-label">核销单数</span>
        <strong class="stat-value">{{ orders.length }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">欠打份数</span>
        <strong class="stat-value">{{ totals.owed }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">待贴标份数</span>
        <strong class="stat-value">{{ totals.unlabeled }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">已核销单数</span>
        <strong class="stat-value">{{ totals.closed }}</strong>
      </article>
    </div>

    <div class="table-scroll">
      <table class="data-table">
        <thead>
          <tr>
            <th>核销单号</th>
            <th>样品条目</th>
            <th>总份数</th>
            <th>已交付</th>
            <th>欠打</th>
            <th>已贴标</th>
            <th>待办</th>
            <th>状态</th>
            <th>创建人</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in orderRows" :key="row.order.orderNo" :data-testid="`order-${row.order.orderNo}`">
            <td>{{ row.order.orderNo }}</td>
            <td>{{ row.linesText }}</td>
            <td>{{ row.summary.total }}</td>
            <td>{{ row.summary.delivered }}</td>
            <td>{{ row.summary.owed }}</td>
            <td>{{ row.summary.labeled }}</td>
            <td>{{ row.summary.todo }}</td>
            <td>{{ row.summary.status }}</td>
            <td>{{ row.order.createdBy }}</td>
            <td class="row-actions">
              <button class="link" type="button" :data-testid="`open-${row.order.orderNo}`" @click="toggle(row.order.orderNo)">
                {{ selectedNo === row.order.orderNo ? '收起' : '打开' }}
              </button>
            </td>
          </tr>
          <tr v-if="!orderRows.length">
            <td colspan="10" class="empty-state">暂无核销单，可新建核销单或载入卡纸演示单</td>
          </tr>
        </tbody>
      </table>
    </div>

    <section v-if="selected" class="recon-detail" data-testid="order-detail">
      <header class="page-head">
        <div>
          <h3>{{ selected.orderNo }}　{{ selected.title }}</h3>
          <p class="page-desc">
            创建于 {{ selected.createdAt }}（{{ selected.createdBy }}）｜状态：{{ selectedSummary.status }}｜
            待办 {{ selectedSummary.todo }} 张（欠打 {{ selectedSummary.owed }}、已交付待贴标 {{ selectedSummary.delivered - selectedSummary.labeled }}）
          </p>
        </div>
        <div class="page-actions">
          <label class="actor-field">
            打印端操作人
            <input v-model="printActor" data-testid="print-actor" />
          </label>
          <button class="btn primary" type="button" data-testid="dispatch" :disabled="!canDispatch" @click="doDispatch">
            派发打印（仅未确认份）
          </button>
        </div>
      </header>

      <h4>打印批次</h4>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>批次</th>
              <th>操作员</th>
              <th>派发时间</th>
              <th>派发张数</th>
              <th>已确认交付</th>
              <th>状态</th>
              <th>备注</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="attempt in selected.attempts" :key="attempt.attemptNo" :data-testid="`attempt-${attempt.attemptNo}`">
              <td>第 {{ attempt.attemptNo }} 批</td>
              <td>{{ attempt.operator }}</td>
              <td>{{ attempt.at }}</td>
              <td>{{ attempt.dispatchedCopyIds.length }}</td>
              <td>{{ confirmedIn(attempt) }}</td>
              <td>{{ attempt.status }}</td>
              <td>{{ attempt.note || '—' }}</td>
              <td class="row-actions">
                <template v-if="attempt.status === '进行中'">
                  <button class="link" type="button" :data-testid="`confirm-all-${attempt.attemptNo}`" @click="confirmAll(attempt.attemptNo)">
                    设备确认全部交付
                  </button>
                  <button class="link" type="button" :data-testid="`jam-${attempt.attemptNo}`" @click="jam">
                    模拟卡纸（首张出纸，结果未保存）
                  </button>
                </template>
              </td>
            </tr>
            <tr v-if="!selected.attempts.length">
              <td colspan="8" class="empty-state">还没有派发打印</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h4>逐张核销</h4>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>标签张号</th>
              <th>样品</th>
              <th>第几张</th>
              <th>状态</th>
              <th>交付确认（方式／确认人／时间／批次）</th>
              <th>贴标（人／时间）</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="copy in copies" :key="copy.copyId" :data-testid="`copy-${copy.copyId}`">
              <td>{{ copy.copyId }}</td>
              <td>{{ copy.specimen }}</td>
              <td>第 {{ copy.seq }} 张</td>
              <td>{{ copy.status }}</td>
              <td>
                <span v-if="copy.delivery">
                  {{ copy.delivery.channel }}／{{ copy.delivery.actor }}／{{ copy.delivery.at }}／第 {{ copy.delivery.attemptNo }} 批
                </span>
                <span v-else>—</span>
              </td>
              <td>
                <span v-if="copy.labeledBy">{{ copy.labeledBy }}／{{ copy.labeledAt }}</span>
                <span v-else>—</span>
              </td>
              <td class="row-actions">
                <button
                  v-if="canDeviceConfirm(copy)"
                  class="link"
                  type="button"
                  :data-testid="`device-${copy.copyId}`"
                  @click="deviceConfirm(copy.copyId)"
                >
                  设备确认
                </button>
                <button
                  v-if="copy.status === '待打印'"
                  class="link"
                  type="button"
                  :data-testid="`backfill-${copy.copyId}`"
                  @click="backfill(copy.copyId)"
                >
                  打印端补记
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <h4>贴标办理（样品登记领取）</h4>
      <div class="page-actions">
        <label class="actor-field">
          贴标人
          <input v-model="labelActor" data-testid="label-actor" />
        </label>
      </div>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>样品编号</th>
              <th>贴标进度</th>
              <th>样品贴标状态</th>
              <th>可办理标签</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="line in selected.lines" :key="line.lineId" :data-testid="`line-${line.specimen}`">
              <td>{{ line.specimen }}</td>
              <td>{{ labeledOf(line) }}/{{ line.copies.length }}</td>
              <td>{{ specimenStates[line.specimen] ?? '未贴标' }}</td>
              <td class="row-actions">
                <template v-for="copy in line.copies" :key="copy.copyId">
                  <button
                    v-if="copy.status === '已交付'"
                    class="link"
                    type="button"
                    :data-testid="`label-${copy.copyId}`"
                    @click="label(copy.copyId)"
                  >
                    贴第 {{ copy.seq }} 张
                  </button>
                  <button
                    v-else-if="copy.status === '待打印'"
                    class="link"
                    type="button"
                    :data-testid="`label-${copy.copyId}`"
                    @click="label(copy.copyId)"
                  >
                    带实物贴第 {{ copy.seq }} 张（补证）
                  </button>
                  <span v-else class="done-text">第 {{ copy.seq }} 张已贴</span>
                </template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <h4>交付记录（按出纸批次核销）</h4>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>出纸批次</th>
              <th>标签张号</th>
              <th>样品</th>
              <th>确认方式</th>
              <th>确认人</th>
              <th>确认时间</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="group in deliveryGroups" :key="group.attemptNo">
              <tr v-for="(record, index) in group.records" :key="record.copyId">
                <td v-if="index === 0" :rowspan="group.records.length">第 {{ group.attemptNo }} 批（{{ group.records.length }} 张）</td>
                <td>{{ record.copyId }}</td>
                <td>{{ record.specimen }}</td>
                <td>{{ record.channel }}</td>
                <td>{{ record.actor }}</td>
                <td>{{ record.at }}</td>
              </tr>
            </template>
            <tr v-if="!deliveryGroups.length">
              <td colspan="6" class="empty-state">还没有交付记录</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="deliveryGroups.length" class="page-desc" data-testid="delivery-total">
        合计已交付 {{ selectedSummary.delivered }} 张：{{ deliveryGroups.map((g) => `第 ${g.attemptNo} 批 ${g.records.length} 张`).join(' ＋ ') }}
      </p>
    </section>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>新建打印核销单</h3>
        <label class="create-field">
          <span>经办人</span>
          <input v-model="createOperator" data-testid="create-operator" />
        </label>
        <p class="page-desc">勾选待补的样品标签并填写份数，一次提交后仍逐条跟进交付。</p>
        <div v-for="option in options" :key="option.code" class="pick-line">
          <label>
            <input
              type="checkbox"
              :checked="picked[option.code] !== undefined"
              :data-testid="`pick-${option.code}`"
              @change="togglePick(option.code)"
            />
            {{ option.code }}（当前贴标状态：{{ option.labelState }}）
          </label>
          <input
            v-if="picked[option.code] !== undefined"
            v-model.number="picked[option.code]"
            type="number"
            min="1"
            max="99"
            :data-testid="`count-${option.code}`"
          />
        </div>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit">提交核销单</button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ orders.length }} 张核销单</span>
      <span v-if="message" :class="messageOk ? 'ok-text' : 'error-text'" data-testid="recon-message">{{ message }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  applyLabel,
  backfillDelivered,
  confirmByDevice,
  createReconOrder,
  dispatchPrint,
  listReconOrders,
  resetRecon,
  seedDemoOrder,
  simulateJam,
  specimenLabelStates,
  specimenOptions,
} from '@/api/print-recon-service'
import {
  activeAttempt,
  allCopies,
  deliveriesByAttempt,
  findCopy,
  outstandingCopies,
  summarize,
} from '@/domain/print-recon'
import type { LabelCopy, OpResult, OrderSummary, PrintAttempt, ReconLine, ReconOrder } from '@/domain/print-recon'

const orders = ref<ReconOrder[]>([])
const selectedNo = ref('')
const message = ref('')
const messageOk = ref(true)
const printActor = ref('补打员')
const labelActor = ref('贴标人')
const createOperator = ref('采样员')
const showCreate = ref(false)
const picked = ref<Record<string, number>>({})
const options = ref<Array<{ code: string; labelState: string }>>([])
const specimenStates = ref<Record<string, string>>({})

const orderRows = computed(() =>
  orders.value.map((order) => ({
    order,
    summary: summarize(order),
    linesText: order.lines.map((line) => `${line.specimen}×${line.copies.length}`).join('、'),
  })),
)

const totals = computed(() => ({
  owed: orderRows.value.reduce((sum, row) => sum + row.summary.owed, 0),
  unlabeled: orderRows.value.reduce((sum, row) => sum + row.summary.delivered - row.summary.labeled, 0),
  closed: orderRows.value.filter((row) => row.summary.status === '已核销').length,
}))

const selected = computed(() => orders.value.find((order) => order.orderNo === selectedNo.value))
const EMPTY_SUMMARY: OrderSummary = { total: 0, delivered: 0, owed: 0, labeled: 0, todo: 0, status: '' }
const selectedSummary = computed(() => (selected.value ? summarize(selected.value) : EMPTY_SUMMARY))
const copies = computed(() => (selected.value ? allCopies(selected.value) : []))
const deliveryGroups = computed(() => (selected.value ? deliveriesByAttempt(selected.value) : []))
const canDispatch = computed(() => {
  if (!selected.value) return false
  return !activeAttempt(selected.value) && outstandingCopies(selected.value).length > 0
})

function reload() {
  orders.value = [...listReconOrders()]
  options.value = specimenOptions()
  specimenStates.value = specimenLabelStates()
}

function handle(result: OpResult & { orderNo?: string }) {
  message.value = result.message
  messageOk.value = result.ok
  reload()
  if (result.ok && result.orderNo) {
    selectedNo.value = result.orderNo
  }
}

function toggle(orderNo: string) {
  selectedNo.value = selectedNo.value === orderNo ? '' : orderNo
}

function openCreate() {
  picked.value = {}
  options.value = specimenOptions()
  showCreate.value = true
}

function togglePick(code: string) {
  const next = { ...picked.value }
  if (next[code] !== undefined) {
    delete next[code]
  } else {
    next[code] = 1
  }
  picked.value = next
}

function submitCreate() {
  const lines = Object.entries(picked.value).map(([specimen, count]) => ({ specimen, count }))
  handle(createReconOrder(lines, createOperator.value))
  if (messageOk.value) {
    showCreate.value = false
  }
}

function seedDemo() {
  handle(seedDemoOrder())
}

function resetAll() {
  if (!window.confirm('确定清空全部打印核销数据并复位样品贴标状态？')) return
  handle(resetRecon())
  selectedNo.value = ''
}

function doDispatch() {
  if (!selected.value) return
  handle(dispatchPrint(selected.value.orderNo, printActor.value))
}

function confirmAll(attemptNo: number) {
  if (!selected.value) return
  const attempt = selected.value.attempts.find((item) => item.attemptNo === attemptNo)
  if (!attempt) return
  const ids = attempt.dispatchedCopyIds.filter((copyId) => !findCopy(selected.value as ReconOrder, copyId)?.delivery)
  handle(confirmByDevice(selected.value.orderNo, attemptNo, ids, printActor.value))
}

function jam() {
  if (!selected.value) return
  handle(simulateJam(selected.value.orderNo))
}

function canDeviceConfirm(copy: LabelCopy): boolean {
  if (!selected.value || copy.status !== '待打印') return false
  const attempt = activeAttempt(selected.value)
  return !!attempt && attempt.dispatchedCopyIds.includes(copy.copyId)
}

function deviceConfirm(copyId: string) {
  if (!selected.value) return
  const attempt = activeAttempt(selected.value)
  if (!attempt) return
  handle(confirmByDevice(selected.value.orderNo, attempt.attemptNo, [copyId], printActor.value))
}

function backfill(copyId: string) {
  if (!selected.value) return
  handle(backfillDelivered(selected.value.orderNo, copyId, printActor.value))
}

function label(copyId: string) {
  if (!selected.value) return
  handle(applyLabel(selected.value.orderNo, copyId, labelActor.value))
}

function confirmedIn(attempt: PrintAttempt): number {
  if (!selected.value) return 0
  return attempt.dispatchedCopyIds.filter((copyId) => findCopy(selected.value as ReconOrder, copyId)?.delivery).length
}

function labeledOf(line: ReconLine): number {
  return line.copies.filter((copy) => copy.status === '已贴标').length
}

onMounted(reload)
</script>
