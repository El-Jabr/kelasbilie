import { prisma } from '../../utils/db'
import { requireRole } from '../../utils/auth'
import { mapGradeCategory, pickExamPilganAndEssai } from '../../utils/moodleSync'

export default defineEventHandler(async (event) => {
  requireRole(event, ['SUPER_ADMIN', 'ADMIN', 'TEACHER'])

  try {
    const query = getQuery(event)
    const teachingId = query.teachingId as string
    const semesterId = query.semesterId as string

    if (!teachingId) {
      throw createError({
        statusCode: 400,
        statusMessage: 'Parameter teachingId wajib diisi.'
      })
    }

    const teaching = await prisma.teachingAssignment.findUnique({
      where: { id: teachingId }
    })

    if (!teaching) {
      throw createError({
        statusCode: 404,
        statusMessage: 'Penugasan mengajar tidak ditemukan.'
      })
    }

    const targetSemesterId = semesterId || teaching.semesterId

    // 1. Parallel: Ambil siswa kelas, gradeItems course, dan gradeSummary
    const [studentClasses, allItems, summaries] = await Promise.all([
      prisma.studentClass.findMany({
        where: {
          classroomId: teaching.classroomId,
          semesterId: targetSemesterId,
          student: { user: { isActive: true } }
        },
        include: {
          student: {
            include: {
              user: {
                select: {
                  fullname: true,
                  username: true,
                  email: true
                }
              }
            }
          }
        },
        orderBy: {
          student: {
            user: {
              fullname: 'asc'
            }
          }
        }
      }),
      teaching.courseId
        ? prisma.gradeItem.findMany({
            where: { courseId: teaching.courseId },
            orderBy: { id: 'asc' }
          })
        : Promise.resolve([]),
      prisma.gradeSummary.findMany({
        where: {
          teachingId,
          semesterId: targetSemesterId
        }
      })
    ])

    const studentIds = studentClasses.map(sc => sc.studentId)
    const itemIds = allItems.map(g => g.id)

    const components = (studentIds.length > 0 && itemIds.length > 0)
      ? await prisma.gradeComponent.findMany({
          where: {
            studentId: { in: studentIds },
            gradeItemId: { in: itemIds }
          },
          select: { studentId: true, gradeItemId: true, score: true }
        })
      : []

    // Klasifikasi PH, STS (Pilgan/Essai), SAS (Pilgan/Essai)
    const normalizedItems = allItems.map((g) => {
      const detected = mapGradeCategory(g.name)
      const effectiveCategory = detected !== 'PH' ? detected : (g.category || 'PH')
      return { ...g, category: effectiveCategory }
    })

    const phItems = normalizedItems.filter(g => g.category === 'PH')
    const stsItems = normalizedItems.filter(g => g.category === 'STS')
    const sasItems = normalizedItems.filter(g => g.category === 'SAS')

    const { pilganItem: stsPilganItem, essaiItem: stsEssaiItem } = pickExamPilganAndEssai(stsItems)
    const { pilganItem: sasPilganItem, essaiItem: sasEssaiItem } = pickExamPilganAndEssai(sasItems)

    const compMap = new Map<string, number>()
    for (const c of components) {
      compMap.set(`${c.studentId}_${c.gradeItemId}`, c.score)
    }

    const summaryMap = new Map<string, number>()
    for (const s of summaries) {
      summaryMap.set(`${s.studentId}_${s.category}`, s.score)
    }

    // 2. Gabungkan seluruh siswa dengan nilai rincian & rekapnya
    const resultList = studentClasses.map((sc) => {
      const sid = sc.studentId

      // Average PH (null jika tidak ada item PH atau belum ada skor PH)
      const phValues: number[] = []
      for (const gi of phItems) {
        const val = compMap.get(`${sid}_${gi.id}`)
        if (val !== undefined && val !== null) phValues.push(Math.round(val))
      }
      const ph = phItems.length > 0 && phValues.length > 0
        ? Math.round(phValues.reduce((a, b) => a + b, 0) / phValues.length)
        : null

      // STS Pilgan & Essai
      const stsPilganRaw = stsPilganItem ? compMap.get(`${sid}_${stsPilganItem.id}`) : undefined
      const stsEssaiRaw = stsEssaiItem ? compMap.get(`${sid}_${stsEssaiItem.id}`) : undefined
      const stsPilganScore = stsPilganRaw !== undefined ? Math.round(stsPilganRaw) : null
      const stsEssaiScore = stsEssaiRaw !== undefined ? Math.round(stsEssaiRaw) : null
      const stsParts = [stsPilganScore, stsEssaiScore].filter((v): v is number => v !== null)
      const sts = stsParts.length > 0
        ? Math.round(stsParts.reduce((a, b) => a + b, 0) / stsParts.length)
        : (summaryMap.has(`${sid}_STS`) ? Math.round(summaryMap.get(`${sid}_STS`)!) : null)

      // SAS Pilgan & Essai
      const sasPilganRaw = sasPilganItem ? compMap.get(`${sid}_${sasPilganItem.id}`) : undefined
      const sasEssaiRaw = sasEssaiItem ? compMap.get(`${sid}_${sasEssaiItem.id}`) : undefined
      const sasPilganScore = sasPilganRaw !== undefined ? Math.round(sasPilganRaw) : null
      const sasEssaiScore = sasEssaiRaw !== undefined ? Math.round(sasEssaiRaw) : null
      const sasParts = [sasPilganScore, sasEssaiScore].filter((v): v is number => v !== null)
      const sas = sasParts.length > 0
        ? Math.round(sasParts.reduce((a, b) => a + b, 0) / sasParts.length)
        : (summaryMap.has(`${sid}_SAS`) ? Math.round(summaryMap.get(`${sid}_SAS`)!) : null)

      // Formula 50% PH + 25% STS + 25% SAS
      let finalScore: number | null = null
      if (ph !== null || sts !== null || sas !== null) {
        const p = ph ?? 0
        const st = sts ?? p
        const sa = sas ?? p
        finalScore = Math.round((p * 0.50) + (st * 0.25) + (sa * 0.25))
      }

      return {
        studentId: sc.student.id,
        nis: sc.student.nis,
        fullname: sc.student.user?.fullname || '-',
        username: sc.student.user?.username || '-',
        grades: {
          PH: ph,
          STS: sts,
          SAS: sas
        },
        stsPilganScore,
        stsEssaiScore,
        sasPilganScore,
        sasEssaiScore,
        finalScore
      }
    })

    return {
      status: 'success',
      data: resultList
    }
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('Error fetching grade summary:', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Gagal mengambil rekap nilai.'
    })
  }
})
