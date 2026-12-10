import { prisma } from '../../utils/db'
import { requireRole } from '../../utils/auth'
import {
  syncMoodleCategories,
  syncMoodleCourses,
  syncMoodleEnrollments,
  syncTargetCoursesGrades
} from '../../utils/moodleSync'

export default defineEventHandler(async (event) => {
  // Memastikan hanya SUPER_ADMIN yang dapat menjalankan trigger sinkronisasi
  requireRole(event, ['SUPER_ADMIN'])

  const query = getQuery(event)
  const resource = (query.resource as string || 'ALL').toUpperCase()

  interface SyncResultItem {
    status: 'SUCCESS' | 'FAILED'
    count?: number
    deletedCount?: number
    itemCount?: number
    componentCount?: number
    durationMs?: number
    error?: string
  }

  const syncResults: Record<string, SyncResultItem> = {}

  // 1. Sync Course Categories
  if (resource === 'ALL' || resource === 'CATEGORY') {
    try {
      const res = await syncMoodleCategories()

      await prisma.syncLog.create({
        data: {
          resource: 'CATEGORY',
          status: 'SUCCESS',
          message: `Berhasil menyingkronkan ${res.count} kategori dari Moodle (${res.durationMs}ms).`
        }
      })
      syncResults.category = { status: 'SUCCESS', count: res.count, durationMs: res.durationMs }
    } catch (err: unknown) {
      const errorMsg = (err as Error)?.message || 'Gagal menyingkronkan kategori.'
      console.error('Sync Category Error:', err)
      await prisma.syncLog.create({
        data: {
          resource: 'CATEGORY',
          status: 'FAILED',
          message: errorMsg
        }
      })
      syncResults.category = { status: 'FAILED', error: errorMsg }
    }
  }

  // 2. Sync Courses
  if (resource === 'ALL' || resource === 'COURSE') {
    try {
      const res = await syncMoodleCourses()
      const logMsg = res.deletedCount > 0
        ? `Berhasil menyingkronkan ${res.count} course (${res.updatedCount} diperbarui) dan menghapus ${res.deletedCount} course lokal yang sudah tidak ada di Moodle (${res.durationMs}ms).`
        : `Berhasil menyingkronkan ${res.count} course dari Moodle (${res.updatedCount} diperbarui) dalam ${res.durationMs}ms.`

      await prisma.syncLog.create({
        data: {
          resource: 'COURSE',
          status: 'SUCCESS',
          message: logMsg
        }
      })
      syncResults.course = { status: 'SUCCESS', count: res.count, deletedCount: res.deletedCount, durationMs: res.durationMs }
    } catch (err: unknown) {
      const errorMsg = (err as Error)?.message || 'Gagal menyingkronkan course.'
      console.error('Sync Course Error:', err)
      await prisma.syncLog.create({
        data: {
          resource: 'COURSE',
          status: 'FAILED',
          message: errorMsg
        }
      })
      syncResults.course = { status: 'FAILED', error: errorMsg }
    }
  }

  // 3. Sync Enrollments (paralel untuk course aktif, O(1) user matching + bulk createMany)
  if (resource === 'ALL' || resource === 'USER' || resource === 'ENROLLMENT') {
    try {
      const res = await syncMoodleEnrollments({ concurrency: 4 })

      await prisma.syncLog.create({
        data: {
          resource: 'USER',
          status: 'SUCCESS',
          message: `Berhasil menyingkronkan ${res.count} pendaftaran siswa dari ${res.coursesSynced}/${res.totalTargetCourses} course aktif (${res.linkedUsers} user ter-link) dalam ${res.durationMs}ms.`
        }
      })
      syncResults.enrollment = { status: 'SUCCESS', count: res.count, durationMs: res.durationMs }
    } catch (err: unknown) {
      const errorMsg = (err as Error)?.message || 'Gagal menyingkronkan enrollment.'
      console.error('Sync Enrollment Error:', err)
      await prisma.syncLog.create({
        data: {
          resource: 'USER',
          status: 'FAILED',
          message: errorMsg
        }
      })
      syncResults.enrollment = { status: 'FAILED', error: errorMsg }
    }
  }

  // 4. Sync GradeItems & GradeComponents (paralel concurrency=4 untuk course aktif)
  if (resource === 'ALL' || resource === 'GRADE') {
    try {
      const batchRes = await syncTargetCoursesGrades({ concurrency: 4 })

      await prisma.syncLog.create({
        data: {
          resource: 'GRADE',
          status: batchRes.coursesFailed > 0 && batchRes.coursesSynced === 0 ? 'FAILED' : 'SUCCESS',
          message: `Berhasil menyingkronkan nilai dari ${batchRes.coursesSynced}/${batchRes.totalTargetCourses} course aktif (${batchRes.totalItems} grade item, ${batchRes.totalComponents} komponen nilai, ${batchRes.totalUpdated} diperbarui) dalam ${batchRes.durationMs}ms.`
        }
      })

      syncResults.grade = {
        status: 'SUCCESS',
        itemCount: batchRes.totalItems,
        componentCount: batchRes.totalComponents,
        durationMs: batchRes.durationMs
      }
    } catch (err: unknown) {
      const errorMsg = (err as Error)?.message || 'Gagal menyingkronkan data nilai.'
      console.error('Sync Grade Error:', err)
      await prisma.syncLog.create({
        data: {
          resource: 'GRADE',
          status: 'FAILED',
          message: errorMsg
        }
      })
      syncResults.grade = { status: 'FAILED', error: errorMsg }
    }
  }

  const hasError = Object.values(syncResults).some(r => r.status === 'FAILED')

  if (hasError) {
    const errorMessages = Object.values(syncResults)
      .filter(r => r.status === 'FAILED')
      .map(r => r.error)
      .join(', ')

    throw createError({
      statusCode: 400,
      statusMessage: errorMessages || 'Beberapa sinkronisasi gagal.'
    })
  }

  return {
    status: 'success',
    message: `Proses sinkronisasi [${resource}] selesai.`,
    data: syncResults
  }
})
