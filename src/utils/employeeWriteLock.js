import { ROLES } from '../constants/roles'

/** Thông báo ngắn khi nhân viên điểm danh lùi, sửa hoặc xóa bản ghi đã lưu. */
export const EMPLOYEE_ATTENDANCE_LOCK_MESSAGE =
  'Chỉ được chấm công hôm nay. Không thể điểm danh lùi, sửa hoặc xóa bản ghi đã lưu.'

/**
 * Quyết định ghi chấm công của Employee.
 * Admin và Quản lý không bị hàm này chặn.
 * @returns {string} rỗng nếu được phép
 */
export function employeeAttendanceWriteBlock({
  role,
  mode,
  recordDate = '',
  serverDate = '',
  hasExistingRecord = false,
  targetEmployeeId = '',
  actorEmployeeId = '',
  permittedLeave = false,
} = {}) {
  if (role !== ROLES.EMPLOYEE) return ''

  if (targetEmployeeId && actorEmployeeId && targetEmployeeId !== actorEmployeeId) {
    return 'Bạn chỉ được chấm công của chính mình.'
  }

  if (mode === 'update' || mode === 'delete' || mode === 'backfill') {
    return EMPLOYEE_ATTENDANCE_LOCK_MESSAGE
  }

  if (mode === 'request') {
    return EMPLOYEE_ATTENDANCE_LOCK_MESSAGE
  }

  if (mode === 'insert') {
    if (permittedLeave) {
      if (!serverDate || recordDate < serverDate) {
        return 'Xin nghỉ có phép chỉ được gửi cho hôm nay hoặc các ngày sau.'
      }
      return ''
    }
    if (!serverDate || recordDate !== serverDate) return EMPLOYEE_ATTENDANCE_LOCK_MESSAGE
    if (hasExistingRecord) return 'Bạn đã điểm danh hôm nay. Không thể điểm danh lại.'
    return ''
  }

  return EMPLOYEE_ATTENDANCE_LOCK_MESSAGE
}
