import * as XLSX from 'xlsx'
import JSZip from 'jszip'
import { prisma } from '../../utils/db'
import { requireRole } from '../../utils/auth'
import { mapGradeCategory, pickExamPilganAndEssai } from '../../utils/moodleSync'

function sanitizeFilename(name: string): string {
  return name.replace(/[<>:"/\\|?*]+/g, '_').replace(/\s+/g, '_').trim()
}

function sanitizeSheetName(raw: string, usedNames: Set<string>): string {
  // Excel sheet names: max 31 chars, cannot contain \ / ? * [ ] :
  const base = raw.replace(/[\\/?*[\]:]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 28) || 'Mapel'
  let candidate = base
  let counter = 2
  while (usedNames.has(candidate.toLowerCase())) {
    const suffix = ` (${counter})`
    candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`
    counter++
  }
  usedNames.add(candidate.toLowerCase())
  return candidate
}

function escapeCsvCell(val: unknown): string {
  if (val === null || val === undefined) return ''
  const str = String(val)
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

function rowsToCsv(rows: Array<Array<unknown>>): string {
  return rows.map(row => row.map(escapeCsvCell).join(',')).join('\r\n')
}

interface SubjectSheetData {
  sheetTitle: string
  rows: Array<Array<string | number>>
}

export default defineEventHandler(async (event) => {
  const user = requireRole(event, ['SUPER_ADMIN', 'ADMIN', 'TEACHER'])

  const query = getQuery(event)
  const mode = String(query.mode || 'classroom').toLowerCase() // 'teaching' | 'classroom' | 'all'
  const teachingId = String(query.teachingId || '').trim()
  const classroomId = String(query.classroomId || '').trim()
  const requestedSemesterId = String(query.semesterId || '').trim()
  const format = String(query.format || 'xlsx').toLowerCase() === 'csv' ? 'csv' : 'xlsx'

  if (mode === 'all' && user.role === 'TEACHER') {
    throw createError({
      statusCode: 403,
      statusMessage: 'Akses ditolak. Hanya Admin yang dapat mengexport rekap seluruh kelas.'
    })
  }

  if (mode === 'teaching' && !teachingId) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Parameter teachingId wajib diisi untuk mode rekap guru mapel.'
    })
  }

  if (mode === 'classroom' && (!classroomId || classroomId === 'ALL')) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Pilih kelas terlebih dahulu untuk mode rekap per kelas.'
    })
  }

  // 0. If mode === 'teaching', load and verify ownership
  let targetTeaching: {
    id: string
    classroomId: string
    semesterId: string
    courseId: number
    subject: { id: string, code: string, name: string }
    classroom: { id: string, name: string, level: number }
    teacher: { userId: string, user: { fullname: string } }
    semester: { id: string, type: string, academicYear: { name: string } }
  } | null = null

  if (mode === 'teaching') {
    const found = await prisma.teachingAssignment.findUnique({
      where: { id: teachingId },
      include: {
        subject: { select: { id: true, code: true, name: true } },
        classroom: { select: { id: true, name: true, level: true } },
        teacher: { select: { userId: true, user: { select: { fullname: true } } } },
        semester: { include: { academicYear: { select: { name: true } } } }
      }
    })
    if (!found) {
      throw createError({ statusCode: 404, statusMessage: 'Penugasan mengajar tidak ditemukan.' })
    }
    if (user.role === 'TEACHER' && found.teacher.userId !== user.id) {
      throw createError({
        statusCode: 403,
        statusMessage: 'Akses ditolak. Anda hanya dapat mengexport nilai untuk kelas dan mata pelajaran yang Anda ajar.'
      })
    }
    targetTeaching = found
  }

  // 1. Resolve semester
  let activeSemester = null
  if (targetTeaching) {
    activeSemester = targetTeaching.semester
  } else if (requestedSemesterId && requestedSemesterId !== 'ALL' && requestedSemesterId !== 'ACTIVE') {
    activeSemester = await prisma.semester.findUnique({
      where: { id: requestedSemesterId },
      include: { academicYear: true }
    })
  }
  if (!activeSemester) {
    activeSemester = await prisma.semester.findFirst({
      where: { isActive: true },
      include: { academicYear: true }
    })
  }
  if (!activeSemester) {
    throw createError({ statusCode: 404, statusMessage: 'Semester aktif tidak ditemukan.' })
  }

  const semesterLabel = `${activeSemester.type} ${activeSemester.academicYear?.name || ''}`.trim()
  const sasLabel = activeSemester.type === 'GENAP' ? 'SAT' : 'SAS'

  // 2. Determine target classrooms
  let classrooms: Array<{ id: string, name: string, level: number }> = []
  if (mode === 'teaching' && targetTeaching) {
    classrooms = [targetTeaching.classroom]
  } else if (mode === 'classroom') {
    // Jika TEACHER mengakses mode classroom, wajib terdaftar sebagai Wali Kelas di kelas & semester tersebut
    if (user.role === 'TEACHER') {
      const homeroomAuth = await prisma.homeroomAssignment.findFirst({
        where: {
          classroomId,
          semesterId: activeSemester.id,
          teacher: { userId: user.id }
        },
        select: { id: true }
      })
      if (!homeroomAuth) {
        throw createError({
          statusCode: 403,
          statusMessage: 'Akses ditolak. Anda hanya dapat mengexport seluruh mapel untuk kelas yang Anda ampu sebagai Wali Kelas.'
        })
      }
    }

    const cls = await prisma.classroom.findUnique({
      where: { id: classroomId },
      select: { id: true, name: true, level: true }
    })
    if (!cls) {
      throw createError({ statusCode: 404, statusMessage: 'Kelas tidak ditemukan.' })
    }
    classrooms = [cls]
  } else {
    // Semua kelas yang memiliki siswa aktif pada semester ini
    const activeScs = await prisma.studentClass.findMany({
      where: {
        semesterId: activeSemester.id,
        student: { user: { isActive: true } }
      },
      select: { classroomId: true },
      distinct: ['classroomId']
    })
    const activeClassIds = activeScs.map(sc => sc.classroomId)
    classrooms = await prisma.classroom.findMany({
      where: activeClassIds.length > 0 ? { id: { in: activeClassIds } } : undefined,
      select: { id: true, name: true, level: true },
      orderBy: [{ level: 'asc' }, { name: 'asc' }]
    })
  }

  if (classrooms.length === 0) {
    throw createError({
      statusCode: 404,
      statusMessage: 'Tidak ada kelas dengan siswa aktif pada semester yang dipilih.'
    })
  }

  const classroomIds = classrooms.map(c => c.id)

  // 3. Batch-load seluruh StudentClass aktif, TeachingAssignment, GradeItem, dan GradeComponent
  const [allStudentClasses, allTeachings] = await Promise.all([
    prisma.studentClass.findMany({
      where: {
        classroomId: { in: classroomIds },
        semesterId: activeSemester.id,
        student: { user: { isActive: true } }
      },
      include: {
        student: {
          include: {
            user: { select: { fullname: true, isActive: true } }
          }
        }
      },
      orderBy: {
        student: { user: { fullname: 'asc' } }
      }
    }),
    prisma.teachingAssignment.findMany({
      where: mode === 'teaching' && targetTeaching
        ? { id: targetTeaching.id }
        : {
            classroomId: { in: classroomIds },
            semesterId: activeSemester.id
          },
      include: {
        subject: { select: { id: true, code: true, name: true } },
        teacher: { include: { user: { select: { fullname: true } } } }
      },
      orderBy: {
        subject: { name: 'asc' }
      }
    })
  ])

  const allCourseIds = Array.from(new Set(allTeachings.map(t => t.courseId)))
  const allStudentIds = Array.from(new Set(allStudentClasses.map(sc => sc.studentId)))

  const allGradeItems = allCourseIds.length > 0
    ? await prisma.gradeItem.findMany({
        where: { courseId: { in: allCourseIds } },
        orderBy: { id: 'asc' }
      })
    : []

  const allItemIds = allGradeItems.map(g => g.id)
  const allComponents = (allStudentIds.length > 0 && allItemIds.length > 0)
    ? await prisma.gradeComponent.findMany({
        where: {
          studentId: { in: allStudentIds },
          gradeItemId: { in: allItemIds }
        },
        select: { studentId: true, gradeItemId: true, score: true }
      })
    : []

  // Fast lookup maps
  const componentMap = new Map<string, number>()
  for (const c of allComponents) {
    componentMap.set(`${c.studentId}_${c.gradeItemId}`, c.score)
  }

  const itemsByCourse = new Map<number, typeof allGradeItems>()
  for (const item of allGradeItems) {
    const list = itemsByCourse.get(item.courseId) || []
    list.push(item)
    itemsByCourse.set(item.courseId, list)
  }

  // Helper: bangun daftar sheet per mapel untuk 1 kelas
  function buildClassSheets(cls: { id: string, name: string }): SubjectSheetData[] {
    const clsStudents = allStudentClasses.filter(sc => sc.classroomId === cls.id)
    const clsTeachings = allTeachings.filter(t => t.classroomId === cls.id)

    if (clsTeachings.length === 0) {
      return [{
        sheetTitle: 'Daftar Siswa',
        rows: [
          ['Nama Kelas', cls.name],
          ['Semester Aktif', semesterLabel],
          ['Mata Pelajaran', '- (Belum ada penugasan mapel)'],
          ['Guru Pengampu', '-'],
          [],
          ['No', 'NIS', 'Nama Siswa'],
          ...clsStudents.map((sc, idx) => [idx + 1, sc.student.nis, sc.student.user?.fullname || '-'])
        ]
      }]
    }

    return clsTeachings.map((teaching) => {
      const rawItems = itemsByCourse.get(teaching.courseId) || []
      const normalizedItems = rawItems.map((g) => {
        const detected = mapGradeCategory(g.name)
        const effectiveCategory = detected !== 'PH' ? detected : (g.category || 'PH')
        return { ...g, category: effectiveCategory }
      })

      const phItems = normalizedItems.filter(g => g.category !== 'STS' && g.category !== 'SAS')
      const stsItems = normalizedItems.filter(g => g.category === 'STS')
      const sasItems = normalizedItems.filter(g => g.category === 'SAS')

      const { pilganItem: stsPilganItem, essaiItem: stsEssaiItem } = pickExamPilganAndEssai(stsItems)
      const { pilganItem: sasPilganItem, essaiItem: sasEssaiItem } = pickExamPilganAndEssai(sasItems)

      const headerRows: Array<Array<string | number>> = [
        ['Nama Kelas', cls.name],
        ['Semester Aktif', semesterLabel],
        ['Mata Pelajaran', `${teaching.subject.name} (${teaching.subject.code})`],
        ['Guru Pengampu', teaching.teacher?.user?.fullname || '-'],
        [],
        [
          'No',
          'NIS',
          'Nama Siswa',
          ...phItems.map(gi => gi.name),
          'AVERAGE PH (50%)',
          'STS Pilgan',
          'STS Essai',
          `${sasLabel} Pilgan`,
          `${sasLabel} Essai`,
          'NILAI AKHIR'
        ]
      ]

      const dataRows: Array<Array<string | number>> = clsStudents.map((sc, idx) => {
        const sid = sc.studentId
        const phScores: Array<string | number> = []
        const phNumeric: number[] = []

        for (const gi of phItems) {
          const raw = componentMap.get(`${sid}_${gi.id}`)
          if (raw !== undefined && raw !== null) {
            const rounded = Math.round(raw)
            phScores.push(rounded)
            phNumeric.push(rounded)
          } else {
            phScores.push('-')
          }
        }

        const averagePh = phNumeric.length > 0
          ? Math.round(phNumeric.reduce((a, b) => a + b, 0) / phNumeric.length)
          : null

        const stsPilganRaw = stsPilganItem ? componentMap.get(`${sid}_${stsPilganItem.id}`) : undefined
        const stsEssaiRaw = stsEssaiItem ? componentMap.get(`${sid}_${stsEssaiItem.id}`) : undefined
        const stsPilgan = stsPilganRaw !== undefined ? Math.round(stsPilganRaw) : null
        const stsEssai = stsEssaiRaw !== undefined ? Math.round(stsEssaiRaw) : null
        const stsParts = [stsPilgan, stsEssai].filter((v): v is number => v !== null)
        const stsScore = stsParts.length > 0
          ? Math.round(stsParts.reduce((a, b) => a + b, 0) / stsParts.length)
          : null

        const sasPilganRaw = sasPilganItem ? componentMap.get(`${sid}_${sasPilganItem.id}`) : undefined
        const sasEssaiRaw = sasEssaiItem ? componentMap.get(`${sid}_${sasEssaiItem.id}`) : undefined
        const sasPilgan = sasPilganRaw !== undefined ? Math.round(sasPilganRaw) : null
        const sasEssai = sasEssaiRaw !== undefined ? Math.round(sasEssaiRaw) : null
        const sasParts = [sasPilgan, sasEssai].filter((v): v is number => v !== null)
        const sasScore = sasParts.length > 0
          ? Math.round(sasParts.reduce((a, b) => a + b, 0) / sasParts.length)
          : null

        let finalGrade: number | null = null
        if (averagePh !== null || stsScore !== null || sasScore !== null) {
          const p = averagePh ?? 0
          const st = stsScore ?? p
          const sa = sasScore ?? p
          finalGrade = Math.round((p * 0.50) + (st * 0.25) + (sa * 0.25))
        }

        return [
          idx + 1,
          sc.student.nis,
          sc.student.user?.fullname || '-',
          ...phScores,
          averagePh !== null ? averagePh : '-',
          stsPilgan !== null ? stsPilgan : '-',
          stsEssai !== null ? stsEssai : '-',
          sasPilgan !== null ? sasPilgan : '-',
          sasEssai !== null ? sasEssai : '-',
          finalGrade !== null ? finalGrade : '-'
        ]
      })

      return {
        sheetTitle: `${teaching.subject.code} - ${teaching.subject.name}`,
        rows: [...headerRows, ...dataRows]
      }
    })
  }

  function buildClassWorkbookBuffer(sheets: SubjectSheetData[]): Buffer {
    const wb = XLSX.utils.book_new()
    const usedSheetNames = new Set<string>()

    for (const s of sheets) {
      const sheetName = sanitizeSheetName(s.sheetTitle, usedSheetNames)
      const ws = XLSX.utils.aoa_to_sheet(s.rows)

      // Auto-width kolom agar rapi saat dibuka di Excel
      const colWidths: Array<{ wch: number }> = []
      for (const row of s.rows) {
        row.forEach((cell, colIdx) => {
          const len = String(cell ?? '').length + 3
          if (!colWidths[colIdx] || len > colWidths[colIdx]!.wch) {
            colWidths[colIdx] = { wch: Math.min(Math.max(len, 10), 40) }
          }
        })
      }
      ws['!cols'] = colWidths

      XLSX.utils.book_append_sheet(wb, ws, sheetName)
    }

    return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }))
  }

  function buildClassCsvString(sheets: SubjectSheetData[]): string {
    // BOM UTF-8 agar Excel membaca karakter Indonesia dengan benar
    const blocks = sheets.map(s => rowsToCsv(s.rows))
    return `\uFEFF${blocks.join('\r\n\r\n')}`
  }

  const safeSem = sanitizeFilename(semesterLabel)

  // 4. Mode 0: Rekap 1 Mapel (Guru Mapel)
  if (mode === 'teaching' && targetTeaching) {
    const cls = classrooms[0]!
    const sheets = buildClassSheets(cls)
    const safeCls = sanitizeFilename(cls.name)
    const safeSubj = sanitizeFilename(targetTeaching.subject.code || targetTeaching.subject.name)

    if (format === 'csv') {
      const csvContent = buildClassCsvString(sheets)
      setHeader(event, 'Content-Type', 'text/csv; charset=utf-8')
      setHeader(event, 'Content-Disposition', `attachment; filename="Rekap_Nilai_${safeSubj}_${safeCls}_${safeSem}.csv"`)
      return csvContent
    }

    const xlsxBuffer = buildClassWorkbookBuffer(sheets)
    setHeader(event, 'Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    setHeader(event, 'Content-Disposition', `attachment; filename="Rekap_Nilai_${safeSubj}_${safeCls}_${safeSem}.xlsx"`)
    return xlsxBuffer
  }

  // 5. Mode 1: Rekap Per Kelas (Wali Kelas / Admin)
  if (mode === 'classroom') {
    const cls = classrooms[0]!
    const sheets = buildClassSheets(cls)
    const safeCls = sanitizeFilename(cls.name)

    if (format === 'csv') {
      const csvContent = buildClassCsvString(sheets)
      setHeader(event, 'Content-Type', 'text/csv; charset=utf-8')
      setHeader(event, 'Content-Disposition', `attachment; filename="Rekap_Nilai_Kelas_${safeCls}_${safeSem}.csv"`)
      return csvContent
    }

    const xlsxBuffer = buildClassWorkbookBuffer(sheets)
    setHeader(event, 'Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    setHeader(event, 'Content-Disposition', `attachment; filename="Rekap_Nilai_Kelas_${safeCls}_${safeSem}.xlsx"`)
    return xlsxBuffer
  }

  // 5. Mode 2: Rekap Semua Siswa Aktif -> ZIP berisi 1 file per kelas
  const zip = new JSZip()
  const ext = format === 'csv' ? 'csv' : 'xlsx'

  for (const cls of classrooms) {
    const sheets = buildClassSheets(cls)
    const safeCls = sanitizeFilename(cls.name)
    const fileName = `Rekap_Nilai_Kelas_${safeCls}_${safeSem}.${ext}`

    if (format === 'csv') {
      zip.file(fileName, buildClassCsvString(sheets))
    } else {
      zip.file(fileName, buildClassWorkbookBuffer(sheets))
    }
  }

  const zipBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  setHeader(event, 'Content-Type', 'application/zip')
  setHeader(event, 'Content-Disposition', `attachment; filename="Rekap_Nilai_Semua_Kelas_${safeSem}.zip"`)
  return zipBuffer
})
