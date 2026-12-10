import { prisma } from './db'
import type { GradeCategory } from '../../prisma/generated/client'

/**
 * Helper eksekusi async task secara paralel dengan batas concurrency agar ramah terhadap connection pool DB.
 */
async function runInBatches<T>(items: T[], batchSize: number, fn: (item: T) => Promise<unknown>) {
  for (let i = 0; i < items.length; i += batchSize) {
    await Promise.all(items.slice(i, i + batchSize).map(fn))
  }
}

/**
 * Menghitung rekapitulasi nilai per kategori (PH, STS, SAS) untuk seluruh siswa
 * dalam sebuah TeachingAssignment pada semester tertentu.
 * Dioptimalkan dengan batch query (O(1) lookup) agar tidak terjadi N+1 / 504 timeout.
 */
export async function calculateGradeSummary(teachingId: string, semesterId: string) {
  // 1. Ambil data TeachingAssignment beserta Course terkait
  const teaching = await prisma.teachingAssignment.findUnique({
    where: { id: teachingId },
    select: {
      id: true,
      courseId: true,
      classroomId: true
    }
  })

  if (!teaching) {
    throw createError({
      statusCode: 404,
      statusMessage: 'TeachingAssignment tidak ditemukan.'
    })
  }

  // 2. Parallel: Ambil GradeItem ber-kategori & daftar siswa kelas
  const [gradeItems, studentClasses] = await Promise.all([
    prisma.gradeItem.findMany({
      where: {
        courseId: teaching.courseId,
        category: { not: null }
      },
      select: { id: true, category: true }
    }),
    prisma.studentClass.findMany({
      where: {
        classroomId: teaching.classroomId,
        semesterId
      },
      select: { studentId: true }
    })
  ])

  if (gradeItems.length === 0) {
    return {
      message: 'Tidak ada GradeItem dengan kategori yang valid pada course ini.',
      calculatedCount: 0
    }
  }

  let studentIds: string[] = Array.from(new Set(studentClasses.map(sc => sc.studentId)))

  if (studentIds.length === 0) {
    const enrollments = await prisma.enrollment.findMany({
      where: { courseId: teaching.courseId },
      select: { studentId: true }
    })
    studentIds = Array.from(new Set(enrollments.map(e => e.studentId)))
  }

  if (studentIds.length === 0) {
    return {
      message: 'Tidak ada siswa yang terdaftar di kelas/course ini.',
      calculatedCount: 0
    }
  }

  const allItemIds = gradeItems.map(item => item.id)
  const itemCategoryMap = new Map<number, GradeCategory>()
  for (const item of gradeItems) {
    if (item.category) itemCategoryMap.set(item.id, item.category)
  }

  // 3. Batch-load SEMUA GradeComponent & GradeSummary eksisting dalam 2 query saja (menggantikan N*6 queries!)
  const [allComponents, existingSummaries] = await Promise.all([
    prisma.gradeComponent.findMany({
      where: {
        studentId: { in: studentIds },
        gradeItemId: { in: allItemIds }
      },
      select: { studentId: true, gradeItemId: true, score: true }
    }),
    prisma.gradeSummary.findMany({
      where: {
        teachingId,
        semesterId,
        studentId: { in: studentIds }
      },
      select: { studentId: true, category: true, score: true }
    })
  ])

  // Kelompokkan skor di memori: `${studentId}_${category}` -> number[]
  const scoreBuckets = new Map<string, number[]>()
  for (const comp of allComponents) {
    const cat = itemCategoryMap.get(comp.gradeItemId)
    if (!cat) continue
    const key = `${comp.studentId}_${cat}`
    const arr = scoreBuckets.get(key)
    if (arr) arr.push(comp.score)
    else scoreBuckets.set(key, [comp.score])
  }

  const existingSummaryMap = new Map<string, number>()
  for (const s of existingSummaries) {
    existingSummaryMap.set(`${s.studentId}_${s.category}`, s.score)
  }

  // 4. Kumpulkan summary yang baru/berubah & hapus summary lama (stale) jika kategori sudah kosong
  const categories: GradeCategory[] = ['PH', 'STS', 'SAS']
  const toUpsert: Array<{ studentId: string, category: GradeCategory, score: number }> = []
  const toDelete: Array<{ studentId: string, category: GradeCategory }> = []
  let calculatedCount = 0

  for (const studentId of studentIds) {
    for (const cat of categories) {
      const scores = scoreBuckets.get(`${studentId}_${cat}`)
      const prevScore = existingSummaryMap.get(`${studentId}_${cat}`)

      if (!scores || scores.length === 0) {
        if (prevScore !== undefined) {
          toDelete.push({ studentId, category: cat })
        }
        continue
      }

      const totalScore = scores.reduce((sum, val) => sum + val, 0)
      const averageScore = Number((totalScore / scores.length).toFixed(2))
      calculatedCount++

      if (prevScore === undefined || prevScore !== averageScore) {
        toUpsert.push({ studentId, category: cat, score: averageScore })
      }
    }
  }

  // 5. Eksekusi delete stale & upsert secara paralel dalam batch kecil
  const now = new Date()
  await Promise.all([
    runInBatches(toDelete, 10, item =>
      prisma.gradeSummary.deleteMany({
        where: {
          studentId: item.studentId,
          teachingId,
          semesterId,
          category: item.category
        }
      })
    ),
    runInBatches(toUpsert, 10, item =>
      prisma.gradeSummary.upsert({
        where: {
          studentId_teachingId_semesterId_category: {
            studentId: item.studentId,
            teachingId,
            semesterId,
            category: item.category
          }
        },
        create: {
          studentId: item.studentId,
          teachingId,
          semesterId,
          category: item.category,
          score: item.score
        },
        update: {
          score: item.score,
          calculatedAt: now
        }
      })
    )
  ])

  return {
    teachingId,
    semesterId,
    studentCount: studentIds.length,
    calculatedCount,
    updatedCount: toUpsert.length
  }
}
