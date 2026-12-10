import { prisma } from './db'
import { MoodleService, type MoodleGradeItem } from './moodle'
import { calculateGradeSummary } from './grades'

/**
 * Menentukan GradeCategory (PH, STS, SAS) berdasarkan nama Grade Item dari Moodle.
 */
export function mapGradeCategory(itemName: string | null): 'PH' | 'STS' | 'SAS' {
  if (!itemName) return 'PH'
  const nameUpper = itemName.toUpperCase()

  if (nameUpper.includes('STS') || nameUpper.includes('TENGAH SEMESTER') || nameUpper.includes('MID')) {
    return 'STS'
  }
  if (
    nameUpper.includes('SAS')
    || nameUpper.includes('SAT')
    || nameUpper.includes('PAS')
    || nameUpper.includes('PAT')
    || nameUpper.includes('AKHIR SEMESTER')
    || nameUpper.includes('AKHIR TAHUN')
    || nameUpper.includes('FINAL')
  ) {
    return 'SAS'
  }
  if (nameUpper.includes('PH') || nameUpper.includes('HARIAN') || nameUpper.includes('ULANGAN') || nameUpper.includes('QUIZ')) {
    return 'PH'
  }
  return 'PH'
}

export interface SyncCourseGradesResult {
  courseId: number
  courseName: string
  itemCount: number
  componentCount: number
  manualProtectedCount: number
  orphanDeletedCount: number
  durationMs: number
}

/**
 * Menarik GradeItem & GradeComponent dari Moodle untuk 1 course tertentu,
 * menjaga nilai manual (isManual), membersihkan item yatim (strict mirror),
 * menghitung ulang GradeSummary, dan menghapus cache AI terkait.
 */
