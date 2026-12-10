import { prisma } from '../../utils/db'
import { requireRole } from '../../utils/auth'
import { MoodleService } from '../../utils/moodle'
import { syncCourseGrades } from '../../utils/moodleSync'

export default defineEventHandler(async (event) => {
  // Memastikan hanya SUPER_ADMIN atau ADMIN yang dapat menjalankan trigger sinkronisasi
  requireRole(event, ['SUPER_ADMIN'])

  const query = getQuery(event)
  const resource = (query.resource as string || 'ALL').toUpperCase()

  interface SyncResultItem {
    status: 'SUCCESS' | 'FAILED'
    count?: number
    deletedCount?: number
    itemCount?: number
    componentCount?: number
    error?: string
  }

  const syncResults: Record<string, SyncResultItem> = {}

  // 1. Sync Course Categories
  if (resource === 'ALL' || resource === 'CATEGORY') {
    try {
      const categories = await MoodleService.getCategories()
      let count = 0

      for (const cat of categories) {
        await prisma.courseCategory.upsert({
          where: { id: cat.id },
          create: {
            id: cat.id,
            name: cat.name,
            parentId: cat.parent === 0 ? null : cat.parent,
            depth: cat.depth
          },
          update: {
            name: cat.name,
            parentId: cat.parent === 0 ? null : cat.parent,
            depth: cat.depth
          }
        })
        count++
      }

      await prisma.syncLog.create({
        data: {
          resource: 'CATEGORY',
          status: 'SUCCESS',
          message: `Berhasil menyingkronkan ${count} kategori dari Moodle.`
        }
      })
      syncResults.category = { status: 'SUCCESS', count }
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
      const courses = await MoodleService.getCourses()
      const moodleCourseIds = courses.map(c => c.id)
      let count = 0

      for (const course of courses) {
        // Pastikan categoryId ada di database lokal agar tidak melanggar FK constraint
        const catExists = await prisma.courseCategory.findUnique({
          where: { id: course.categoryid }
        })

        if (!catExists) {
          // Jika kategori belum ada, buat record dummy kategori
          await prisma.courseCategory.create({
            data: {
              id: course.categoryid,
              name: `Category ${course.categoryid}`,
              depth: 1
            }
          })
        }

        await prisma.course.upsert({
          where: { id: course.id },
          create: {
            id: course.id,
            fullname: course.fullname,
            shortname: course.shortname,
            categoryId: course.categoryid,
            visible: course.visible === 1,
            lastSync: new Date()
          },
          update: {
            fullname: course.fullname,
            shortname: course.shortname,
            categoryId: course.categoryid,
            visible: course.visible === 1,
            lastSync: new Date()
          }
        })
        count++
      }

      // Hapus course lokal yang sudah tidak ada lagi di Moodle (Mirroring Sync)
      const orphanCourses = await prisma.course.findMany({
        where: {
          id: {
            notIn: moodleCourseIds
          }
        },
        select: { id: true }
      })

      const orphanIds = orphanCourses.map(c => c.id)
      let deletedCount = 0

      if (orphanIds.length > 0) {
        // 1. Hapus Enrollment terikat
        await prisma.enrollment.deleteMany({
          where: { courseId: { in: orphanIds } }
        })

        // 2. Hapus GradeItem & GradeComponent terikat
        const gradeItems = await prisma.gradeItem.findMany({
          where: { courseId: { in: orphanIds } },
          select: { id: true }
        })
        const gItemIds = gradeItems.map(g => g.id)

        if (gItemIds.length > 0) {
          await prisma.gradeComponent.deleteMany({
            where: { gradeItemId: { in: gItemIds } }
          })
          await prisma.gradeItem.deleteMany({
            where: { id: { in: gItemIds } }
          })
        }

        // 3. Hapus GradeSummary dan TeachingAssignment terikat
        const teachingsToDelete = await prisma.teachingAssignment.findMany({
          where: { courseId: { in: orphanIds } },
          select: { id: true }
        })
        const tIds = teachingsToDelete.map(t => t.id)

        if (tIds.length > 0) {
          await prisma.gradeSummary.deleteMany({
            where: { teachingId: { in: tIds } }
          })
          await prisma.teachingAssignment.deleteMany({
            where: { id: { in: tIds } }
          })
        }

        // 4. Hapus Course dari DB lokal
        const deleteRes = await prisma.course.deleteMany({
          where: { id: { in: orphanIds } }
        })
        deletedCount = deleteRes.count
      }

      const logMsg = deletedCount > 0
        ? `Berhasil menyingkronkan ${count} course dari Moodle dan menghapus ${deletedCount} course lokal yang sudah tidak ada di Moodle.`
        : `Berhasil menyingkronkan ${count} course dari Moodle.`

      await prisma.syncLog.create({
        data: {
          resource: 'COURSE',
          status: 'SUCCESS',
          message: logMsg
        }
      })
      syncResults.course = { status: 'SUCCESS', count, deletedCount }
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

  // Helper pencarian & auto-linking user berdasarkan moodleUserId, Email, atau Username
  async function findOrLinkLocalUser(mUser: { id: number, email?: string, username?: string }) {
    // 1. Cek berdasarkan moodleUserId
    let localUser = await prisma.user.findFirst({
      where: { moodleUserId: mUser.id },
      include: { student: true, teacher: true }
    })

    if (localUser) return localUser

    // 2. Fallback pencarian via Email
    if (mUser.email?.trim()) {
      localUser = await prisma.user.findFirst({
        where: { email: { equals: mUser.email.trim(), mode: 'insensitive' } },
        include: { student: true, teacher: true }
      })
    }

    // 3. Fallback pencarian via Username
    if (!localUser && mUser.username?.trim()) {
      localUser = await prisma.user.findFirst({
        where: { username: { equals: mUser.username.trim(), mode: 'insensitive' } },
        include: { student: true, teacher: true }
      })
    }

    // 4. Auto-link moodleUserId jika ditemukan lewat Email/Username
    if (localUser && localUser.moodleUserId === null) {
      try {
        await prisma.user.update({
          where: { id: localUser.id },
          data: { moodleUserId: mUser.id }
        })
        localUser.moodleUserId = mUser.id
      } catch {
        // Abaikan jika moodleUserId unik bertabrakan
      }
    }

    return localUser
  }

  // 3. Sync Enrollments
  if (resource === 'ALL' || resource === 'USER' || resource === 'ENROLLMENT') {
    try {
      const courses = await prisma.course.findMany()
      let count = 0

      for (const course of courses) {
        try {
          const enrolledUsers = await MoodleService.getEnrolledUsers(course.id)

          for (const mUser of enrolledUsers) {
            // Cari user lokal (dengan fallback Email/Username & Auto-link)
            const localUser = await findOrLinkLocalUser(mUser)

            if (localUser && localUser.student) {
              await prisma.enrollment.upsert({
                where: {
                  studentId_courseId: {
                    studentId: localUser.student.id,
                    courseId: course.id
                  }
                },
                create: {
                  studentId: localUser.student.id,
                  courseId: course.id
                },
                update: {}
              })
              count++
            }
          }
        } catch (e: unknown) {
          console.warn(`Gagal fetch enrollment course ID ${course.id}:`, (e as Error)?.message)
        }
      }

      await prisma.syncLog.create({
        data: {
          resource: 'USER',
          status: 'SUCCESS',
          message: `Berhasil menyingkronkan ${count} pendaftaran siswa (enrollments).`
        }
      })
      syncResults.enrollment = { status: 'SUCCESS', count }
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

  // 4. Sync GradeItems & GradeComponents
  if (resource === 'ALL' || resource === 'GRADE') {
    try {
      const courses = await prisma.course.findMany({ select: { id: true } })
      let itemCount = 0
      let componentCount = 0

      for (const course of courses) {
        try {
          const res = await syncCourseGrades(course.id, { writeSyncLog: false })
          itemCount += res.itemCount
          componentCount += res.componentCount
        } catch (e: unknown) {
          console.warn(`Gagal fetch grade report course ID ${course.id}:`, (e as Error)?.message)
        }
      }

      await prisma.syncLog.create({
        data: {
          resource: 'GRADE',
          status: 'SUCCESS',
          message: `Berhasil menyingkronkan ${itemCount} grade item dan ${componentCount} komponen nilai.`
        }
      })

      syncResults.grade = { status: 'SUCCESS', itemCount, componentCount }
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
