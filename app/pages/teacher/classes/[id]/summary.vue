<script setup lang="ts">
definePageMeta({
  layout: 'teacher',
  middleware: ['auth', 'role'],
  role: ['TEACHER', 'ADMIN', 'SUPER_ADMIN']
})

const route = useRoute()
const toast = useToast()
const teachingId = route.params.id as string

const teachingRes = ref<any>(null)
const pendingTeaching = ref(true)
const teaching = computed(() => teachingRes.value?.data)

const summaryRes = ref<any>(null)
const pendingSummary = ref(true)

async function fetchTeaching() {
  pendingTeaching.value = true
  try {
    teachingRes.value = await $fetch(`/api/teaching-assignments/${teachingId}`)
  } catch (error) {
    console.error(error)
  } finally {
    pendingTeaching.value = false
  }
}

async function refresh() {
  pendingSummary.value = true
  try {
    summaryRes.value = await $fetch('/api/grades/summary', {
      query: { teachingId }
    })
  } catch (error) {
    console.error(error)
  } finally {
    pendingSummary.value = false
  }
}

onMounted(async () => {
  await fetchTeaching()
  await refresh()
})

const studentSummaries = computed<any[]>(() => summaryRes.value?.data ?? [])
const isCalculating = ref(false)
const isExporting = ref(false)

async function handleExport(format: 'xlsx' | 'csv') {
  if (!teaching.value || isExporting.value) return
  isExporting.value = true
  try {
    const params = new URLSearchParams({
      mode: 'teaching',
      teachingId: teaching.value.id,
      format
    })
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
    const filename = match?.[1] || `Rekap_Nilai_${teaching.value.subject?.code || 'Mapel'}.${fallbackExt}`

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
      description: `File ${filename} berhasil diunduh.`,
      color: 'success'
    })
  } catch (err: any) {
    toast.add({
      title: 'Gagal Export Nilai',
      description: err?.message || 'Terjadi kesalahan saat mengunduh rekap nilai.',
      color: 'error'
    })
  } finally {
    isExporting.value = false
  }
}

const exportMenuItems = computed(() => [
  [
    {
      label: 'Excel (.xlsx) — Direkomendasikan',
      icon: 'i-lucide-file-spreadsheet',
      onSelect: () => handleExport('xlsx')
    },
    {
      label: 'CSV (.csv)',
      icon: 'i-lucide-file-text',
      onSelect: () => handleExport('csv')
    }
  ]
])

const search = ref('')
const { sasLabel } = useAssessmentTerm(computed(() => teaching.value?.semester?.type))

const filteredStudents = computed(() => {
  let list = studentSummaries.value
  if (search.value) {
    const kw = search.value.toLowerCase()
    list = list.filter((r: any) =>
      (r.fullname || '').toLowerCase().includes(kw)
      || (r.nis || '').toLowerCase().includes(kw)
    )
  }
  return list
})

const totalStudents = computed(() => studentSummaries.value.length)

async function triggerCalculate() {
  if (!teaching.value) return
  isCalculating.value = true
  try {
    await $fetch('/api/grades/calculate', {
      method: 'POST',
      body: {
        teachingId: teaching.value.id,
        semesterId: teaching.value.semesterId
      }
    })
    toast.add({
      title: 'Berhasil',
      description: 'Kalkulasi rekapitulasi nilai telah dikalkulasi ulang.',
      color: 'success'
    })
    await refresh()
  } catch (err: any) {
    toast.add({
      title: 'Gagal',
      description: err.data?.statusMessage || 'Gagal menghitung nilai.',
      color: 'error'
    })
  } finally {
    isCalculating.value = false
  }
}

function getScoreBadgeColor(score: number | null, kkm = 75) {
  if (score === null || score === undefined) return 'neutral'
  if (score >= kkm) return 'success'
  return 'warning'
}
</script>

