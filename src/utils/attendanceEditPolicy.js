import { ROLES } from '../constants/roles'
import {
  getCurrentUserBranch,
  getCurrentUserRole,
  isAdmin,
} from '../constants/auth'
import { getMonthPrefixFromDate } from './attendancePenalties'
import { getTodayDate } from './invoiceStorage'
import { checkPermission, PERMISSION_KEYS } from './permissionsStorage'
import { isSupabaseConfigured, supabase } from '../lib/supabaseClient'
import { fetchPayrollLocks } from '../repositories/payrollRepository'
import {
  getApprovedCloseLockMessage,
  isAttendanceDateLockedByApprovedClose,
} from './payrollCycleClose/approvedCloseLock'
import { isPayrollMonthLocked } from './payrollEngine'

const BRANCH_CLOSE_PROPOSED = 'DA_DE_XUAT'
const BRANCH_CLOSE_APPROVED = 'DA_DUYET'

function payrollCycleOfDate(isoDate) {
  const date = String(isoDate || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const billingMonth = date.slice(0, 7)
  const day = Number(date.slice(8, 10))
  return {
    billingMonth,
    cycle: day <= 15 ? 'period1' : 'period2',
    governed: billingMonth >= '2026-12',
  }
}

async function fetchBranchCloseStatus(branchId, date) {
  const cycle = payrollCycleOfDate(date)
  if (!cycle?.governed || !branchId || !isSupabaseConfigured) return ''
  const { data, error } = await supabase
    .from('branch_payroll_closes')
    .select('status')
    .eq('billing_month', cycle.billingMonth)
    .eq('cycle', cycle.cycle)
    .eq('branch_id', branchId)
    .limit(1)
  if (error) {
    if (/branch_payroll_closes|schema cache|does not exist|PGRST205/i.test(`${error.code || ''} ${error.message || ''}`)) {
      return ''
    }
    throw error
  }
  return data?.[0]?.status || ''
}

export function getCurrentAttendanceMonth() {
  return getTodayDate().slice(0, 7)
}

export function getAttendanceMonthBounds(monthPrefix = getCurrentAttendanceMonth()) {
  const [yearStr, monthStr] = monthPrefix.split('-')
  const year = Number(yearStr)
  const monthNum = Number(monthStr)
  const lastDay = new Date(year, monthNum, 0).getDate()
  return {
    fromDate: `${monthPrefix}-01`,
    toDate: `${monthPrefix}-${String(lastDay).padStart(2, '0')}`,
  }
}

export function getAttendanceEditBlockReason(
  recordBranchId = '',
  recordDate = '',
  {
    locks = [],
    role = getCurrentUserRole(),
    branchId = getCurrentUserBranch(),
    employeeId = '',
  } = {},
) {
  if (role !== ROLES.ADMIN) {
    return 'Chỉ Admin được sửa chấm công đã ghi.'
  }
  if (!checkPermission(PERMISSION_KEYS.EDIT_ATTENDANCE, role, branchId)) {
    return 'Không có quyền sửa chấm công.'
  }
  return ''
}

export function canEditAttendanceRecord(
  recordBranchId = '',
  recordDate = '',
  options = {},
) {
  return !getAttendanceEditBlockReason(recordBranchId, recordDate, options)
}

export function describeClosedPayrollAttendanceBlock({
  approvedClose = false,
  monthLocked = false,
  branchCloseStatus = '',
} = {}) {
  if (approvedClose) {
    return 'Kỳ lương của nhân viên đã được duyệt. Không chỉnh sửa chấm công trong kỳ đã khóa.'
  }
  if (monthLocked) {
    return 'Tháng lương đã chốt. Không chỉnh sửa chấm công của kỳ đã khóa.'
  }
  if (branchCloseStatus === BRANCH_CLOSE_APPROVED) {
    return 'Kỳ lương chi nhánh đã duyệt và chuyển lương. Không chỉnh sửa chấm công kỳ đã thanh toán.'
  }
  if (branchCloseStatus === BRANCH_CLOSE_PROPOSED) {
    return 'Kỳ lương chi nhánh đã đề xuất và đang khóa. Không chỉnh sửa chấm công cho đến khi kỳ được trả lại.'
  }
  return ''
}

export async function getClosedPayrollAttendanceBlock(employeeId, branchId, date) {
  if (!date) return ''
  const approvedClose = Boolean(
    employeeId && await isAttendanceDateLockedByApprovedClose(employeeId, date),
  )
  const month = getMonthPrefixFromDate(date)
  const locks = await fetchPayrollLocks({ month })
  const monthLocked = isPayrollMonthLocked(month, branchId, locks ?? [])
  const branchCloseStatus = await fetchBranchCloseStatus(branchId, date)
  return describeClosedPayrollAttendanceBlock({
    approvedClose,
    monthLocked,
    branchCloseStatus,
  })
}

export async function assertCanEditAttendanceRecord(record, { date, locks, editNote } = {}) {
  const targetDate = date ?? record?.date ?? ''
  const recordBranchId = record?.branchId ?? ''
  const employeeId = record?.employeeId ?? ''
  const role = getCurrentUserRole()
  const locked = employeeId && targetDate
    ? await isAttendanceDateLockedByApprovedClose(employeeId, targetDate)
    : false

  if (!isAdmin()) {
    if (locked) {
      throw new Error(getApprovedCloseLockMessage(targetDate))
    }
    const lockRows = locks ?? await fetchPayrollLocks({ month: getMonthPrefixFromDate(targetDate) })
    const reason = getAttendanceEditBlockReason(recordBranchId, targetDate, {
      locks: lockRows,
      role,
      branchId: getCurrentUserBranch(),
      employeeId,
    })
    if (reason) throw new Error(reason)
    return
  }

  if (!checkPermission(PERMISSION_KEYS.EDIT_ATTENDANCE, role, getCurrentUserBranch())) {
    throw new Error('Không có quyền sửa chấm công.')
  }
  if (!String(editNote ?? '').trim()) {
    throw new Error('Vui lòng nhập lý do điều chỉnh chấm công.')
  }
  const closed = await getClosedPayrollAttendanceBlock(employeeId, recordBranchId, targetDate)
  if (closed) throw new Error(closed)
}