export async function syncCourseGrades(
  courseId: number,
  options: { writeSyncLog?: boolean, logPrefix?: string } = {}
): Promise<SyncCourseGradesResult> {
  const { writeSyncLog = true, logPrefix = '' } = options
  const startTime = Date.now()

  const course = await prisma.course.findUnique({
    where: { id: courseId }
  })

  if (!course) {
    const err = new Error(`Course dengan ID Moodle ${courseId} tidak ditemukan di database lokal.`) as Error & { statusCode?: number, statusMessage?: string }
    err.statusCode = 404
    err.statusMessage = err.message
    throw err
  }

  const gradeReport = await MoodleService.getCourseGradeItems(courseId)
  const courseUserGrades = (gradeReport?.usergrades || []).filter(ug => ug.courseid === courseId)

  // 1. Kumpulkan semua GradeItem unik & Moodle User IDs dalam satu pass
  const uniqueItems = new Map<number, MoodleGradeItem>()
  const moodleUserIds = new Set<number>()

  for (const uGrade of courseUserGrades) {
    moodleUserIds.add(uGrade.userid)
    for (const item of uGrade.gradeitems || []) {
      if (!item.itemname || item.itemtype === 'course') continue
      if (!uniqueItems.has(item.id)) {
        uniqueItems.set(item.id, item)
      }
    }
  }

  // 2. Upsert setiap GradeItem unik HANYA SEKALI (menghindari N*M redundant upserts)
  for (const item of uniqueItems.values()) {
    const categoryEnum = mapGradeCategory(item.itemname)
    await prisma.gradeItem.upsert({
      where: { id: item.id },
      create: {
        id: item.id,
        courseId,
        name: item.itemname!,
        itemType: item.itemtype,
        category: categoryEnum
      },
      update: {
        courseId,
        name: item.itemname!,
        itemType: item.itemtype,
        category: categoryEnum
      }
    })
  }
  const itemCount = uniqueItems.size

  // 3. Batch-load user lokal berdasarkan moodleUserId (1 query menggantikan N queries)
  const localUsers = moodleUserIds.size > 0
    ? await prisma.user.findMany({
        where: { moodleUserId: { in: Array.from(moodleUserIds) } },
        select: {
          moodleUserId: true,
          student: { select: { id: true } }
        }
      })
    : []

  const moodleIdToStudentId = new Map<number, string>()
  for (const u of localUsers) {
    if (u.moodleUserId !== null && u.student?.id) {
      moodleIdToStudentId.set(u.moodleUserId, u.student.id)
    }
  }

  // 4. Batch-load GradeComponent eksisting untuk proteksi nilai manual
  const validGradeItemIds = Array.from(uniqueItems.keys())
  const existingComponents = validGradeItemIds.length > 0
    ? await prisma.gradeComponent.findMany({
        where: { gradeItemId: { in: validGradeItemIds } },
        select: { id: true, studentId: true, gradeItemId: true, isManual: true }
      })
    : []

  const existingCompMap = new Map<string, { id: string, isManual: boolean }>()
  for (const comp of existingComponents) {
    existingCompMap.set(`${comp.studentId}:${comp.gradeItemId}`, { id: comp.id, isManual: comp.isManual })
  }

  // 5. Upsert GradeComponent untuk setiap skor non-null
  let componentCount = 0
  let manualProtectedCount = 0
  const syncedStudentIds = new Set<string>()
  const now = new Date()

  for (const uGrade of courseUserGrades) {
    const studentId = moodleIdToStudentId.get(uGrade.userid)
    if (!studentId) continue

    for (const item of uGrade.gradeitems || []) {
      if (!uniqueItems.has(item.id)) continue
      if (item.graderaw === undefined || item.graderaw === null) continue

      syncedStudentIds.add(studentId)
      const scoreVal = Number(item.graderaw)
      const existing = existingCompMap.get(`${studentId}:${item.id}`)

      if (existing?.isManual) {
        await prisma.gradeComponent.update({
          where: { id: existing.id },
          data: {
            moodleScore: scoreVal,
            lastSync: now
          }
        })
        manualProtectedCount++
        continue
      }

      await prisma.gradeComponent.upsert({
        where: {
          studentId_gradeItemId: {
            studentId,
            gradeItemId: item.id
          }
        },
        create: {
          studentId,
          gradeItemId: item.id,
          score: scoreVal,
          moodleScore: scoreVal,
          isManual: false,
          lastSync: now
        },
        update: {
          score: scoreVal,
          moodleScore: scoreVal,
          lastSync: now
        }
      })
      componentCount++
    }
  }

  // 6. Strict Mirror Cleanup: hapus GradeItem & GradeComponent lokal yang tidak lagi ada di Moodle
  // PENTING: Hanya jalankan cleanup jika Moodle mengembalikan minimal 1 usergrade,
  // karena jika belum ada siswa ter-enroll di Moodle, API mengembalikan usergrades=[] meskipun item masih ada.
  let orphanDeletedCount = 0
  if (courseUserGrades.length > 0) {
    const existingLocalItems = await prisma.gradeItem.findMany({
      where: {
        courseId,
        id: { gt: 0 } // Jangan pernah hapus GradeItem manual (id negatif)
      },
      select: { id: true }
    })
    const orphanItemIds = existingLocalItems
      .map(i => i.id)
      .filter(id => !uniqueItems.has(id))

    if (orphanItemIds.length > 0) {
      await prisma.gradeComponent.deleteMany({
        where: { gradeItemId: { in: orphanItemIds }, isManual: false }
      })
      // Hanya hapus GradeItem jika tidak ada GradeComponent manual yang tersisa
      const itemsWithManual = await prisma.gradeComponent.findMany({
        where: { gradeItemId: { in: orphanItemIds }, isManual: true },
        select: { gradeItemId: true },
        distinct: ['gradeItemId']
      })
      const manualItemIdSet = new Set(itemsWithManual.map(c => c.gradeItemId))
      const deletableItemIds = orphanItemIds.filter(id => !manualItemIdSet.has(id))

      if (deletableItemIds.length > 0) {
        const delRes = await prisma.gradeItem.deleteMany({
          where: { id: { in: deletableItemIds } }
        })
        orphanDeletedCount = delRes.count
      }
    }
  }

  // 7. Hitung ulang GradeSummary & bersihkan AI Analysis Cache terkait
  const teachings = await prisma.teachingAssignment.findMany({
    where: { courseId }
  })

  for (const teaching of teachings) {
    await calculateGradeSummary(teaching.id, teaching.semesterId)

    await prisma.aiAnalysisCache.deleteMany({
      where: {
        OR: [
          { type: 'class', refId: teaching.classroomId, semesterId: teaching.semesterId },
          { type: 'subject', refId: teaching.id, semesterId: teaching.semesterId }
        ]
      }
    })
  }

  if (syncedStudentIds.size > 0) {
    await prisma.aiAnalysisCache.deleteMany({
      where: {
        type: 'student',
        refId: { in: Array.from(syncedStudentIds) }
      }
    })
  }

  // Update timestamp lastSync pada course
  await prisma.course.update({
    where: { id: courseId },
    data: { lastSync: now }
  })

  const durationMs = Date.now() - startTime

  if (writeSyncLog) {
    const prefix = logPrefix ? `${logPrefix} ` : ''
    const message = `${prefix}Berhasil menyingkronkan course "${course.fullname}": ${itemCount} grade item dan ${componentCount} komponen nilai (${durationMs}ms).`
    await prisma.syncLog.create({
      data: {
        resource: 'GRADE',
        status: 'SUCCESS',
        message
      }
    })
  }

  return {
    courseId,
    courseName: course.fullname,
    itemCount,
    componentCount,
    manualProtectedCount,
    orphanDeletedCount,
    durationMs
  }
}

// ── Background Auto-Sync State & Runner ────────────────────────────────────

let isAutoSyncRunning = false
let lastAutoSyncAt = 0

