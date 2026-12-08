/**
 * Kiểm tra quyền Admin chỉnh chấm công — không ghi DB, không migration.
 * Run: npx vite-node scripts/verify-admin-attendance-adjust.mjs
 */
import { readFileSync } from 'node:fs'
import { webcrypto } from 'node:crypto'

function createStorage() {
  const store = new Map()
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
  }
}

globalThis.localStorage = createStorage()
globalThis.sessionStorage = createStorage()
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true })
}

function setUser(role, branch = 'all', employeeId = '') {
  sessionStorage.setItem('spa-manager-current-user', JSON.stringify({
    role,
    branch,
    employeeId,
    name: role,
  }))
}

const { CANONICAL_BRANCH_IDS } = await import('../src/constants/canonicalBranches.js')
const { ROLES } = await import('../src/constants/roles.js')
const { ATTENDANCE_STATUS } = await import('../src/constants/attendanceTypes.js')
const { employeeAttendanceWriteBlock } = await import('../src/utils/employeeWriteLock.js')
const {
  describeClosedPayrollAttendanceBlock,
  getAttendanceEditBlockReason,
} = await import('../src/utils/attendanceEditPolicy.js')
const { recomputeMonthlyPenalties } = await import('../src/utils/attendancePenalties.js')
const { computeEmployeePayrollRow } = await import('../src/utils/payrollEngine.js')
const { shouldAutoAbsentForEmployee } = await import('../src/utils/autoAbsentAttendance.js')
const { createAutoAbsentRecordsForDate } = await import('../src/utils/autoAbsentAttendanceService.js')
const { submitAttendanceEditRequest } = await import('../src/utils/attendanceEditRequestService.js')

let passed = 0
let failed = 0

function check(name, ok, detail = '') {
  if (ok) {
    passed += 1
    console.log(`  ✓ ${name}`)
  } else {
    failed += 1
    console.error(`  ✗ ${name}`)
    if (detail) console.error(`    ${detail}`)
  }
}

console.log('\n=== Admin attendance adjust (local, no write) ===\n')

check('8 chi nhánh chuẩn', CANONICAL_BRANCH_IDS.length === 8, CANONICAL_BRANCH_IDS.join(', '))

const cases = [
  {
    name: 'quên chấm — kỳ đang mở được bổ sung',
    block: describeClosedPayrollAttendanceBlock({}),
    expect: '',
  },
  {
    name: 'sai ngày trên kỳ đã duyệt — bị chặn',
    block: describeClosedPayrollAttendanceBlock({ approvedClose: true }),
    expect: /đã được duyệt/,
  },
  {
    name: 'sai giờ trên tháng đã chốt — bị chặn',
    block: describeClosedPayrollAttendanceBlock({ monthLocked: true }),
    expect: /đã chốt/,
  },
  {
    name: 'nghỉ không phép trên kỳ đã chuyển lương — bị chặn',
    block: describeClosedPayrollAttendanceBlock({ branchCloseStatus: 'DA_DUYET' }),
    expect: /thanh toán|chuyển lương/,
  },
  {
    name: 'kỳ đã đề xuất — bị chặn',
    block: describeClosedPayrollAttendanceBlock({ branchCloseStatus: 'DA_DE_XUAT' }),
    expect: /đề xuất/,
  },
]

for (const branchId of CANONICAL_BRANCH_IDS) {
  for (const item of cases) {
    const message = item.block
    const ok = item.expect === ''
      ? message === ''
      : item.expect.test(message)
    check(`${branchId}: ${item.name}`, ok, message)
  }
}

setUser(ROLES.ADMIN, 'all')
check(
  'Admin không bị chặn quyền sửa',
  getAttendanceEditBlockReason('soc-trang', '2026-12-01') === '',
)

setUser(ROLES.BRANCH_MANAGER, 'soc-trang')
check(
  'Quản lý giữ nguyên: không sửa chấm công đã ghi',
  /Chỉ Admin/.test(getAttendanceEditBlockReason('soc-trang', '2026-12-01')),
)

setUser(ROLES.EMPLOYEE, 'bac-lieu', 'emp-1')
check(
  'Nhân viên không được sửa chấm công đã ghi',
  /Chỉ Admin/.test(getAttendanceEditBlockReason('bac-lieu', '2026-12-01')),
)

