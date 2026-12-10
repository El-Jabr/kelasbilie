import { createError } from 'h3'
import { prisma } from './db'
import crypto from 'node:crypto'

// Retry delay mechanism
const delay = (ms: number) => new Promise(res => setTimeout(res, ms))

/**
 * Mengecek apakah integrasi Gemini AI aktif dan API Key sudah dikonfigurasi.
 */
export async function isGeminiConfigured(): Promise<boolean> {
  const setting = await prisma.schoolSetting.findFirst({
    select: { aiEnabled: true, geminiApiKey: true }
  })
  return Boolean(setting?.aiEnabled && setting?.geminiApiKey?.trim())
}

/**
 * Validates AI settings from the database and returns the API key.
 */
export async function getGeminiSettings(): Promise<{ apiKey: string, systemPrompt: string | null }> {
  const setting = await prisma.schoolSetting.findFirst()

  if (!setting || !setting.aiEnabled) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Integrasi AI sedang dinonaktifkan. Silakan aktifkan di menu Pengaturan.'
    })
  }

  if (!setting.geminiApiKey) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Gemini API Key belum dikonfigurasi. Silakan lengkapi di menu Pengaturan.'
    })
  }

  return {
    apiKey: setting.geminiApiKey,
    systemPrompt: setting.aiSystemPrompt || null
  }
}

/**
 * Calls Gemini API with exponential backoff retry logic.
 */
