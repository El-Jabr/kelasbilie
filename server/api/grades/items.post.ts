import { prisma } from '../../utils/db'
import { requireRole } from '../../utils/auth'

export default defineEventHandler(async (event) => {
  const user = requireRole(event, ['SUPER_ADMIN', 'ADMIN', 'TEACHER'])

  const body = await readBody<{
    courseId: number
    name: string
    category?: 'PH' | 'STS' | 'SAS' | 'SAT'
  }>(event)

  if (!body?.courseId || !body?.name?.trim()) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Course ID dan Nama Item Nilai wajib diisi.'
    })
  }

  const course = await prisma.course.findUnique({
    where: { id: body.courseId },
    include: {
      teachings: {
        include: {
          subject: true,
          classroom: true
        }
      }
    }
  })

  if (!course) {
    throw createError({
      statusCode: 404,
      statusMessage: 'Mata pelajaran / Course tidak ditemukan.'
    })
  }

  const rawCat = body.category
  const category: 'PH' | 'STS' | 'SAS' = rawCat === 'SAT' ? 'SAS' : (rawCat || 'PH')
  const cleanName = body.name.trim()

  // Find min negative ID to avoid collisions for manual grade items
  const minItem = await prisma.gradeItem.findFirst({
    orderBy: { id: 'asc' }
  })

  let newId = -1
  if (minItem && minItem.id < 0) {
    newId = minItem.id - 1
  }

  const newItem = await prisma.gradeItem.create({
    data: {
      id: newId,
      courseId: body.courseId,
      name: cleanName,
      category: category,
      itemType: 'manual'
    }
  })

  const firstTeaching = course.teachings[0]
  const subjectName = firstTeaching?.subject?.name || course.fullname
  const className = course.teachings.length > 0
    ? ` (Kelas ${course.teachings.map(t => t.classroom?.name).filter(Boolean).join(', ')})`
    : ''

  await prisma.syncLog.create({
    data: {
      resource: 'GRADE',
      status: 'SUCCESS',
      message: `Tambah Item Nilai Manual [${cleanName}] (${category}) - ${subjectName}${className} oleh ${user.fullname}`
    }
  })

  return {
    success: true,
    message: `Item Nilai [${cleanName}] berhasil ditambahkan.`,
    data: newItem
  }
})
