<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { useGradesStore } from '~/stores/grades'

definePageMeta({
  layout: 'admin',
  middleware: ['auth', 'role'],
  role: ['SUPER_ADMIN', 'ADMIN']
})

useSeoMeta({
  title: 'Export Rekap Nilai Siswa'
})

const toast = useToast()
const gradesStore = useGradesStore()
const {
  semesterOptions,
  classrooms,
  pendingDropdowns
} = storeToRefs(gradesStore)

const exportMode = ref<'classroom' | 'all'>('classroom')
const selectedSemesterId = ref<string>('ACTIVE')
const selectedClassroomId = ref<string>('')
const fileFormat = ref<'xlsx' | 'csv'>('xlsx')
const isExporting = ref(false)

const classroomSelectItems = computed(() =>
  classrooms.value.map(c => ({
    label: `Kelas ${c.name} (Tingkat ${c.level})`,
    value: c.id
  }))
)

const formatOptions = [
  {
    value: 'xlsx',
    label: 'Excel Multi-Sheet (.xlsx) — 1 Sheet per Mapel (Direkomendasikan)'
  },
  {
    value: 'csv',
    label: 'CSV (.csv) — Format Teks Terpisah Koma'
  }
]

onMounted(async () => {
  await Promise.all([
    gradesStore.fetchSemesters(),
    gradesStore.fetchClassrooms()
  ])
})

async function handleExport() {
  if (exportMode.value === 'classroom' && !selectedClassroomId.value) {
    toast.add({
      title: 'Pilih Kelas Terlebih Dahulu',
      description: 'Silakan pilih kelas yang ingin direkap sebelum mengunduh.',
      color: 'warning'
    })
    return
  }

  isExporting.value = true
  try {
    const params = new URLSearchParams({
      mode: exportMode.value,
      semesterId: selectedSemesterId.value,
      format: fileFormat.value
    })
    if (exportMode.value === 'classroom') {
      params.set('classroomId', selectedClassroomId.value)
    }

    const response = await fetch(`/api/grades/export-recap?${params.toString()}`, {
      method: 'GET',
      credentials: 'include'
    })

    if (!response.ok) {
      let errMsg = 'Gagal mengekspor rekap nilai.'
      try {
        const errJson = await response.json()
        errMsg = errJson?.statusMessage || errJson?.message || errMsg
      } catch {
        // Fallback default error message
      }
      throw new Error(errMsg)
    }

    const blob = await response.blob()
    const disposition = response.headers.get('Content-Disposition') || ''
    const fileMatch = disposition.match(/filename="?([^"]+)"?/)
    const fallbackExt = exportMode.value === 'all' ? 'zip' : fileFormat.value
    const filename = fileMatch?.[1] || `Rekap_Nilai_${exportMode.value}_${new Date().toISOString().slice(0, 10)}.${fallbackExt}`

    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)

    toast.add({
      title: 'Export Berhasil',
      description: `File ${filename} berhasil diunduh.`,
      color: 'success'
    })
  } catch (err: unknown) {
    toast.add({
      title: 'Export Gagal',
      description: err instanceof Error ? err.message : 'Terjadi kesalahan saat mengekspor rekap nilai.',
      color: 'error'
    })
  } finally {
    isExporting.value = false
  }
}
</script>