for (const mode of ['update', 'delete', 'backfill', 'request']) {
  const message = employeeAttendanceWriteBlock({
    role: ROLES.EMPLOYEE,
    mode,
    recordDate: '2026-12-01',
    serverDate: '2026-12-08',
    targetEmployeeId: 'emp-1',
    actorEmployeeId: 'emp-1',
  })
  check(`Nhân viên bị chặn ${mode}`, /Không thể điểm danh lùi, sửa hoặc xóa/.test(message), message)
}

check(
  'Admin và Quản lý không bị khóa điểm danh hôm nay của nhân viên',
  employeeAttendanceWriteBlock({ role: ROLES.ADMIN, mode: 'backfill' }) === ''
    && employeeAttendanceWriteBlock({ role: ROLES.BRANCH_MANAGER, mode: 'update' }) === '',
)

const requestSrc = readFileSync(new URL('../src/utils/attendanceEditRequestService.js', import.meta.url), 'utf8')
const submitStart = requestSrc.slice(requestSrc.indexOf('export async function submitAttendanceEditRequest'))
check(
  'Không mở lại gửi yêu cầu chấm công',
  submitStart.startsWith('export async function submitAttendanceEditRequest')
    && /throw new Error\('Yêu cầu sửa chấm công đã ngừng áp dụng\.'\)/.test(submitStart.slice(0, 500)),
)

const serviceSrc = readFileSync(new URL('../src/utils/attendanceService.js', import.meta.url), 'utf8')
check('Không tạo trùng', /Không được tạo trùng/.test(serviceSrc))
check('Bổ sung không nhận ngày tương lai', /Không bổ sung chấm công cho ngày tương lai/.test(serviceSrc))
check('Vẫn ghi audit trước/sau', /insertAttendanceEditLogs/.test(serviceSrc))
check('Vẫn tính phạt bằng công thức hiện hành', /recomputeMonthlyPenalties/.test(serviceSrc))
check('Đổi nghỉ không phép sang đi làm dùng status hiện có', ATTENDANCE_STATUS.FULL_DAY_UNPERMITTED && ATTENDANCE_STATUS.ON_TIME)

const pageSrc = readFileSync(new URL('../src/pages/Attendance.jsx', import.meta.url), 'utf8')
const panelSrc = readFileSync(new URL('../src/components/attendance/AttendancePeriodReviewPanel.jsx', import.meta.url), 'utf8')
check('Nút Chỉnh sửa trên trang chấm công', pageSrc.includes('Chỉnh sửa') && panelSrc.includes('Chỉnh sửa'))
check('Nút Bổ sung chấm công', pageSrc.includes('Bổ sung chấm công') && panelSrc.includes('Bổ sung chấm công'))
check('Nhân viên không thấy nút admin trên panel', /adminAdjust = isAdmin\(\) && !employeeMode/.test(panelSrc))

const penaltySrc = readFileSync(new URL('../src/utils/attendancePenalties.js', import.meta.url), 'utf8')
check('Không đổi mức phạt 20.000 / 100.000 / 200.000', /20000/.test(penaltySrc) && /100000/.test(penaltySrc) && /200000/.test(penaltySrc))

console.log('\n--- Mô phỏng lưu (không ghi DB) ---\n')

const simEmployee = {
  id: 'sim-admin-adjust',
  name: 'Nhân viên giả lập',
  branchId: 'bac-lieu',
  salaryRate: '5000000',
  status: 'active',
  startDate: '2026-01-01',
}
const simDate = '2026-12-02'
const absent = recomputeMonthlyPenalties([{
  id: 'sim-1',
  employeeId: simEmployee.id,
  branchId: simEmployee.branchId,
  date: simDate,
  status: ATTENDANCE_STATUS.FULL_DAY_UNPERMITTED,
  penaltyAmount: 0,
}], '2026-12')
const absentPay = computeEmployeePayrollRow(simEmployee, [], absent, [])
const corrected = recomputeMonthlyPenalties([{
  ...absent[0],
  status: ATTENDANCE_STATUS.ON_TIME,
}], '2026-12')
const correctedPay = computeEmployeePayrollRow(simEmployee, [], corrected, [])
const late = recomputeMonthlyPenalties([{
  ...absent[0],
  status: ATTENDANCE_STATUS.LATE_2H_UNPERMITTED,
}], '2026-12')
const latePay = computeEmployeePayrollRow(simEmployee, [], late, [])
const voided = recomputeMonthlyPenalties([{
  ...corrected[0],
  status: ATTENDANCE_STATUS.CANCELLED,
}], '2026-12')
const voidPay = computeEmployeePayrollRow(simEmployee, [], voided, [])

