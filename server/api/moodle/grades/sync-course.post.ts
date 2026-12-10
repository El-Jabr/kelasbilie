import { prisma } from '../../../utils/db'
import { requireRole } from '../../../utils/auth'
import { syncCourseGrades } from '../../../utils/moodleSync'

export default defineEventHandler(async (event) => {
  requireRole(event, ['SUPER_ADMIN', 'ADMIN'])

  const body = await readBody<{ courseId: number | string }>(event)
  const courseId = Number(body?.courseId)

  if (!courseId || isNaN(courseId)) {
    throw createError({
      statusCode: 400,
      statusMessage: 'ID Course Moodle (courseId) wajib diisi.'
    })
  }

  try {
    const result = await syncCourseGrades(courseId, { writeSyncLog: true })

    return {
      status: 'success',
      message: `Berhasil menyingkronkan course "${result.courseName}": ${result.itemCount} grade item dan ${result.componentCount} komponen nilai.`,
      data: result
    }
  } catch (err: unknown) {
    const errObj = err as { statusCode?: number, statusMessage?: string, message?: string }
    const errorMsg = errObj?.statusMessage || errObj?.message || String(err)
    console.error(`Sync Grade Per-Course Error (Course ${courseId}):`, err)

    await prisma.syncLog.create({
      data: {
        resource: 'GRADE',
        status: 'FAILED',
        message: errorMsg || `Gagal menyingkronkan data nilai untuk course ID ${courseId}.`
      }
    }).catch(() => {})

    throw createError({
      statusCode: errObj?.statusCode || 500,
      statusMessage: errorMsg || 'Gagal menyingkronkan nilai dari Moodle untuk course ini.'
    })
  }
})