export interface AutoSyncRunResult {
  executed: boolean
  reason?: string
  coursesSynced?: number
  coursesFailed?: number
  totalItems?: number
  totalComponents?: number
  durationMs?: number
}

/**
 * Mengecek pengaturan SchoolSetting (syncEnabled & syncInterval) dan
 * menjalankan sinkronisasi nilai Moodle secara otomatis untuk seluruh course
 * yang terhubung pada semester aktif (atau course yang memiliki penugasan).
 */
export async function checkAndRunAutoSync(options: { force?: boolean } = {}): Promise<AutoSyncRunResult> {
  if (isAutoSyncRunning) {
    return { executed: false, reason: 'Sinkronisasi otomatis sedang berjalan.' }
  }

  const setting = await prisma.schoolSetting.findFirst()
  if (!setting) {
    return { executed: false, reason: 'SchoolSetting belum dikonfigurasi.' }
  }

  if (!options.force && !setting.syncEnabled) {
    return { executed: false, reason: 'Sinkronisasi otomatis nonaktif (syncEnabled = false).' }
  }

  if (!setting.moodleUrl || !setting.moodleToken) {
    return { executed: false, reason: 'URL atau Token Moodle belum dikonfigurasi.' }
  }

  const intervalMinutes = Math.max(setting.syncInterval || 30, 5)
  const intervalMs = intervalMinutes * 60 * 1000
  const now = Date.now()

  if (!options.force && lastAutoSyncAt > 0 && now - lastAutoSyncAt < intervalMs) {
    const remainingSec = Math.ceil((intervalMs - (now - lastAutoSyncAt)) / 1000)
    return { executed: false, reason: `Belum mencapai interval (${remainingSec}s tersisa).` }
  }

  isAutoSyncRunning = true
  const startTime = Date.now()

  try {
    // Tentukan daftar course target: prioritas course pada TeachingAssignment semester aktif
    const activeSemester = await prisma.semester.findFirst({ where: { isActive: true } })
    const teachings = await prisma.teachingAssignment.findMany({
      where: activeSemester ? { semesterId: activeSemester.id } : undefined,
      select: { courseId: true }
    })

    let targetCourseIds = Array.from(new Set(teachings.map(t => t.courseId)))

    // Fallback: jika belum ada TeachingAssignment, sinkronkan course yang sudah memiliki Enrollment atau GradeItem
    if (targetCourseIds.length === 0) {
      const [enrolledCourses, gradedCourses] = await Promise.all([
        prisma.enrollment.findMany({ select: { courseId: true }, distinct: ['courseId'] }),
        prisma.gradeItem.findMany({ select: { courseId: true }, distinct: ['courseId'] })
      ])
      targetCourseIds = Array.from(new Set([
        ...enrolledCourses.map(e => e.courseId),
        ...gradedCourses.map(g => g.courseId)
      ]))
    }

    if (targetCourseIds.length === 0) {
      lastAutoSyncAt = Date.now()
      return {
        executed: true,
        reason: 'Tidak ada course aktif dengan penugasan/enrollment untuk disinkronkan.',
        coursesSynced: 0,
        coursesFailed: 0,
        totalItems: 0,
        totalComponents: 0,
        durationMs: Date.now() - startTime
      }
    }

    let coursesSynced = 0
    let coursesFailed = 0
    let totalItems = 0
    let totalComponents = 0

    for (const cId of targetCourseIds) {
      try {
        const res = await syncCourseGrades(cId, { writeSyncLog: false })
        coursesSynced++
        totalItems += res.itemCount
        totalComponents += res.componentCount
      } catch (err) {
        coursesFailed++
        console.warn(`[Auto-Sync] Gagal sync nilai course ID ${cId}:`, (err as Error)?.message)
      }
    }

    const durationMs = Date.now() - startTime
    lastAutoSyncAt = Date.now()

    await prisma.syncLog.create({
      data: {
        resource: 'GRADE',
        status: coursesFailed > 0 && coursesSynced === 0 ? 'FAILED' : 'SUCCESS',
        message: `[Auto-Sync] Selesai menarik nilai dari ${coursesSynced}/${targetCourseIds.length} course (${totalItems} grade item, ${totalComponents} komponen nilai) dalam ${durationMs}ms.`
      }
    })

    return {
      executed: true,
      coursesSynced,
      coursesFailed,
      totalItems,
      totalComponents,
      durationMs
    }
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err)
    console.error('[Auto-Sync] Error:', err)
    await prisma.syncLog.create({
      data: {
        resource: 'GRADE',
        status: 'FAILED',
        message: `[Auto-Sync] Gagal menjalankan sinkronisasi otomatis: ${errorMsg}`
      }
    }).catch(() => {})

    return {
      executed: true,
      reason: errorMsg,
      coursesSynced: 0,
      coursesFailed: 1,
      durationMs: Date.now() - startTime
    }
  } finally {
    isAutoSyncRunning = false
  }
}
