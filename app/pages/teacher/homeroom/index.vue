<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { useTeacherHomeroomStore } from '~~/app/stores/teacherHomeroom'

definePageMeta({
  layout: 'teacher',
  middleware: ['auth', 'role'],
  role: ['TEACHER', 'ADMIN', 'SUPER_ADMIN']
})

useSeoMeta({
  title: 'Rekap Nilai Wali Kelas'
})

const store = useTeacherHomeroomStore()
const {
  homeroom,
  selectedTeachingId,
  inspectionData,
  students,
  subjectOptions,
  pendingHomeroom,
  pendingGrades,
  selectedSemesterId,
  semesterOptions
} = storeToRefs(store)

const { refreshAll } = store

onMounted(async () => {
  await Promise.all([
    store.fetchSemesters(),
    store.fetchHomeroom()
  ])
})

// Watch selected semester to reload homeroom and grades
watch(selectedSemesterId, async () => {
  await store.fetchHomeroom(true)
})

// Reload grades when subject filter changes
watch(selectedTeachingId, () => {
  store.refreshGrades()
})

const totalStudents = computed(() => students.value.length)
const { sasLabel } = useAssessmentTerm(computed(() => inspectionData.value?.semester?.type))

const toast = useToast()
const isExporting = ref(false)

async function handleExport(format: 'xlsx' | 'csv') {
  const clsId = homeroom.value?.classroomId || inspectionData.value?.classroom?.id
  if (!clsId || isExporting.value) return
  isExporting.value = true
  try {
    const params = new URLSearchParams({
      mode: 'classroom',
      classroomId: clsId,
      format
    })
    if (selectedSemesterId.value && selectedSemesterId.value !== 'ACTIVE') {
      params.set('semesterId', selectedSemesterId.value)
    }
    const response = await fetch(`/api/grades/export-recap?${params.toString()}`, {
      method: 'GET',
      credentials: 'include'
    })
    if (!response.ok) {
      let errMsg = `Gagal mengunduh file (${response.status})`
      try {
        const errJson = await response.json()
        errMsg = errJson.statusMessage || errJson.message || errMsg
      } catch {
        // ignore parse error
      }
      throw new Error(errMsg)
    }

    const blob = await response.blob()
    const disposition = response.headers.get('content-disposition') || ''
    const match = disposition.match(/filename="?([^";]+)"?/i)
    const fallbackExt = format === 'csv' ? 'csv' : 'xlsx'
    const filename = match?.[1] || `Rekap_Nilai_Kelas.${fallbackExt}`

    const url = window.URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.URL.revokeObjectURL(url)

    toast.add({
      title: 'Export Berhasil',
      description: `Rekap seluruh mapel (${filename}) berhasil diunduh.`,
      color: 'success'
    })
  } catch (err: any) {
    toast.add({
      title: 'Gagal Export Nilai',
      description: err?.message || 'Terjadi kesalahan saat mengunduh rekap nilai kelas.',
      color: 'error'
    })
  } finally {
    isExporting.value = false
  }
}

const exportMenuItems = computed(() => [
  [
    {
      label: 'Excel (.xlsx) — Semua Mapel (Multi-Sheet)',
      icon: 'i-lucide-file-spreadsheet',
      onSelect: () => handleExport('xlsx')
    },
    {
      label: 'CSV (.csv) — Semua Mapel',
      icon: 'i-lucide-file-text',
      onSelect: () => handleExport('csv')
    }
  ]
])
</script>

