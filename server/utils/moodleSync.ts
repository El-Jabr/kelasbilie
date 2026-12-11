import { prisma } from './db'
import { MoodleService, type MoodleGradeItem } from './moodle'
import { calculateGradeSummary } from './grades'

/**
 * Helper eksekusi async task secara paralel dengan batas concurrency
 * agar tetap cepat namun aman untuk connection pool database & server Moodle.
 */
async function runInBatches<T>(items: T[], batchSize: number, fn: (item: T) => Promise<unknown>) {
  for (let i = 0; i < items.length; i += batchSize) {
    await Promise.all(items.slice(i, i + batchSize).map(fn))
  }
}

/**
 * Menentukan GradeCategory (PH, STS, SAS) berdasarkan nama Grade Item dari Moodle.
 */
export function mapGradeCategory(itemName: string | null): 'PH' | 'STS' | 'SAS' {
  if (!itemName) return 'PH'
  const nameUpper = itemName.toUpperCase().replace(/\s+/g, ' ').trim()

  if (
    nameUpper.includes('STS')
    || /\b(PTS|UTS)\b/.test(nameUpper)
    || nameUpper.includes('TENGAH SEMESTER')
    || /\bMID\b/.test(nameUpper)
  ) {
    return 'STS'
  }
  if (
    nameUpper.includes('SAS')
    || /\b(SAT|PAS|PAT|UAS)\b/.test(nameUpper)
    || nameUpper.includes('AKHIR SEMESTER')
    || nameUpper.includes('AKHIR TAHUN')
    || /\bFINAL\b/.test(nameUpper)
  ) {
    return 'SAS'
  }
  if (nameUpper.includes('PH') || nameUpper.includes('HARIAN') || nameUpper.includes('ULANGAN') || nameUpper.includes('QUIZ')) {
    return 'PH'
  }
  return 'PH'
}

/**
 * Mengecek apakah sebuah GradeItem adalah komponen Essai/Esai/Uraian.
 */
export function isEssaiGradeItem(item: { itemType?: string | null, name?: string | null }): boolean {
  if (item.itemType === 'manual_essay') return true
  const upper = (item.name || '').toUpperCase()
  return upper.includes('ESSAI') || upper.includes('ESAI') || upper.includes('ESSAY') || upper.includes('URAIAN')
}

/**
 * Memilih item Pilgan dan Essai terbaik dari sekumpulan item STS atau SAS.
 * Memprioritaskan item dengan kata kunci PILGAN/PILIHAN GANDA & ID terbaru (Moodle id > 0).
 */
export function pickExamPilganAndEssai<T extends { id: number, itemType?: string | null, name?: string | null }>(items: T[]): {
  pilganItem: T | null
  essaiItem: T | null
} {
  const sortedNewest = [...items].sort((a, b) => b.id - a.id)

  const essaiCandidates = sortedNewest.filter(g => isEssaiGradeItem(g))
  const nonEssaiCandidates = sortedNewest.filter(g => !isEssaiGradeItem(g))

  const isExplicitPilgan = (g: T) => {
    const upper = (g.name || '').toUpperCase()
    return upper.includes('PILGAN') || upper.includes('PILIHAN GANDA')
  }

  const pilganItem
    = nonEssaiCandidates.find(g => g.id > 0 && isExplicitPilgan(g))
      || nonEssaiCandidates.find(g => g.id > 0)
      || nonEssaiCandidates[0]
      || null

  const essaiItem
    = essaiCandidates.find(g => g.id > 0)
      || essaiCandidates[0]
      || null

  return { pilganItem, essaiItem }
}

export interface SyncCourseGradesResult {
  courseId: number
  courseName: string
  itemCount: number
  componentCount: number
  updatedCount: number
  manualProtectedCount: number
  orphanDeletedCount: number
  durationMs: number
}

/**
 * Menarik GradeItem & GradeComponent dari Moodle untuk 1 course tertentu,
 * dioptimalkan dengan batching & diffing agar super cepat dan tidak menyebabkan 504 timeout.
 */