check('Nghỉ không phép giả lập: phạt 100.000, ngày công 0', absent[0].penaltyAmount === 100000 && absentPay.workDays === 0, JSON.stringify({ penalty: absent[0].penaltyAmount, workDays: absentPay.workDays }))
check('Đổi sang đi làm: phạt 0, ngày công 1', corrected[0].penaltyAmount === 0 && correctedPay.workDays === 1)
check('Lương tăng đúng số phạt đã bỏ', correctedPay.netSalary - absentPay.netSalary === 100000, `${absentPay.netSalary} -> ${correctedPay.netSalary}`)
check('Đi trễ không phép: phạt 20.000', late[0].penaltyAmount === 20000 && latePay.attendancePenalty === 20000)
check('Hủy bản ghi: phạt về 0', voided[0].penaltyAmount === 0 && voidPay.attendancePenalty === 0)

const autoSkip = shouldAutoAbsentForEmployee(simEmployee, simDate, {
  autoAbsentEnabled: true,
  autoAbsentApplyFrom: '2026-01-01',
  autoAbsentWorkDays: [1, 2, 3, 4, 5, 6],
}, corrected[0])
check('Tự ghi nghỉ không phép không đè bản Admin đã sửa', autoSkip.reason === 'already_has_record', autoSkip.reason)

const inserted = []
const job = await createAutoAbsentRecordsForDate({
  targetDate: simDate,
  now: new Date('2026-12-08T08:00:00+07:00'),
  settings: {
    autoAbsentEnabled: true,
    autoAbsentApplyFrom: '2026-01-01',
    autoAbsentWorkDays: [1, 2, 3, 4, 5, 6],
    autoAbsentHolidays: [],
    autoAbsentExemptEmployeeIds: [],
  },
  employees: [simEmployee],
  activeBranchIds: ['bac-lieu'],
  adapters: {
    fetchByEmployeeAndDate: async () => corrected[0],
    fetchMonthRecords: async () => corrected,
    insertRecord: async (row) => { inserted.push(row); return row },
    insertLogs: async () => {},
    createId: () => 'sim-auto',
    createLogId: () => 'sim-log',
  },
})
check('Job tự động bỏ qua và không tạo bản ghi mới', job.created === 0 && inserted.length === 0, JSON.stringify({ created: job.created, inserted: inserted.length, details: job.details }))

setUser(ROLES.EMPLOYEE, 'bac-lieu', 'sim-admin-adjust')
let requestError = ''
try {
  await submitAttendanceEditRequest({ date: simDate, newStatus: ATTENDANCE_STATUS.ON_TIME, checkInTime: '08:00', checkOutTime: '17:00' })
} catch (error) {
  requestError = error?.message || ''
}
check('Nhân viên không gửi được yêu cầu chỉnh sửa', requestError === 'Yêu cầu sửa chấm công đã ngừng áp dụng.', requestError)
check(
  'Nhân viên không sửa, xóa hoặc điểm danh lùi',
  ['update', 'delete', 'backfill', 'request'].every((mode) => employeeAttendanceWriteBlock({
    role: ROLES.EMPLOYEE,
    mode,
    recordDate: simDate,
    serverDate: '2026-12-08',
    actorEmployeeId: 'sim-admin-adjust',
    targetEmployeeId: 'sim-admin-adjust',
  })),
)

const employeeView = readFileSync(new URL('../src/components/attendance/AttendanceEmployeeView.jsx', import.meta.url), 'utf8')
const periodPanel = readFileSync(new URL('../src/components/attendance/AttendancePeriodReviewPanel.jsx', import.meta.url), 'utf8')
check('Giao diện nhân viên không còn modal yêu cầu', !employeeView.includes('AttendanceEditRequestModal') && !periodPanel.includes('AttendanceEditRequestModal'))
check('Không đổi công thức phạt', absent[0].penaltyAmount === 100000 && late[0].penaltyAmount === 20000)

console.log(`\n${passed} passed, ${failed} failed\n`)
if (failed) process.exit(1)