export async function callGeminiApi(prompt: string, maxRetries = 2): Promise<string> {
  const { apiKey, systemPrompt } = await getGeminiSettings()

  // Gunakan header X-goog-api-key sesuai dengan format token pengguna
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent`

  const payload: Record<string, unknown> = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.2,
      topK: 40,
      topP: 0.95,
      maxOutputTokens: 8192,
      responseMimeType: 'application/json' // Request JSON explicitly
    }
  }

  if (systemPrompt) {
    payload.systemInstruction = {
      parts: [{ text: systemPrompt }]
    }
  }

  let attempt = 0

  while (attempt <= maxRetries) {
    try {
      const response = await $fetch<{ candidates?: { content?: { parts?: { text?: string }[] } }[] }>(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-goog-api-key': apiKey
        },
        body: payload
      })

      if (response?.candidates?.[0]?.content?.parts?.[0]?.text) {
        return response.candidates[0].content.parts[0].text
      }

      throw new Error('Invalid response structure from Gemini API')
    } catch (error: unknown) {
      const err = error as { data?: unknown, message?: string, status?: number }
      console.error(`Gemini API Error (Attempt ${attempt + 1}):`, err?.data || err?.message)

      if (err?.status === 400 || err?.status === 403) {
        // Bad request or unauthorized, don't retry
        throw createError({
          statusCode: 500,
          statusMessage: 'Gagal menghubungi Gemini API. Periksa kembali API Key Anda.'
        })
      }

      attempt++
      if (attempt <= maxRetries) {
        await delay(1000 * Math.pow(2, attempt)) // 2s, 4s...
      }
    }
  }

  throw createError({
    statusCode: 500,
    statusMessage: 'Gagal mendapatkan analisis dari AI setelah beberapa percobaan.'
  })
}

/**
 * Generates an MD5 hash for a given object to detect data changes
 */
export function generateDataHash(data: unknown): string {
  return crypto.createHash('md5').update(JSON.stringify(data)).digest('hex')
}

// ── Fallback Data-Driven Templates (Saat Gemini API Key belum diset) ───────

export function buildClassFallbackAnalysis(dataForAi: {
  class: string
  semester: string
  studentsCount: number
  subjects: string[]
  currentClassAvg: number
  hasHistoricalData: boolean
  prevSemesterName: string | null
  prevClassAvg: number | null
  avgDelta: number
  grades: Array<{
    name: string
    nis: string
    grades: Record<string, { ph: number, sts: number, sas: number, finalScore: number, kkm: number }>
  }>
}) {
  const subjectTotals = new Map<string, { sum: number, count: number, belowKkm: number }>()
  let jumlahLulus = 0
  let jumlahRemidi = 0
  const siswaPerhatian: Array<{ nama: string, alasan: string, saran: string, avg: number }> = []

  for (const st of dataForAi.grades) {
    const entries = Object.entries(st.grades).filter(([, g]) => g.finalScore > 0)
    const belowSubjects: string[] = []

    for (const [subjName, g] of entries) {
      const cur = subjectTotals.get(subjName) || { sum: 0, count: 0, belowKkm: 0 }
      cur.sum += g.finalScore
      cur.count += 1
      if (g.finalScore < g.kkm) {
        cur.belowKkm += 1
        belowSubjects.push(`${subjName} (${g.finalScore}/${g.kkm})`)
      }
      subjectTotals.set(subjName, cur)
    }

    if (entries.length > 0) {
      const stAvg = Math.round(entries.reduce((a, [, g]) => a + g.finalScore, 0) / entries.length)
      if (belowSubjects.length === 0) {
        jumlahLulus++
      } else {
        jumlahRemidi++
        siswaPerhatian.push({
          nama: st.name,
          avg: stAvg,
          alasan: `${belowSubjects.length} mapel di bawah KKM: ${belowSubjects.slice(0, 3).join(', ')}${belowSubjects.length > 3 ? ', dll.' : ''}`,
          saran: `Lakukan pendampingan remedial terfokus pada ${belowSubjects[0]} dan pantau perkembangan tugas harian.`
        })
      }
    }
  }

  const subjectAverages = Array.from(subjectTotals.entries())
    .map(([name, stat]) => ({
      name,
      avg: Math.round((stat.sum / stat.count) * 10) / 10,
      belowKkm: stat.belowKkm
    }))
    .sort((a, b) => b.avg - a.avg)

  const mapelTerkuat = subjectAverages[0]?.name || '-'
  const mapelTerlemah = subjectAverages[subjectAverages.length - 1]?.name || '-'
  const statusPerubahan = dataForAi.avgDelta > 0 ? 'meningkat' : (dataForAi.avgDelta < 0 ? 'menurun' : 'stabil')

  const catatanTren = dataForAi.hasHistoricalData
    ? `Rata-rata kelas ${statusPerubahan} sebesar ${Math.abs(dataForAi.avgDelta)} poin dibandingkan ${dataForAi.prevSemesterName} (${dataForAi.prevClassAvg} ➔ ${dataForAi.currentClassAvg}).`
    : 'Belum tersedia data nilai semester sebelumnya untuk perbandingan tren historis.'

  const narasi = dataForAi.currentClassAvg > 0
    ? `Kelas ${dataForAi.class} (${dataForAi.semester}) mencatat rata-rata nilai ${dataForAi.currentClassAvg} dari ${dataForAi.studentsCount} siswa, dengan ${jumlahLulus} siswa tuntas seluruh mapel dan ${jumlahRemidi} siswa memerlukan remedial. Mata pelajaran terkuat adalah ${mapelTerkuat} (${subjectAverages[0]?.avg ?? '-'}) dan yang perlu penguatan adalah ${mapelTerlemah} (${subjectAverages[subjectAverages.length - 1]?.avg ?? '-'}). [Ringkasan Otomatis — atur Gemini API Key di Pengaturan untuk analisis AI lebih mendalam]`
    : `Belum ada nilai akhir yang tercatat untuk Kelas ${dataForAi.class} pada ${dataForAi.semester}. Silakan lakukan sinkronisasi nilai Moodle atau input nilai guru terlebih dahulu. [Ringkasan Otomatis — Gemini API Key belum diatur]`

  const rekomendasiKelas: Array<{ prioritas: 'tinggi' | 'sedang' | 'rendah', tindakan: string, mapel: string }> = []
  const weakest = subjectAverages[subjectAverages.length - 1]
  if (weakest && weakest.belowKkm > 0) {
    rekomendasiKelas.push({
      prioritas: 'tinggi',
      mapel: weakest.name,
      tindakan: `Adakan sesi klinik belajar / remedial untuk ${weakest.belowKkm} siswa yang nilainya masih di bawah KKM (rata-rata kelas: ${weakest.avg}).`
    })
  }
  if (jumlahRemidi > 0) {
    rekomendasiKelas.push({
      prioritas: 'sedang',
      mapel: 'Lintas Mapel',
      tindakan: `Koordinasikan wali kelas dengan guru mapel untuk memantau ${jumlahRemidi} siswa yang membutuhkan bimbingan tambahan.`
    })
  }
  if (subjectAverages[0]) {
    rekomendasiKelas.push({
      prioritas: 'rendah',
      mapel: subjectAverages[0].name,
      tindakan: `Pertahankan capaian positif (rata-rata ${subjectAverages[0].avg}) melalui program pengayaan bagi siswa berprestasi.`
    })
  }

  return {
    ringkasan: {
      rataRataKelas: dataForAi.currentClassAvg,
      jumlahLulus,
      jumlahRemidi,
      mapelTerlemah,
      mapelTerkuat
    },
    komparasiHistoris: {
      adaData: dataForAi.hasHistoricalData,
      semesterSebelumnya: dataForAi.prevSemesterName,
      rataRataSebelumnya: dataForAi.prevClassAvg ?? 0,
      rataRataSekarang: dataForAi.currentClassAvg,
      selisih: dataForAi.avgDelta,
      statusPerubahan,
      catatanTren
    },
    narasi,
    siswaPerhatianKhusus: siswaPerhatian
      .sort((a, b) => a.avg - b.avg)
      .slice(0, 5)
      .map(({ nama, alasan, saran }) => ({ nama, alasan, saran })),
    rekomendasiKelas
  }
}

export function buildStudentFallbackAnalysis(dataForAi: {
  studentName: string
  nis: string
  classroom: string
  semester: string
  currentGrades: Record<string, { ph: number, sts: number, sas: number, finalScore: number, kkm: number }>
  hasHistoricalData: boolean
  previousSemesterName: string | null
  historicalComparison: {
    currentAvg: number
    prevAvg: number
    avgDiff: number
  }
}) {
  const entries = Object.entries(dataForAi.currentGrades)
    .filter(([, g]) => g.finalScore > 0)
    .sort((a, b) => b[1].finalScore - a[1].finalScore)

  const belowKkm = entries.filter(([, g]) => g.finalScore < g.kkm)
  const passed = entries.filter(([, g]) => g.finalScore >= g.kkm)
  const { currentAvg, prevAvg, avgDiff } = dataForAi.historicalComparison

  const statusUmum: 'baik' | 'perlu_perhatian' | 'kritis'
    = entries.length === 0
      ? 'perlu_perhatian'
      : (belowKkm.length >= 3 || currentAvg < 60)
          ? 'kritis'
          : (belowKkm.length > 0 || currentAvg < 75)
              ? 'perlu_perhatian'
              : 'baik'

  const tren: 'meningkat' | 'stabil' | 'menurun' = !dataForAi.hasHistoricalData
    ? 'stabil'
    : avgDiff > 1
      ? 'meningkat'
      : avgDiff < -1
        ? 'menurun'
        : 'stabil'

  const kekuatan = passed.slice(0, 3).map(([name, g]) => `${name} (Nilai Akhir: ${g.finalScore})`)
  const kelemahan = belowKkm.length > 0
    ? belowKkm.slice(-3).reverse().map(([name, g]) => `${name} (Nilai: ${g.finalScore}, KKM: ${g.kkm})`)
    : entries.slice(-2).map(([name, g]) => `${name} (Nilai: ${g.finalScore} — masih bisa ditingkatkan)`)

  const catatanTren = dataForAi.hasHistoricalData
    ? `Rata-rata nilai ${tren} sebesar ${Math.abs(avgDiff)} poin dari ${prevAvg} (${dataForAi.previousSemesterName}) menjadi ${currentAvg}.`
    : 'Belum tersedia data semester sebelumnya untuk perbandingan historis.'

  const narasi = entries.length > 0
    ? `${dataForAi.studentName} (Kelas ${dataForAi.classroom}) memperoleh rata-rata nilai ${currentAvg} dari ${entries.length} mata pelajaran pada ${dataForAi.semester}, dengan ${passed.length} mapel tuntas KKM dan ${belowKkm.length} mapel di bawah KKM. ${catatanTren} [Ringkasan Otomatis — atur Gemini API Key di Pengaturan untuk analisis AI lebih mendalam]`
    : `Belum ada nilai yang tercatat untuk ${dataForAi.studentName} pada ${dataForAi.semester}. [Ringkasan Otomatis — Gemini API Key belum diatur]`

  const rekomendasi: Array<{ tipe: 'remedial' | 'pengayaan' | 'motivasi' | 'orang_tua', mapel: string, tindakan: string }> = []
  for (const [name, g] of belowKkm.slice(0, 2)) {
    rekomendasi.push({
      tipe: 'remedial',
      mapel: name,
      tindakan: `Fokus perbaikan materi dan latihan soal untuk mengejar KKM ${g.kkm} (nilai saat ini ${g.finalScore}).`
    })
  }
  if (passed[0]) {
    rekomendasi.push({
      tipe: 'pengayaan',
      mapel: passed[0][0],
      tindakan: `Pertahankan prestasi unggul (${passed[0][1].finalScore}) dengan tantangan soal pengayaan atau proyek mandiri.`
    })
  }
  if (belowKkm.length > 0) {
    rekomendasi.push({
      tipe: 'orang_tua',
      mapel: 'Umum',
      tindakan: `Komunikasikan jadwal belajar di rumah bersama orang tua agar siswa lebih konsisten menyelesaikan tugas harian.`
    })
  } else if (entries.length > 0) {
    rekomendasi.push({
      tipe: 'motivasi',
      mapel: 'Umum',
      tindakan: `Berikan apresiasi atas ketuntasan seluruh mata pelajaran dan dorong konsistensi belajar hingga akhir semester.`
    })
  }

  return {
    statusUmum,
    narasi,
    kekuatan: kekuatan.length > 0 ? kekuatan : ['Belum ada data mata pelajaran yang tuntas'],
    kelemahan: kelemahan.length > 0 ? kelemahan : ['Tidak ada kelemahan signifikan yang terdeteksi'],
    tren,
    komparasiHistoris: {
      adaData: dataForAi.hasHistoricalData,
      semesterSebelumnya: dataForAi.previousSemesterName,
      rataRataSebelumnya: prevAvg,
      rataRataSekarang: currentAvg,
      selisih: avgDiff,
      statusPerubahan: tren,
      catatanTren
    },
    rekomendasi
  }
}

export function buildSubjectFallbackAnalysis(dataForAi: {
  subjectName: string
  teacherName: string
  classroomName: string
  semester: string
  kkm: number
  totalStudents: number
  belowKkmCount: number
  averageDistribution: { ph: number, sts: number, sas: number, final: number }
}, historical: {
  hasHistoricalData: boolean
  prevSemesterName: string | null
  prevAverageFinal: number | null
  avgDelta: number
}) {
  const { ph, sts, sas, final } = dataForAi.averageDistribution
  const belowRatio = dataForAi.totalStudents > 0 ? dataForAi.belowKkmCount / dataForAi.totalStudents : 0

  const efektivitas: 'tinggi' | 'sedang' | 'rendah'
    = final >= dataForAi.kkm && belowRatio <= 0.15
      ? 'tinggi'
      : belowRatio <= 0.35
        ? 'sedang'
        : 'rendah'

  const catatanTren = historical.hasHistoricalData
    ? `Rata-rata nilai akhir ${historical.avgDelta >= 0 ? 'meningkat' : 'menurun'} ${Math.abs(historical.avgDelta)} poin dibanding ${historical.prevSemesterName} (${historical.prevAverageFinal} ➔ ${final}).`
    : 'Belum ada data historis semester sebelumnya untuk mata pelajaran dan kelas ini.'

  const narasi = dataForAi.totalStudents > 0
    ? `Pembelajaran ${dataForAi.subjectName} di Kelas ${dataForAi.classroomName} mencatat rata-rata nilai akhir ${final} (KKM ${dataForAi.kkm}) dengan ${dataForAi.totalStudents - dataForAi.belowKkmCount} siswa tuntas dan ${dataForAi.belowKkmCount} siswa di bawah KKM. Distribusi rata-rata: PH ${ph}, STS ${sts}, SAS ${sas}. [Ringkasan Otomatis — atur Gemini API Key di Pengaturan untuk analisis AI lebih mendalam]`
    : `Belum ada data siswa/nilai pada mata pelajaran ${dataForAi.subjectName} di Kelas ${dataForAi.classroomName}. [Ringkasan Otomatis — Gemini API Key belum diatur]`

  const categories = [
    { nama: 'Penilaian Harian (PH)', rataRata: ph },
    { nama: 'Sumatif Tengah Semester (STS)', rataRata: sts },
    { nama: 'Sumatif Akhir Semester (SAS)', rataRata: sas }
  ].sort((a, b) => a.rataRata - b.rataRata)

  const itemBermasalah = categories
    .filter(c => c.rataRata > 0 && c.rataRata < dataForAi.kkm)
    .map(c => ({
      nama: c.nama,
      rataRata: c.rataRata,
      saran: `Rata-rata ${c.nama} (${c.rataRata}) masih di bawah KKM ${dataForAi.kkm}. Evaluasi tingkat kesulitan soal dan ulangi pembahasan materi inti.`
    }))

  if (itemBermasalah.length === 0 && categories[0]) {
    itemBermasalah.push({
      nama: categories[0].nama,
      rataRata: categories[0].rataRata,
      saran: categories[0].rataRata === 0
        ? `Komponen ${categories[0].nama} belum memiliki nilai tercatat. Pastikan nilai sudah disinkronkan atau diinput.`
        : `Komponen terendah berada pada ${categories[0].nama} (${categories[0].rataRata}), namun sudah memenuhi KKM.`
    })
  }

  const strategiPembelajaran: Array<{ prioritas: 'tinggi' | 'sedang', saran: string }> = []
  if (dataForAi.belowKkmCount > 0) {
    strategiPembelajaran.push({
      prioritas: 'tinggi',
      saran: `Laksanakan program remedial terstruktur untuk ${dataForAi.belowKkmCount} siswa di bawah KKM dengan fokus pada indikator yang paling banyak salah.`
    })
  }
  strategiPembelajaran.push({
    prioritas: 'sedang',
    saran: `Lakukan umpan balik berkala setelah setiap penilaian harian agar kesenjangan pemahaman siswa terdeteksi lebih awal sebelum STS/SAS.`
  })

  return {
    efektivitas,
    narasi,
    komparasiHistoris: {
      adaData: historical.hasHistoricalData,
      semesterSebelumnya: historical.prevSemesterName,
      rataRataSebelumnya: historical.prevAverageFinal ?? 0,
      rataRataSekarang: final,
      selisih: historical.avgDelta,
      catatanTren
    },
    itemBermasalah,
    strategiPembelajaran
  }
}