export async function syncCourseGrades(
  courseId: number,
  options: { writeSyncLog?: boolean, logPrefix?: string } = {}
): Promise<SyncCourseGradesResult> {
  const { writeSyncLog = true, logPrefix = '' } = options
  const startTime = Date.now()

  const course = await prisma.course.findUnique({
    where: { id: courseId },
    select: { id: true, fullname: true }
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

  // 2. Parallel: Upsert semua GradeItem unik + batch-load localUsers & existingComponents
  const validGradeItemIds = Array.from(uniqueItems.keys())

  const [, localUsers, existingComponents] = await Promise.all([
    runInBatches(Array.from(uniqueItems.values()), 10, (item) => {
      const categoryEnum = mapGradeCategory(item.itemname)
      return prisma.gradeItem.upsert({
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
    }),
    moodleUserIds.size > 0
      ? prisma.user.findMany({
          where: { moodleUserId: { in: Array.from(moodleUserIds) } },
          select: {
            moodleUserId: true,
            student: { select: { id: true } }
          }
        })
      : Promise.resolve([]),
    validGradeItemIds.length > 0
      ? prisma.gradeComponent.findMany({
          where: { gradeItemId: { in: validGradeItemIds } },
          select: { id: true, studentId: true, gradeItemId: true, score: true, moodleScore: true, isManual: true }
        })
      : Promise.resolve([])
  ])

  const itemCount = uniqueItems.size

  const moodleIdToStudentId = new Map<number, string>()
  for (const u of localUsers) {
    if (u.moodleUserId !== null && u.student?.id) {
      moodleIdToStudentId.set(u.moodleUserId, u.student.id)
    }
  }

  // 2b. Fallback auto-linking untuk user Moodle yang punya nilai di course ini tapi belum/salah ter-link moodleUserId-nya
  // (misal setelah perbaikan email siswa, atau akun Moodle ganda dari sebelum email diperbaiki)
  const unmatchedWithScores = courseUserGrades.filter((ug) => {
    if (moodleIdToStudentId.has(ug.userid)) return false
    return (ug.gradeitems || []).some(gi => uniqueItems.has(gi.id) && gi.graderaw !== undefined && gi.graderaw !== null)
  })

  if (unmatchedWithScores.length > 0) {
    try {
      const [enrolledUsers, allStudents] = await Promise.all([
        MoodleService.getEnrolledUsers(courseId),
        prisma.student.findMany({
          select: {
            id: true,
            nis: true,
            user: { select: { id: true, email: true, username: true, moodleUserId: true } }
          }
        })
      ])

      const enrolledById = new Map(enrolledUsers.map(eu => [eu.id, eu]))
      const byEmail = new Map<string, typeof allStudents[0]>()
      const byUsername = new Map<string, typeof allStudents[0]>()
      const byNis = new Map<string, typeof allStudents[0]>()

      for (const st of allStudents) {
        if (st.user?.email?.trim()) byEmail.set(st.user.email.trim().toLowerCase(), st)
        if (st.user?.username?.trim()) byUsername.set(st.user.username.trim().toLowerCase(), st)
        if (st.nis?.trim()) byNis.set(st.nis.trim().toLowerCase(), st)
      }

      const linkedStudentIds = new Set(moodleIdToStudentId.values())
      const userRelinks: Array<{ userId: string, moodleUserId: number }> = []

      for (const ug of unmatchedWithScores) {
        const mUser = enrolledById.get(ug.userid)
        if (!mUser) continue

        const matchedStudent
          = (mUser.email?.trim() ? byEmail.get(mUser.email.trim().toLowerCase()) : undefined)
            || (mUser.username?.trim() ? byUsername.get(mUser.username.trim().toLowerCase()) : undefined)
            || (mUser.idnumber?.trim() ? byNis.get(mUser.idnumber.trim().toLowerCase()) : undefined)
            || (mUser.username?.trim() ? byNis.get(mUser.username.trim().toLowerCase()) : undefined)

        // Jika cocok dengan siswa lokal dan siswa tersebut belum termapping dari user Moodle lain di course ini
        if (matchedStudent && !linkedStudentIds.has(matchedStudent.id)) {
          moodleIdToStudentId.set(ug.userid, matchedStudent.id)
          linkedStudentIds.add(matchedStudent.id)

          if (matchedStudent.user && matchedStudent.user.moodleUserId !== ug.userid) {
            userRelinks.push({ userId: matchedStudent.user.id, moodleUserId: ug.userid })
          }
        }
      }

      if (userRelinks.length > 0) {
        await runInBatches(userRelinks, 10, item =>
          prisma.user.update({
            where: { id: item.userId },
            data: { moodleUserId: item.moodleUserId }
          }).catch(() => {})
        )
      }
    } catch (relinkErr) {
      console.warn(`[MoodleSync] Fallback auto-link warning untuk course ${courseId}:`, (relinkErr as Error)?.message)
    }
  }

  const existingCompMap = new Map<string, { id: string, score: number, moodleScore: number | null, isManual: boolean }>()
  for (const comp of existingComponents) {
    existingCompMap.set(`${comp.studentId}:${comp.gradeItemId}`, {
      id: comp.id,
      score: comp.score,
      moodleScore: comp.moodleScore,
      isManual: comp.isManual
    })
  }

  // 3. Diffing GradeComponent: hanya tulis ke DB jika baru atau nilainya berubah!
  let componentCount = 0
  let manualProtectedCount = 0
  const syncedStudentIds = new Set<string>()
  const now = new Date()

  const manualUpdates: Array<{ id: string, moodleScore: number }> = []
  const autoUpserts: Array<{ studentId: string, gradeItemId: number, score: number }> = []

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
        manualProtectedCount++
        if (existing.moodleScore !== scoreVal) {
          manualUpdates.push({ id: existing.id, moodleScore: scoreVal })
        }
        continue
      }

      componentCount++
      if (!existing || existing.score !== scoreVal || existing.moodleScore !== scoreVal) {
        autoUpserts.push({ studentId, gradeItemId: item.id, score: scoreVal })
      }
    }
  }

  // 4. Eksekusi perubahan secara paralel dalam batch kecil
  await Promise.all([
    runInBatches(manualUpdates, 10, u =>
      prisma.gradeComponent.update({
        where: { id: u.id },
        data: { moodleScore: u.moodleScore, lastSync: now }
      })
    ),
    runInBatches(autoUpserts, 10, u =>
      prisma.gradeComponent.upsert({
        where: {
          studentId_gradeItemId: {
            studentId: u.studentId,
            gradeItemId: u.gradeItemId
          }
        },
        create: {
          studentId: u.studentId,
          gradeItemId: u.gradeItemId,
          score: u.score,
          moodleScore: u.score,
          isManual: false,
          lastSync: now
        },
        update: {
          score: u.score,
          moodleScore: u.score,
          lastSync: now
        }
      })
    )
  ])

  const updatedCount = manualUpdates.length + autoUpserts.length

  // 5. Strict Mirror Cleanup (hanya item dari Moodle id > 0 dan jika usergrades > 0)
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

  // 5b. Koreksi otomatis kategori untuk semua GradeItem lokal di course ini berdasarkan kata kunci nama
  const allLocalItemsAfterSync = await prisma.gradeItem.findMany({
    where: { courseId },
    select: { id: true, name: true, category: true }
  })
  const itemsToRecategorize = allLocalItemsAfterSync
    .map(item => ({ id: item.id, expected: mapGradeCategory(item.name), current: item.category }))
    .filter(item => item.current !== item.expected)

  if (itemsToRecategorize.length > 0) {
    await runInBatches(itemsToRecategorize, 10, item =>
      prisma.gradeItem.update({
        where: { id: item.id },
        data: { category: item.expected }
      })
    )
  }

  // 6. Hitung ulang GradeSummary & bersihkan AI Analysis Cache terkait (paralel)
  const teachings = await prisma.teachingAssignment.findMany({
    where: { courseId },
    select: { id: true, classroomId: true, semesterId: true }
  })

  await Promise.all([
    ...teachings.map(async (teaching) => {
      await calculateGradeSummary(teaching.id, teaching.semesterId)
      await prisma.aiAnalysisCache.deleteMany({
        where: {
          OR: [
            { type: 'class', refId: teaching.classroomId, semesterId: teaching.semesterId },
            { type: 'subject', refId: teaching.id, semesterId: teaching.semesterId }
          ]
        }
      })
    }),
    syncedStudentIds.size > 0
      ? prisma.aiAnalysisCache.deleteMany({
          where: {
            type: 'student',
            refId: { in: Array.from(syncedStudentIds) }
          }
        })
      : Promise.resolve(),
    prisma.course.update({
      where: { id: courseId },
      data: { lastSync: now }
    })
  ])

  const durationMs = Date.now() - startTime

  if (writeSyncLog) {
    const prefix = logPrefix ? `${logPrefix} ` : ''
    const message = `${prefix}Berhasil menyingkronkan course "${course.fullname}": ${itemCount} grade item, ${componentCount} komponen nilai (${updatedCount} diperbarui) dalam ${durationMs}ms.`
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
    updatedCount,
    manualProtectedCount,
    orphanDeletedCount,
    durationMs
  }
}

/**
 * Menentukan daftar course aktif yang perlu disinkronkan nilainya:
 * 1. Prioritas: Course yang terhubung dengan TeachingAssignment pada semester aktif
 * 2. Fallback 1: Semua course yang memiliki TeachingAssignment
 * 3. Fallback 2: Course yang sudah memiliki Enrollment atau GradeItem
 */
export async function getActiveGradeSyncCourseIds(): Promise<number[]> {
  const activeSemester = await prisma.semester.findFirst({ where: { isActive: true }, select: { id: true } })
  const teachings = await prisma.teachingAssignment.findMany({
    where: activeSemester ? { semesterId: activeSemester.id } : undefined,
    select: { courseId: true }
  })

  let targetCourseIds = Array.from(new Set(teachings.map(t => t.courseId)))

  if (targetCourseIds.length === 0 && activeSemester) {
    const allTeachings = await prisma.teachingAssignment.findMany({ select: { courseId: true } })
    targetCourseIds = Array.from(new Set(allTeachings.map(t => t.courseId)))
  }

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

  return targetCourseIds
}

export interface BatchSyncGradesResult {
  totalTargetCourses: number
  coursesSynced: number
  coursesFailed: number
  totalItems: number
  totalComponents: number
  totalUpdated: number
  durationMs: number
}

/**
 * Menjalankan sinkronisasi nilai untuk banyak course secara paralel terbatas (concurrency = 4)
 * agar selesai cepat tanpa memicu 504 Gateway Timeout.
 */
export async function syncTargetCoursesGrades(options: { courseIds?: number[], concurrency?: number } = {}): Promise<BatchSyncGradesResult> {
  const startTime = Date.now()
  const concurrency = options.concurrency ?? 4
  const targetCourseIds = options.courseIds ?? await getActiveGradeSyncCourseIds()

  let coursesSynced = 0
  let coursesFailed = 0
  let totalItems = 0
  let totalComponents = 0
  let totalUpdated = 0

  await runInBatches(targetCourseIds, concurrency, async (cId) => {
    try {
      const res = await syncCourseGrades(cId, { writeSyncLog: false })
      coursesSynced++
      totalItems += res.itemCount
      totalComponents += res.componentCount
      totalUpdated += res.updatedCount
    } catch (err) {
      coursesFailed++
      console.warn(`[MoodleSync] Gagal sync nilai course ID ${cId}:`, (err as Error)?.message)
    }
  })

  return {
    totalTargetCourses: targetCourseIds.length,
    coursesSynced,
    coursesFailed,
    totalItems,
    totalComponents,
    totalUpdated,
    durationMs: Date.now() - startTime
  }
}

/**
 * Sinkronisasi seluruh kategori course dari Moodle secara paralel.
 */
export async function syncMoodleCategories(): Promise<{ count: number, durationMs: number }> {
  const startTime = Date.now()
  const categories = await MoodleService.getCategories()

  await runInBatches(categories, 10, cat =>
    prisma.courseCategory.upsert({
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
  )

  return { count: categories.length, durationMs: Date.now() - startTime }
}

/**
 * Sinkronisasi seluruh course dari Moodle dengan batching & diffing (menghindari N+1 timeout).
 */
export async function syncMoodleCourses(): Promise<{ count: number, updatedCount: number, deletedCount: number, durationMs: number }> {
  const startTime = Date.now()
  const [courses, existingCats, existingCourses] = await Promise.all([
    MoodleService.getCourses(),
    prisma.courseCategory.findMany({ select: { id: true } }),
    prisma.course.findMany({ select: { id: true, fullname: true, shortname: true, categoryId: true, visible: true } })
  ])

  const existingCatIds = new Set(existingCats.map(c => c.id))
  const missingCatIds = Array.from(new Set(courses.map(c => c.categoryid).filter(id => !existingCatIds.has(id))))

  if (missingCatIds.length > 0) {
    await prisma.courseCategory.createMany({
      data: missingCatIds.map(id => ({ id, name: `Category ${id}`, depth: 1 })),
      skipDuplicates: true
    })
  }

  const existingCourseMap = new Map(existingCourses.map(c => [c.id, c]))
  const now = new Date()

  // Diffing: hanya upsert course yang baru atau datanya berubah
  const coursesToUpsert = courses.filter((c) => {
    const prev = existingCourseMap.get(c.id)
    if (!prev) return true
    return prev.fullname !== c.fullname
      || prev.shortname !== c.shortname
      || prev.categoryId !== c.categoryid
      || prev.visible !== (c.visible === 1)
  })

  await runInBatches(coursesToUpsert, 10, course =>
    prisma.course.upsert({
      where: { id: course.id },
      create: {
        id: course.id,
        fullname: course.fullname,
        shortname: course.shortname,
        categoryId: course.categoryid,
        visible: course.visible === 1,
        lastSync: now
      },
      update: {
        fullname: course.fullname,
        shortname: course.shortname,
        categoryId: course.categoryid,
        visible: course.visible === 1,
        lastSync: now
      }
    })
  )

  // Mirror cleanup: hapus course lokal yang sudah dihapus di Moodle
  const moodleCourseIds = new Set(courses.map(c => c.id))
  const orphanIds = existingCourses.map(c => c.id).filter(id => !moodleCourseIds.has(id))
  let deletedCount = 0

  if (orphanIds.length > 0) {
    await prisma.enrollment.deleteMany({ where: { courseId: { in: orphanIds } } })

    const gradeItems = await prisma.gradeItem.findMany({
      where: { courseId: { in: orphanIds } },
      select: { id: true }
    })
    const gItemIds = gradeItems.map(g => g.id)
    if (gItemIds.length > 0) {
      await prisma.gradeComponent.deleteMany({ where: { gradeItemId: { in: gItemIds } } })
      await prisma.gradeItem.deleteMany({ where: { id: { in: gItemIds } } })
    }

    const teachingsToDelete = await prisma.teachingAssignment.findMany({
      where: { courseId: { in: orphanIds } },
      select: { id: true }
    })
    const tIds = teachingsToDelete.map(t => t.id)
    if (tIds.length > 0) {
      await prisma.gradeSummary.deleteMany({ where: { teachingId: { in: tIds } } })
      await prisma.teachingAssignment.deleteMany({ where: { id: { in: tIds } } })
    }

    const deleteRes = await prisma.course.deleteMany({ where: { id: { in: orphanIds } } })
    deletedCount = deleteRes.count
  }

  return {
    count: courses.length,
    updatedCount: coursesToUpsert.length,
    deletedCount,
    durationMs: Date.now() - startTime
  }
}

/**
 * Sinkronisasi enrollment siswa dari Moodle untuk course aktif secara paralel (concurrency=4)
 * dengan in-memory O(1) user matching dan bulk createMany (menggantikan ribuan query N+1).
 */
export async function syncMoodleEnrollments(options: { courseIds?: number[], concurrency?: number } = {}): Promise<{
  totalTargetCourses: number
  coursesSynced: number
  count: number
  linkedUsers: number
  durationMs: number
}> {
  const startTime = Date.now()
  const concurrency = options.concurrency ?? 4
  const targetCourseIds = options.courseIds ?? await getActiveGradeSyncCourseIds()

  if (targetCourseIds.length === 0) {
    return { totalTargetCourses: 0, coursesSynced: 0, count: 0, linkedUsers: 0, durationMs: Date.now() - startTime }
  }

  // 1. Pre-load SEMUA user lokal sekali saja untuk O(1) matching (0 query per user di loop!)
  const allLocalUsers = await prisma.user.findMany({
    select: {
      id: true,
      username: true,
      email: true,
      moodleUserId: true,
      student: { select: { id: true, nis: true } }
    }
  })

  type LocalUserLite = typeof allLocalUsers[0]
  const byMoodleId = new Map<number, LocalUserLite>()
  const byEmail = new Map<string, LocalUserLite>()
  const byUsername = new Map<string, LocalUserLite>()
  const byNis = new Map<string, LocalUserLite>()

  for (const u of allLocalUsers) {
    if (u.moodleUserId !== null) byMoodleId.set(u.moodleUserId, u)
    if (u.email?.trim()) byEmail.set(u.email.trim().toLowerCase(), u)
    if (u.username?.trim()) byUsername.set(u.username.trim().toLowerCase(), u)
    if (u.student?.nis?.trim()) byNis.set(u.student.nis.trim().toLowerCase(), u)
  }

  const enrollmentsToCreate: Array<{ studentId: string, courseId: number }> = []
  const usersToLink = new Map<string, number>() // localUserId -> moodleUserId
  const claimedMoodleIds = new Set<number>(byMoodleId.keys())
  let coursesSynced = 0

  // 2. Fetch enrolled users per course secara paralel terbatas
  await runInBatches(targetCourseIds, concurrency, async (courseId) => {
    try {
      const enrolledUsers = await MoodleService.getEnrolledUsers(courseId)
      coursesSynced++

      for (const mUser of enrolledUsers) {
        let localUser = byMoodleId.get(mUser.id)
        if (!localUser && mUser.email?.trim()) {
          localUser = byEmail.get(mUser.email.trim().toLowerCase())
        }
        if (!localUser && mUser.username?.trim()) {
          localUser = byUsername.get(mUser.username.trim().toLowerCase())
        }
        if (!localUser && mUser.idnumber?.trim()) {
          localUser = byNis.get(mUser.idnumber.trim().toLowerCase())
        }
        if (!localUser && mUser.username?.trim()) {
          localUser = byNis.get(mUser.username.trim().toLowerCase())
        }

        if (localUser) {
          if (localUser.moodleUserId === null && !claimedMoodleIds.has(mUser.id) && !usersToLink.has(localUser.id)) {
            usersToLink.set(localUser.id, mUser.id)
            claimedMoodleIds.add(mUser.id)
          }
          if (localUser.student?.id) {
            enrollmentsToCreate.push({ studentId: localUser.student.id, courseId })
          }
        }
      }
    } catch (e: unknown) {
      console.warn(`[MoodleSync] Gagal fetch enrollment course ID ${courseId}:`, (e as Error)?.message)
    }
  })

  // 3. Auto-link moodleUserId & bulk insert enrollments dalam 1 query createMany
  await Promise.all([
    runInBatches(Array.from(usersToLink.entries()), 10, ([userId, moodleUserId]) =>
      prisma.user.update({ where: { id: userId }, data: { moodleUserId } }).catch(() => {})
    ),
    enrollmentsToCreate.length > 0
      ? prisma.enrollment.createMany({
          data: enrollmentsToCreate,
          skipDuplicates: true
        })
      : Promise.resolve()
  ])

  return {
    totalTargetCourses: targetCourseIds.length,
    coursesSynced,
    count: enrollmentsToCreate.length,
    linkedUsers: usersToLink.size,
    durationMs: Date.now() - startTime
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
 * menjalankan sinkronisasi nilai Moodle secara otomatis untuk seluruh course aktif.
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
    const targetCourseIds = await getActiveGradeSyncCourseIds()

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

    const batchRes = await syncTargetCoursesGrades({ courseIds: targetCourseIds, concurrency: 4 })
    lastAutoSyncAt = Date.now()

    await prisma.syncLog.create({
      data: {
        resource: 'GRADE',
        status: batchRes.coursesFailed > 0 && batchRes.coursesSynced === 0 ? 'FAILED' : 'SUCCESS',
        message: `[Auto-Sync] Selesai menarik nilai dari ${batchRes.coursesSynced}/${batchRes.totalTargetCourses} course (${batchRes.totalItems} grade item, ${batchRes.totalComponents} komponen nilai, ${batchRes.totalUpdated} diperbarui) dalam ${batchRes.durationMs}ms.`
      }
    })

    return {
      executed: true,
      coursesSynced: batchRes.coursesSynced,
      coursesFailed: batchRes.coursesFailed,
      totalItems: batchRes.totalItems,
      totalComponents: batchRes.totalComponents,
      durationMs: batchRes.durationMs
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