<template>
  <div class="space-y-6">
    <!-- Header Page -->
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div class="flex items-center gap-3">
        <UButton
          :to="`/teacher/classes/${teachingId}`"
          icon="i-lucide-arrow-left"
          color="neutral"
          variant="ghost"
          class="hidden sm:inline-flex"
        />
        <div>
          <h1 class="text-2xl font-extrabold tracking-tight text-gray-900 dark:text-white flex items-center gap-2">
            <UIcon
              name="i-lucide-bar-chart-3"
              class="hidden sm:inline-block w-7 h-7 text-emerald-500"
            />
            Rekapitulasi Nilai Siswa
          </h1>
          <p class="text-xs text-gray-500 dark:text-gray-400 mt-1 flex items-center gap-1.5 flex-wrap">
            <span>{{ teaching?.subject?.name }} ({{ teaching?.subject?.code }}) • Kelas {{ teaching?.classroom?.name }}</span>
            <UBadge
              v-if="teaching?.semester"
              :color="teaching?.semester?.isActive ? 'success' : 'neutral'"
              size="sm"
              variant="subtle"
            >
              {{ teaching?.semester?.academicYear?.name }} - {{ teaching?.semester?.type }} {{ teaching?.semester?.isActive ? '(Aktif)' : '' }}
            </UBadge>
          </p>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2 w-full sm:w-auto">
        <UDropdownMenu :items="exportMenuItems">
          <UButton
            color="primary"
            variant="solid"
            icon="i-lucide-download"
            trailing-icon="i-lucide-chevron-down"
            :loading="isExporting"
            :disabled="!teaching || pendingSummary"
            class="justify-center font-bold text-xs sm:text-sm cursor-pointer shadow-sm flex-1 sm:flex-initial"
          >
            Export Rekap
          </UButton>
        </UDropdownMenu>

        <UButton
          :to="`/teacher/classes/${teachingId}/grades`"
          color="neutral"
          variant="outline"
          icon="i-lucide-file-edit"
          class="justify-center font-semibold text-xs sm:text-sm flex-1 sm:flex-initial"
        >
          Input Nilai
        </UButton>
        <UButton
          color="neutral"
          variant="soft"
          icon="i-lucide-refresh-cw"
          :loading="isCalculating"
          class="justify-center font-semibold text-xs sm:text-sm cursor-pointer flex-1 sm:flex-initial"
          @click="triggerCalculate"
        >
          Kalkulasi Ulang
        </UButton>
        <UButton
          :to="`/teacher/classes/${teachingId}/ai-analysis`"
          color="warning"
          variant="soft"
          icon="i-lucide-sparkles"
          class="justify-center font-bold text-xs sm:text-sm w-full sm:w-auto border border-amber-300/70 dark:border-amber-700/60"
        >
          Analisis AI Kelas
        </UButton>
      </div>
    </div>

    <!-- Loading State -->
    <div
      v-if="pendingTeaching || pendingSummary"
      class="py-16 text-center space-y-3 bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700"
    >
      <UIcon
        name="i-lucide-loader-2"
        class="w-8 h-8 animate-spin text-emerald-500 mx-auto"
      />
      <p class="text-sm font-medium text-gray-600 dark:text-gray-300">
        Memuat rekapitulasi nilai siswa...
      </p>
    </div>

    <!-- Summary Table Card -->
    <UCard v-else>
      <template #header>
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 class="text-base font-bold text-gray-900 dark:text-white">
              Tabel Rekapitulasi Nilai Akhir Siswa
            </h2>
            <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">
              Formula: 50% Avg PH + 25% STS + 25% {{ sasLabel }}
            </p>
          </div>

          <div class="flex flex-col sm:flex-row items-center gap-3 w-full sm:w-auto">
            <UInput
              v-model="search"
              icon="i-lucide-search"
              placeholder="Cari nama atau NIS..."
              class="w-full sm:w-64"
              size="sm"
            />
            <div class="flex items-center justify-end w-full sm:w-auto gap-2">
              <UBadge
                color="info"
                variant="subtle"
                size="sm"
                class="font-bold"
              >
                KKM: {{ (teaching?.subject as any)?.kkm || 75 }}
              </UBadge>
              <UBadge
                color="neutral"
                variant="subtle"
                size="sm"
                class="font-bold whitespace-nowrap"
              >
                {{ totalStudents }} Siswa
              </UBadge>
            </div>
          </div>
        </div>
      </template>

      <div
        v-if="studentSummaries.length === 0"
        class="py-12 text-center text-sm text-gray-400"
      >
        Belum ada data nilai terdaftar untuk siswa di kelas ini.
      </div>

      <div
        v-else
        class="overflow-x-auto"
      >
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
                class="py-3 px-4 w-32 border-r border-gray-200 dark:border-gray-700"
              >
                NIS
              </th>
              <th
                rowspan="2"
                class="py-3 px-4 min-w-[180px] border-r border-gray-200 dark:border-gray-700"
              >
                Nama Siswa
              </th>
              <th
                rowspan="2"
                class="py-3 px-4 text-center min-w-[120px] bg-blue-100/50 dark:bg-blue-900/30 border-r border-gray-200 dark:border-gray-700"
              >
                <div class="font-bold text-blue-800 dark:text-blue-200">
                  AVERAGE PH
                </div>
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
          <tbody class="divide-y divide-gray-200 dark:divide-gray-800">
            <tr
              v-for="(st, idx) in filteredStudents"
              :key="st.studentId"
              class="hover:bg-gray-50/50 dark:hover:bg-gray-800/40 transition-colors"
            >
              <td class="py-3 px-4 text-center text-xs text-gray-400">
                {{ Number(idx) + 1 }}
              </td>
              <td class="py-3 px-4 font-mono text-xs text-gray-500 dark:text-gray-400">
                {{ st.nis || '-' }}
              </td>
              <td class="py-3 px-4 font-medium text-gray-900 dark:text-white">
                {{ st.fullname }}
              </td>

              <td class="py-3 px-4 text-center bg-blue-50/30 dark:bg-blue-950/10 font-bold text-blue-600 dark:text-blue-400 font-mono">
                {{ st.grades?.PH !== null && st.grades?.PH !== undefined ? Math.round(st.grades.PH) : '-' }}
              </td>

              <td class="py-3 px-3 text-center bg-amber-50/30 dark:bg-amber-950/10 font-bold text-amber-600 dark:text-amber-400 font-mono">
                {{ st.stsPilganScore !== null && st.stsPilganScore !== undefined ? st.stsPilganScore : '-' }}
              </td>

              <td class="py-3 px-3 text-center bg-amber-50/30 dark:bg-amber-950/10 font-bold text-amber-600 dark:text-amber-400 font-mono">
                {{ st.stsEssaiScore !== null && st.stsEssaiScore !== undefined ? st.stsEssaiScore : '-' }}
              </td>

              <td class="py-3 px-3 text-center bg-emerald-50/30 dark:bg-emerald-950/10 font-bold text-emerald-600 dark:text-emerald-400 font-mono">
                {{ st.sasPilganScore !== null && st.sasPilganScore !== undefined ? st.sasPilganScore : '-' }}
              </td>

              <td class="py-3 px-3 text-center bg-emerald-50/30 dark:bg-emerald-950/10 font-bold text-emerald-600 dark:text-emerald-400 font-mono">
                {{ st.sasEssaiScore !== null && st.sasEssaiScore !== undefined ? st.sasEssaiScore : '-' }}
              </td>

              <td class="py-3 px-4 text-center bg-gray-50 dark:bg-gray-800/40 font-mono">
                <UBadge
                  v-if="st.finalScore !== null && st.finalScore !== undefined"
                  :color="st.finalScore >= ((teaching?.subject as any)?.kkm || 75) ? 'success' : 'warning'"
                  variant="solid"
                  size="md"
                  class="font-extrabold"
                >
                  {{ Math.round(st.finalScore) }}
                </UBadge>
                <span
                  v-else
                  class="text-gray-400 text-xs font-mono"
                >-</span>
              </td>

              <td class="py-3 px-4 text-center">
                <UTooltip text="Detail Rincian Nilai Siswa">
                  <UButton
                    :to="`/teacher/classes/${teachingId}/students/${st.studentId}`"
                    icon="i-lucide-eye"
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
</template>