<template>
  <div class="space-y-6">
    <!-- Header -->
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div>
        <h1 class="text-2xl font-extrabold tracking-tight text-gray-900 dark:text-white flex items-center gap-2">
          <UIcon
            name="i-lucide-file-spreadsheet"
            class="hidden sm:inline-block w-7 h-7 text-teal-600 dark:text-teal-400"
          />
          Export Rekap Nilai Siswa
        </h1>
        <p class="text-sm text-gray-500 dark:text-gray-400 mt-1">
          Unduh rekap nilai siswa per kelas (1 sheet per mata pelajaran) atau seluruh siswa aktif dalam satu arsip ZIP.
        </p>
      </div>
    </div>

    <!-- Mode Selector Cards -->
    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      <button
        type="button"
        class="text-left p-5 rounded-2xl border-2 transition-all cursor-pointer flex items-start gap-4"
        :class="exportMode === 'classroom'
          ? 'border-teal-500 bg-teal-50/60 dark:bg-teal-950/30 shadow-sm'
          : 'border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 hover:border-teal-300'"
        @click="exportMode = 'classroom'"
      >
        <div
          class="p-3 rounded-xl shrink-0"
          :class="exportMode === 'classroom' ? 'bg-teal-600 text-white' : 'bg-gray-100 dark:bg-gray-800 text-gray-500'"
        >
          <UIcon
            name="i-lucide-school"
            class="w-6 h-6"
          />
        </div>
        <div class="space-y-1">
          <div class="flex items-center gap-2">
            <h2 class="font-bold text-base text-gray-900 dark:text-white">
              Mode 1: Rekap Per Kelas
            </h2>
            <UBadge
              v-if="exportMode === 'classroom'"
              color="primary"
              variant="subtle"
              size="xs"
            >
              Aktif
            </UBadge>
          </div>
          <p class="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
            Mengekspor nilai 1 kelas tertentu. Setiap mata pelajaran memiliki sheet sendiri berisi info kelas, semester, guru pengampu, mapel, PH, STS (Pilgan & Essai), SAS (Pilgan & Essai), dan Nilai Akhir.
          </p>
        </div>
      </button>

      <button
        type="button"
        class="text-left p-5 rounded-2xl border-2 transition-all cursor-pointer flex items-start gap-4"
        :class="exportMode === 'all'
          ? 'border-teal-500 bg-teal-50/60 dark:bg-teal-950/30 shadow-sm'
          : 'border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 hover:border-teal-300'"
        @click="exportMode = 'all'"
      >
        <div
          class="p-3 rounded-xl shrink-0"
          :class="exportMode === 'all' ? 'bg-teal-600 text-white' : 'bg-gray-100 dark:bg-gray-800 text-gray-500'"
        >
          <UIcon
            name="i-lucide-folder-archive"
            class="w-6 h-6"
          />
        </div>
        <div class="space-y-1">
          <div class="flex items-center gap-2">
            <h2 class="font-bold text-base text-gray-900 dark:text-white">
              Mode 2: Rekap Semua Siswa Aktif (.ZIP)
            </h2>
            <UBadge
              v-if="exportMode === 'all'"
              color="primary"
              variant="subtle"
              size="xs"
            >
              Aktif
            </UBadge>
          </div>
          <p class="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
            Mengekspor seluruh kelas yang memiliki siswa aktif pada semester terpilih ke dalam 1 file arsip <strong>.ZIP</strong>, berisi 1 file rekap per kelas.
          </p>
        </div>
      </button>
    </div>

    <!-- Filter & Download Form Card -->
    <UCard>
      <template #header>
        <div class="flex items-center gap-2 font-bold text-gray-900 dark:text-white">
          <UIcon
            name="i-lucide-sliders-horizontal"
            class="w-5 h-5 text-teal-600"
          />
          <span>Konfigurasi Export Rekap Nilai</span>
        </div>
      </template>

      <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
        <!-- Pilih Semester -->
        <div class="space-y-1.5">
          <label class="text-xs font-semibold text-gray-700 dark:text-gray-300">
            1. Pilih Semester
          </label>
          <USelect
            v-model="selectedSemesterId"
            :items="semesterOptions"
            value-key="value"
            label-key="label"
            class="w-full"
          />
        </div>

        <!-- Pilih Kelas (Hanya Mode Per Kelas) -->
        <div
          v-if="exportMode === 'classroom'"
          class="space-y-1.5"
        >
          <label class="text-xs font-semibold text-gray-700 dark:text-gray-300">
            2. Pilih Kelas
          </label>
          <USelectMenu
            v-model="selectedClassroomId"
            :items="(classroomSelectItems as any[])"
            value-key="value"
            label-key="label"
            searchable
            placeholder="Cari & Pilih Kelas..."
            :disabled="pendingDropdowns"
            class="w-full"
          />
        </div>

        <!-- Info Semua Kelas (Mode All) -->
        <div
          v-else
          class="space-y-1.5"
        >
          <label class="text-xs font-semibold text-gray-700 dark:text-gray-300">
            2. Cakupan Kelas
          </label>
          <div class="px-3 py-2 rounded-lg bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 text-xs font-semibold text-teal-800 dark:text-teal-200 flex items-center gap-2">
            <UIcon
              name="i-lucide-layers"
              class="w-4 h-4 shrink-0"
            />
            <span>Semua Kelas dengan Siswa Aktif ({{ classrooms.length }} Kelas)</span>
          </div>
        </div>

        <!-- Format File -->
        <div class="space-y-1.5">
          <label class="text-xs font-semibold text-gray-700 dark:text-gray-300">
            3. Format File
          </label>
          <USelect
            v-model="fileFormat"
            :items="formatOptions"
            value-key="value"
            label-key="label"
            class="w-full"
          />
        </div>
      </div>

      <!-- Template Preview Note -->
      <div class="mt-6 p-4 rounded-xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700 space-y-2 text-xs text-gray-600 dark:text-gray-300">
        <p class="font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
          <UIcon
            name="i-lucide-info"
            class="w-4 h-4 text-teal-600"
          />
          Struktur Template Rekap Nilai (Sesuai Tampilan Cek Nilai Per Mapel)
        </p>
        <ul class="list-disc list-inside space-y-1 text-gray-500 dark:text-gray-400">
          <li><strong>Header Info:</strong> Nama Kelas, Semester Aktif, Mata Pelajaran, dan Nama Guru Pengampu.</li>
          <li><strong>Kolom Nilai:</strong> No, NIS, Nama Siswa, Item PH, Average PH (50%), STS Pilgan, STS Essai, SAS/SAT Pilgan, SAS/SAT Essai, dan Nilai Akhir.</li>
          <li><strong>Multi-Sheet (.xlsx):</strong> Setiap mata pelajaran otomatis dibuatkan sheet tersendiri dalam 1 file kelas.</li>
          <li><strong>Arsip (.zip):</strong> Pada mode <em>Semua Siswa Aktif</em>, seluruh kelas dikemas dalam 1 file ZIP berisi file per kelas.</li>
        </ul>
      </div>

      <template #footer>
        <div class="flex justify-end">
          <UButton
            color="primary"
            size="md"
            :icon="exportMode === 'all' ? 'i-lucide-file-archive' : 'i-lucide-download'"
            class="cursor-pointer font-bold shadow-sm"
            :loading="isExporting"
            @click="handleExport"
          >
            {{ exportMode === 'all' ? `Unduh Rekap Semua Kelas (.ZIP berisi .${fileFormat})` : `Unduh Rekap Per Kelas (.${fileFormat})` }}
          </UButton>
        </div>
      </template>
    </UCard>
  </div>
</template>
