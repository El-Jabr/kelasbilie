import { prisma } from '../../utils/db'
import { requireRole } from '../../utils/auth'
import { calculateGradeSummary } from '../../utils/grades'
import { logActivity } from '../../utils/logger'

export default defineEventHandler(async (event) => {
  const user = requireRole(event, ['SUPER_ADMIN', 'ADMIN', 'TEACHER'])

  const body = await readBody(event)
  const rawItems = Array.isArray(body?.items) ? body.items : [body]
  const courseId = body?.courseId ? Number(body.courseId) : undefined

  if (!rawItems.length || !rawItems[0]?.studentId || (!rawItems[0]?.gradeItemId && !rawItems[0]?.virtualType)) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Data nilai tidak valid.'
    })
  }

  // Resolve virtualType (STS_PILGAN, STS_ESSAI, SAS_PILGAN, SAS_ESSAI) -> ensure GradeItem exists
  const virtualItemIdCache = new Map<string, number>()

  async function resolveVirtualGradeItem(virtualType: string, targetCourseId: number): Promise<number> {
    const cacheKey = `${targetCourseId}_${virtualType}`
    if (virtualItemIdCache.has(cacheKey)) {
      return virtualItemIdCache.get(cacheKey)!
    }

    const configMap: Record<string, { category: 'STS' | 'SAS', itemType: string, name: string, isEssay: boolean }> = {
      STS_PILGAN: { category: 'STS', itemType: 'manual_pilgan', name: 'STS Pilgan', isEssay: false },
      STS_ESSAI: { category: 'STS', itemType: 'manual_essay', name: 'STS Essai', isEssay: true },
      SAS_PILGAN: { category: 'SAS', itemType: 'manual_pilgan', name: 'SAS Pilgan', isEssay: false },
      SAS_ESSAI: { category: 'SAS', itemType: 'manual_essay', name: 'SAS Essai', isEssay: true }
    }

    const cfg = configMap[virtualType]
    if (!cfg) {
      throw createError({ statusCode: 400, statusMessage: `Tipe item nilai tidak dikenal: ${virtualType}` })
    }

    const existingItems = await prisma.gradeItem.findMany({
      where: { courseId: targetCourseId, category: cfg.category },
      orderBy: { id: 'asc' }
    })

    const isEssai = (g: { itemType?: string | null, name?: string | null }) => {
      if (g.itemType === 'manual_essay') return true
      const upper = (g.name || '').toUpperCase()
      return upper.includes('ESSAI') || upper.includes('ESSAY') || upper.includes('URAIAN')
    }

    const matched = cfg.isEssay
      ? existingItems.find(g => isEssai(g))
      : (existingItems.find(g => !isEssai(g) && g.id > 0) || existingItems.find(g => !isEssai(g)))

    if (matched) {
      virtualItemIdCache.set(cacheKey, matched.id)
      return matched.id
    }

    const minItem = await prisma.gradeItem.findFirst({ orderBy: { id: 'asc' } })
    const newId = minItem && minItem.id < 0 ? minItem.id - 1 : -1

    const created = await prisma.gradeItem.create({
      data: {
        id: newId,
        courseId: targetCourseId,
        name: cfg.name,
        category: cfg.category,
        itemType: cfg.itemType
      }
    })

    virtualItemIdCache.set(cacheKey, created.id)
    return created.id
  }

  // Normalize all items to concrete gradeItemId
  const items: Array<{ studentId: string, gradeItemId: number, score: number | null }> = []
  for (const raw of rawItems) {
    const studentId = String(raw.studentId)
    let gradeItemId = raw.gradeItemId ? Number(raw.gradeItemId) : 0
    if (!gradeItemId && raw.virtualType) {
      const targetCourseId = Number(raw.courseId || courseId)
      if (!targetCourseId) {
        throw createError({ statusCode: 400, statusMessage: 'courseId wajib diisi untuk item STS/SAS manual.' })
      }
      gradeItemId = await resolveVirtualGradeItem(String(raw.virtualType), targetCourseId)
    }
    if (!gradeItemId) continue
    const score = raw.score === null || raw.score === undefined || raw.score === '' ? null : Number(raw.score)
    items.push({ studentId, gradeItemId, score })
  }

  if (!items.length) {
    return { success: true, message: 'Tidak ada nilai untuk disimpan.', data: [] }
  }

  // 1. Fetch unique student IDs & gradeItem IDs to get existing scores and metadata
  const studentIds = Array.from(new Set<string>(items.map(i => i.studentId)))
  const gradeItemIds = Array.from(new Set<number>(items.map(i => i.gradeItemId)))

  const [existingComponents, students, gradeItems] = await Promise.all([
    prisma.gradeComponent.findMany({
      where: {
        studentId: { in: studentIds },
        gradeItemId: { in: gradeItemIds }
      }
    }),
    prisma.student.findMany({
      where: { id: { in: studentIds } },
      include: { user: { select: { fullname: true } } }
    }),
    prisma.gradeItem.findMany({
      where: { id: { in: gradeItemIds } }
    })
  ])

  const existingMap = new Map<string, number>()
  existingComponents.forEach((c) => {
    existingMap.set(`${c.studentId}_${c.gradeItemId}`, c.score)
  })

  const studentMap = new Map<string, string>()
  students.forEach((s: any) => {
    studentMap.set(s.id, s.user?.fullname || 'Siswa')
  })

  const gradeItemMap = new Map<number, string>()
  gradeItems.forEach((g) => {
    gradeItemMap.set(g.id, g.name)
  })

  // 2. Perform upserts/deletes and track actual changes
  const results = []
  const changes: Array<{
    studentName: string
    itemName: string
    oldScore: number | null
    newScore: number | null
  }> = []

  for (const item of items) {
    const studentId = String(item.studentId)
    const gradeItemId = Number(item.gradeItemId)
    const mapKey = `${studentId}_${gradeItemId}`
    const oldScore = existingMap.has(mapKey) ? existingMap.get(mapKey)! : null

    if (item.score === null) {
      if (oldScore !== null) {
        await prisma.gradeComponent.deleteMany({
          where: { studentId, gradeItemId }
        })
        changes.push({
          studentName: studentMap.get(studentId) || 'Siswa',
          itemName: gradeItemMap.get(gradeItemId) || `Item #${gradeItemId}`,
          oldScore,
          newScore: null
        })
      }
      continue
    }

    const score = Number(item.score)

    // Check if value actually changed or is new
    if (oldScore === null || oldScore !== score) {
      changes.push({
        studentName: studentMap.get(studentId) || 'Siswa',
        itemName: gradeItemMap.get(gradeItemId) || `Item #${gradeItemId}`,
        oldScore,
        newScore: score
      })
    }

    const updated = await prisma.gradeComponent.upsert({
      where: {
        studentId_gradeItemId: {
          studentId,
          gradeItemId
        }
      },
      update: {
        score,
        isManual: true,
        lastSync: new Date()
      },
      create: {
        studentId,
        gradeItemId,
        score,
        isManual: true,
        lastSync: new Date()
      }
    })
    results.push(updated)
  }

  // 3. Auto-calculate summary if teachingId & semesterId provided
  let subjectName = 'Mapel'
  let className = ''

  if (body?.teachingId && body?.semesterId) {
    try {
      await calculateGradeSummary(body.teachingId, body.semesterId)
    } catch (e) {
      console.error('Auto calculate grade summary error:', e)
    }

    const teaching = await prisma.teachingAssignment.findUnique({
      where: { id: body.teachingId },
      include: { subject: true, classroom: true }
    })
    if (teaching) {
      subjectName = teaching.subject?.name || 'Mapel'
      className = teaching.classroom?.name ? `Kelas ${teaching.classroom.name}` : ''
    }
  }

  // 4. Build detailed activity description based on actual changes
  const classLabel = className ? ` (${className})` : ''
  let logDescription = ''

  if (changes.length === 0) {
    logDescription = `Simpan nilai ${subjectName}${classLabel} - Tidak ada perubahan data`
  } else if (changes.length === 1 && changes[0]) {
    const c = changes[0]
    const oldStr = c.oldScore !== null ? c.oldScore : '-'
    logDescription = `Edit nilai ${subjectName}${classLabel} - ${c.studentName}: ${c.itemName} (${oldStr} ➔ ${c.newScore})`
  } else if (changes.length <= 3) {
    const detailList = changes.map((c) => {
      const oldStr = c.oldScore !== null ? c.oldScore : '-'
      return `${c.studentName} [${c.itemName}: ${oldStr} ➔ ${c.newScore}]`
    }).join(', ')
    logDescription = `Edit nilai ${subjectName}${classLabel} - ${detailList}`
  } else {
    const detailList = changes.slice(0, 3).map((c) => {
      const oldStr = c.oldScore !== null ? c.oldScore : '-'
      return `${c.studentName} (${c.itemName}: ${oldStr} ➔ ${c.newScore})`
    }).join(', ')
    logDescription = `Edit ${changes.length} entri nilai ${subjectName}${classLabel}: ${detailList}, dll.`
  }

  await logActivity({
    event,
    userId: user.id,
    userName: user.fullname,
    category: 'GRADE',
    action: 'UPDATE_GRADE_MANUAL',
    description: logDescription,
    status: 'SUCCESS'
  })

  return {
    success: true,
    message: 'Nilai berhasil disimpan.',
    data: results
  }
})