<template>
  <div class="space-y-6">
    <!-- Header Page & Toolbar -->
    <div class="flex flex-col md:flex-row md:items-center justify-between gap-4">
      <div>
        <div class="flex items-center gap-2">
          <UButton
            to="/teacher"
            icon="i-lucide-arrow-left"
            color="neutral"
            variant="ghost"
            size="xs"
            class="hidden sm:inline-flex"
          />
          <h1 class="text-2xl font-extrabold tracking-tight text-gray-900 dark:text-white flex items-center gap-2">
            <UIcon
              name="i-lucide-award"
              class="hidden sm:inline-block w-7 h-7 text-emerald-500"
            />
            Rekapitulasi Nilai Wali Kelas
          </h1>
        </div>
        <p class="text-sm text-gray-500 dark:text-gray-400 mt-1">
          Laporan hasil kalkulasi Nilai Akhir & rincian komponen nilai siswa di kelas binaan Anda.
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <UDropdownMenu
          v-if="homeroom"
          :items="exportMenuItems"
        >
          <UButton
            color="success"
            variant="solid"
            size="sm"
            icon="i-lucide-download"
            trailing-icon="i-lucide-chevron-down"
            :loading="isExporting"
            :disabled="pendingGrades || pendingHomeroom"
            class="w-full sm:w-auto flex justify-center font-bold cursor-pointer"
          >
            Export Semua Mapel
          </UButton>
        </UDropdownMenu>

        <UButton
          to="/teacher/homeroom/ai-analysis"
          color="primary"
          size="sm"
          class="w-full sm:w-auto flex justify-center font-bold cursor-pointer"
        >
          <template #leading>
            <UIcon
              name="i-lucide-sparkles"
              class="w-4 h-4"
            />
          </template>
          Analisis AI Kelas
        </UButton>

        <UButton
          color="neutral"
          variant="outline"
          size="sm"
          :loading="pendingGrades"
          class="w-full sm:w-auto flex justify-center cursor-pointer"
          @click="() => refreshAll()"
        >
          <template #leading>
            <UIcon
              name="i-lucide-rotate-cw"
              class="hidden sm:inline-block"
            />
          </template>
          Refresh Data
        </UButton>
      </div>
    </div>

    <!-- Filter Card Toolbar -->
    <UCard class="shadow-sm border border-gray-200 dark:border-gray-800">
      <div class="flex flex-col sm:flex-row items-stretch sm:items-end gap-4">
        <div class="w-full sm:w-64">
          <label class="block text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-1">
            Pilih Semester
          </label>
          <USelect
            v-model="selectedSemesterId"
            :items="semesterOptions"
            label-key="label"
            value-key="value"
            class="w-full"
          />
        </div>

        <div
          v-if="homeroom"
          class="w-full sm:flex-1"
        >
          <label class="block text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-1">
            Filter Tampilan Mata Pelajaran
          </label>
          <USelect
            v-model="selectedTeachingId"
            :items="subjectOptions"
            label-key="label"
            value-key="value"
            placeholder="-- Pilih Mata Pelajaran --"
            class="w-full"
          />
        </div>
      </div>
    </UCard>

    <!-- Loading State -->
    <div
      v-if="pendingHomeroom || pendingGrades"
      class="py-16 text-center space-y-3 bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 shadow-sm"
    >
      <UIcon
        name="i-lucide-loader-2"
        class="w-8 h-8 animate-spin text-emerald-500 mx-auto"
      />
      <p class="text-sm font-medium text-gray-600 dark:text-gray-300">
        Memuat rincian tabel nilai kelas...
      </p>
    </div>

    <!-- Not A Homeroom Teacher State -->
    <div
      v-else-if="!homeroom"
      class="text-center py-16 bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 shadow-sm"
    >
      <div class="w-16 h-16 rounded-2xl bg-amber-50 dark:bg-amber-950/40 text-amber-500 flex items-center justify-center mx-auto mb-4">
        <UIcon
          name="i-lucide-alert-circle"
          class="w-8 h-8"
        />
      </div>
      <h3 class="text-lg font-bold text-gray-900 dark:text-white">
        Bukan Wali Kelas
      </h3>
      <p class="text-sm text-gray-500 dark:text-gray-400 max-w-md mx-auto mt-1">
        Anda tidak terdaftar sebagai wali kelas untuk semester yang dipilih.
      </p>
    </div>

    <!-- MODE 1: CLASSROOM_OVERVIEW (Rekap Seluruh Mapel) -->
    <div
      v-else-if="inspectionData?.mode === 'CLASSROOM_OVERVIEW'"
      class="space-y-4"
    >
      <UCard>
        <template #header>
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div class="flex items-center justify-between w-full sm:w-auto gap-4">
              <div>
                <h2 class="text-lg font-bold text-gray-900 dark:text-white">
                  Rekap Nilai Akhir Seluruh Mata Pelajaran
                </h2>
                <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">
                  Kelas: <strong>{{ inspectionData.classroom?.name }}</strong> •
                  Semester {{ inspectionData.semester?.type }} ({{ inspectionData.semester?.academicYear?.name }})
                </p>
              </div>
              <UBadge
                color="primary"
                variant="subtle"
                class="sm:hidden font-mono"
              >
                {{ totalStudents }} Siswa
              </UBadge>
            </div>
            <div class="hidden sm:flex items-center gap-2">
              <UBadge
                color="primary"
                variant="subtle"
                class="font-mono text-xs px-3 py-1"
              >
                Total: {{ totalStudents }} Siswa
              </UBadge>
            </div>
          </div>
        </template>

        <div class="overflow-x-auto">
          <table class="w-full text-left text-sm border-collapse">
            <thead>
              <tr class="bg-gray-50 dark:bg-gray-800/60 text-xs font-semibold text-gray-600 dark:text-gray-300 border-b border-gray-200 dark:border-gray-700">
                <th class="py-3 px-4 w-12 text-center">
                  No
                </th>
                <th class="py-3 px-4 min-w-[120px]">
                  NIS
                </th>
                <th class="py-3 px-4 min-w-[200px]">
                  Nama Siswa
                </th>
                <!-- Teachings Columns -->
                <th
                  v-for="t in inspectionData.teachings"
                  :key="t.id"
                  class="py-3 px-4 text-center min-w-[130px]"
                >
                  <div class="text-[11px] font-mono text-gray-500">
                    {{ t.subjectCode }}
                  </div>
                  <div
                    class="font-bold text-gray-900 dark:text-gray-100 mt-0.5 truncate max-w-[130px] mx-auto"
                    :title="t.subjectName"
                  >
                    {{ t.subjectName }}
                  </div>
                </th>
                <th class="py-3 px-4 text-center w-24">
                  Aksi
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-100 dark:divide-gray-800">
              <tr
                v-for="(st, idx) in students"
                :key="st.studentId"
                class="hover:bg-gray-50/50 dark:hover:bg-gray-800/30 transition-colors"
              >
                <td class="py-3 px-4 text-center text-xs text-gray-500 font-mono">
                  {{ Number(idx) + 1 }}
                </td>
                <td class="py-3 px-4 font-mono text-xs text-gray-500">
                  {{ st.nis }}
                </td>
                <td class="py-3 px-4 font-medium text-gray-900 dark:text-white">
                  {{ st.fullname }}
                </td>
                <!-- Subject Final Scores with Badge -->
                <td
                  v-for="t in inspectionData.teachings"
                  :key="t.id"
                  class="py-3 px-4 text-center font-mono"
                >
                  <template v-if="st.subjectGrades?.[t.id]?.final !== null && st.subjectGrades?.[t.id]?.final !== undefined">
                    <UBadge
                      :color="(st.subjectGrades[t.id].isPassed === false || Number(st.subjectGrades[t.id].final) < 75) ? 'error' : 'success'"
                      variant="solid"
                      size="md"
                      class="font-extrabold text-xs font-mono"
                    >
                      {{ Math.round(st.subjectGrades[t.id].final) }}
                    </UBadge>
                  </template>
                  <span
                    v-else
                    class="text-gray-300 dark:text-gray-600 text-xs"
                  >-</span>
                </td>
                <td class="py-3 px-4 text-center">
                  <UTooltip text="Analisis AI Siswa">
                    <UButton
                      :to="selectedSemesterId !== 'ACTIVE' ? { path: `/teacher/homeroom/student/${st.studentId}`, query: { semesterId: selectedSemesterId } } : `/teacher/homeroom/student/${st.studentId}`"
                      icon="i-lucide-bot"
                      color="primary"
                      variant="ghost"
                      size="sm"
                    />
                  </UTooltip>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </UCard>
    </div>

    <!-- MODE 2: SUBJECT_DETAIL / SINGLE_SUBJECT (Detail Komponen per Mapel) -->
    <div
      v-else-if="inspectionData?.mode === 'SUBJECT_DETAIL' || inspectionData?.mode === 'SINGLE_SUBJECT'"
      class="space-y-4"
    >
      <UCard>
        <template #header>
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div class="flex items-center gap-2">
                <UBadge
                  color="info"
                  variant="subtle"
                  size="sm"
                >
                  {{ inspectionData.teaching?.subject?.code }}
                </UBadge>
                <h2 class="text-lg font-bold text-gray-900 dark:text-white">
                  Rincian Komponen Nilai: {{ inspectionData.teaching?.subject?.name }}
                </h2>
              </div>
              <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">
                Guru: <strong>{{ inspectionData.teaching?.teacher?.user?.fullname || '-' }}</strong> •
                Kelas: <strong>{{ inspectionData.teaching?.classroom?.name || inspectionData.classroom?.name }}</strong>
              </p>
            </div>
            <UBadge
              color="primary"
              variant="subtle"
              class="font-mono text-xs px-3 py-1"
            >
              Total: {{ totalStudents }} Siswa
            </UBadge>
          </div>
        </template>

        <div class="overflow-x-auto">
          <table class="w-full text-left text-sm border-collapse">
            <thead>
              <tr class="bg-gray-50 dark:bg-gray-800/60 text-xs font-semibold text-gray-600 dark:text-gray-300 border-b border-gray-200 dark:border-gray-700">
                <th
                  rowspan="2"
                  class="py-3 px-4 w-12 text-center border-r border-gray-200 dark:border-gray-700"
                >
                  No
                </th>
                <th
                  rowspan="2"
                  class="py-3 px-4 min-w-[120px] border-r border-gray-200 dark:border-gray-700"
                >
                  NIS
                </th>
                <th
                  rowspan="2"
                  class="py-3 px-4 min-w-[200px] border-r border-gray-200 dark:border-gray-700"
                >
                  Nama Siswa
                </th>

                <!-- Grade Items (PH List) Columns -->
                <th
                  v-for="gi in (inspectionData.detailGradeItems || inspectionData.phGradeItems || inspectionData.gradeItems || [])"
                  :key="gi.id"
                  rowspan="2"
                  class="py-3 px-4 text-center min-w-[110px] border-r border-gray-200/70 dark:border-gray-700/70"
                >
                  <div
                    class="font-bold text-gray-900 dark:text-gray-100 mt-0.5 truncate max-w-[110px] mx-auto"
                    :title="gi.name"
                  >
                    {{ gi.name }}
                  </div>
                </th>

                <!-- Summary Columns -->
                <th
                  rowspan="2"
                  class="py-3 px-4 text-center bg-blue-100/50 dark:bg-blue-900/30 text-blue-800 dark:text-blue-200 font-bold min-w-[120px] border-r border-gray-200 dark:border-gray-700"
                >
                  AVERAGE PH
                  <div class="text-[10px] text-blue-600 dark:text-blue-400 font-normal">
                    Bobot 50%
                  </div>
                </th>

                <th
                  colspan="2"
                  class="py-2 px-4 text-center bg-amber-100/50 dark:bg-amber-900/30 text-amber-800 dark:text-amber-200 font-bold border-r border-gray-200 dark:border-gray-700"
                >
                  STS
                  <span class="text-[10px] text-amber-600 dark:text-amber-400 font-normal ml-1">(Bobot 25%)</span>
                </th>

                <th
                  colspan="2"
                  class="py-2 px-4 text-center bg-emerald-100/50 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-200 font-bold border-r border-gray-200 dark:border-gray-700"
                >
                  {{ sasLabel }}
                  <span class="text-[10px] text-emerald-600 dark:text-emerald-400 font-normal ml-1">(Bobot 25%)</span>
                </th>

                <th
                  rowspan="2"
                  class="py-3 px-4 text-center min-w-[120px] bg-gray-200 dark:bg-gray-700 border-r border-gray-200 dark:border-gray-700"
                >
                  <div class="font-extrabold text-gray-900 dark:text-white">
                    NILAI AKHIR
                  </div>
                </th>
                <th
                  rowspan="2"
                  class="py-3 px-4 text-center w-24"
                >
                  Aksi
                </th>
              </tr>

              <tr class="text-[11px] font-semibold border-b border-gray-200 dark:border-gray-700">
                <th class="py-1.5 px-3 text-center bg-amber-50/70 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 min-w-[75px] border-r border-amber-200/60 dark:border-amber-800/50">
                  Pilgan
                </th>
                <th class="py-1.5 px-3 text-center bg-amber-50/70 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 min-w-[75px] border-r border-gray-200 dark:border-gray-700">
                  Essai
                </th>
                <th class="py-1.5 px-3 text-center bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 min-w-[75px] border-r border-emerald-200/60 dark:border-emerald-800/50">
                  Pilgan
                </th>
                <th class="py-1.5 px-3 text-center bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 min-w-[75px] border-r border-gray-200 dark:border-gray-700">
                  Essai
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-100 dark:divide-gray-800">
              <tr
                v-for="(st, idx) in students"
                :key="st.studentId"
                class="hover:bg-gray-50/50 dark:hover:bg-gray-800/30 transition-colors"
              >
                <td class="py-3 px-4 text-center text-xs text-gray-500 font-mono">
                  {{ Number(idx) + 1 }}
                </td>
                <td class="py-3 px-4 font-mono text-xs text-gray-500">
                  {{ st.nis }}
                </td>
                <td class="py-3 px-4 font-medium text-gray-900 dark:text-white">
                  {{ st.fullname }}
                </td>

                <!-- PH Items -->
                <td
                  v-for="gi in (inspectionData.detailGradeItems || inspectionData.phGradeItems || inspectionData.gradeItems || [])"
                  :key="gi.id"
                  class="py-3 px-4 text-center font-mono text-xs text-gray-600 dark:text-gray-300"
                >
                  {{ st.itemScores?.[gi.id] !== null && st.itemScores?.[gi.id] !== undefined ? st.itemScores[gi.id] : (st.components?.[gi.id] ?? '-') }}
                </td>

                <!-- Average PH -->
                <td class="py-3 px-4 text-center bg-blue-50/30 dark:bg-blue-950/10 font-bold text-blue-600 dark:text-blue-400 font-mono">
                  {{ (st.averagePh ?? st.phAverage) !== null && (st.averagePh ?? st.phAverage) !== undefined ? (st.averagePh ?? st.phAverage) : '-' }}
                </td>

                <!-- STS Pilgan & Essai -->
                <td class="py-3 px-3 text-center bg-amber-50/30 dark:bg-amber-950/10 font-bold text-amber-600 dark:text-amber-400 font-mono">
                  {{ st.stsPilganScore !== null && st.stsPilganScore !== undefined ? st.stsPilganScore : '-' }}
                </td>
                <td class="py-3 px-3 text-center bg-amber-50/30 dark:bg-amber-950/10 font-bold text-amber-600 dark:text-amber-400 font-mono">
                  {{ st.stsEssaiScore !== null && st.stsEssaiScore !== undefined ? st.stsEssaiScore : '-' }}
                </td>

                <!-- SAS Pilgan & Essai -->
                <td class="py-3 px-3 text-center bg-emerald-50/30 dark:bg-emerald-950/10 font-bold text-emerald-600 dark:text-emerald-400 font-mono">
                  {{ st.sasPilganScore !== null && st.sasPilganScore !== undefined ? st.sasPilganScore : '-' }}
                </td>
                <td class="py-3 px-3 text-center bg-emerald-50/30 dark:bg-emerald-950/10 font-bold text-emerald-600 dark:text-emerald-400 font-mono">
                  {{ st.sasEssaiScore !== null && st.sasEssaiScore !== undefined ? st.sasEssaiScore : '-' }}
                </td>

                <!-- NILAI AKHIR -->
                <td class="py-3 px-4 text-center bg-gray-50 dark:bg-gray-800/40">
                  <template v-if="st.finalGrade !== null && st.finalGrade !== undefined">
                    <UBadge
                      :color="st.finalGrade >= 75 ? 'success' : 'warning'"
                      variant="solid"
                      size="md"
                      class="font-extrabold font-mono"
                    >
                      {{ Math.round(st.finalGrade) }}
                    </UBadge>
                  </template>
                  <span
                    v-else
                    class="text-gray-400 text-xs font-mono"
                  >-</span>
                </td>

                <td class="py-3 px-4 text-center">
                  <UTooltip text="Analisis AI Siswa">
                    <UButton
                      :to="selectedSemesterId !== 'ACTIVE' ? { path: `/teacher/homeroom/student/${st.studentId}`, query: { semesterId: selectedSemesterId } } : `/teacher/homeroom/student/${st.studentId}`"
                      icon="i-lucide-bot"
                      color="primary"
                      variant="ghost"
                      size="sm"
                    />
                  </UTooltip>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </UCard>
    </div>
  </div>
</template>
