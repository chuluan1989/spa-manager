import { useMemo, useState } from 'react'
import { getActiveBranches } from '../../constants/branches'
import { getBranchName } from '../../utils/branchStorage'
import { getIctTodayDate } from '../../utils/ictTime'
import { fetchAttendanceByEmployeeAndDate } from '../../repositories/attendanceRepository'

export default function AdminAttendanceAdjustLauncher({
  employees = [],
  defaultBranchId = '',
  defaultEmployeeId = '',
  defaultDate = '',
  onClose,
  onOpenRecord,
}) {
  const today = getIctTodayDate()
  const [branchId, setBranchId] = useState(defaultBranchId)
  const [employeeId, setEmployeeId] = useState(defaultEmployeeId)
  const [date, setDate] = useState(defaultDate && defaultDate <= today ? defaultDate : today)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const visibleEmployees = useMemo(() => {
    if (!branchId) return employees
    return employees.filter((employee) => employee.branchId === branchId)
  }, [employees, branchId])

  const handleOpen = async () => {
    if (!employeeId || !date) {
      setError('Chọn chi nhánh, nhân viên và ngày cần chỉnh sửa.')
      return
    }
    if (date > today) {
      setError('Không chỉnh chấm công cho ngày tương lai.')
      return
    }
    setLoading(true)
    setError('')
    try {
      const existing = await fetchAttendanceByEmployeeAndDate(employeeId, date)
      if (!existing) {
        setError('Ngày này chưa có bản chấm công. Dùng Bổ sung chấm công.')
        return
      }
      onOpenRecord?.(existing)
    } catch (err) {
      setError(err?.message ?? 'Không tải được bản chấm công.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="attendance-edit-modal" role="dialog" aria-modal="true" aria-labelledby="admin-attendance-edit-title">
      <button type="button" className="attendance-edit-modal__backdrop" onClick={onClose} aria-label="Đóng" />
      <div className="attendance-edit-modal__panel">
        <header>
          <h3 id="admin-attendance-edit-title">Chỉnh sửa chấm công</h3>
          <p className="attendance-edit-modal__hint">
            Admin chọn chi nhánh, nhân viên và ngày đã có bản ghi để sửa giờ, trạng thái hoặc hủy bản sai.
          </p>
          <button type="button" className="attendance-edit-modal__close" onClick={onClose}>×</button>
        </header>
        <div className="attendance-edit-modal__body">
          <label>
            <span>Chi nhánh</span>
            <select
              value={branchId}
              onChange={(event) => {
                setBranchId(event.target.value)
                setEmployeeId('')
              }}
            >
              <option value="">Tất cả chi nhánh</option>
              {getActiveBranches().map((branch) => (
                <option key={branch.id} value={branch.id}>{branch.name}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Nhân viên</span>
            <select value={employeeId} onChange={(event) => setEmployeeId(event.target.value)}>
              <option value="">Chọn nhân viên</option>
              {visibleEmployees.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.name}{branchId ? '' : ` — ${getBranchName(employee.branchId) || employee.branchId}`}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Ngày cần chỉnh</span>
            <input type="date" value={date} max={today} onChange={(event) => setDate(event.target.value)} />
          </label>
          {error && <p className="attendance-page__error" role="alert">{error}</p>}
        </div>
        <footer className="attendance-edit-modal__footer">
          <button type="button" onClick={onClose}>Huỷ</button>
          <button type="button" disabled={loading || !employeeId || !date} onClick={handleOpen}>
            {loading ? 'Đang mở...' : 'Mở bản ghi'}
          </button>
        </footer>
      </div>
    </div>
  )
}
