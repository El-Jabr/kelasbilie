<script setup lang="ts">
import { useGradesStore } from '~/stores/grades'

definePageMeta({
  layout: 'teacher',
  middleware: ['auth', 'role'],
  role: ['TEACHER', 'ADMIN']
})

const route = useRoute()
const toast = useToast()
const teachingId = route.params.id as string
const gradesStore = useGradesStore()

const isSaving = ref(false)
const isAddingItem = ref(false)
const showAddItemModal = ref(false)
const newItemName = ref('')

// Scores Map: key `${studentId}_${gradeItemId}` -> score
const scoresMap = ref<Record<string, number | null>>({})

const teachingRes = ref<any>(null)
const teaching = computed(() => teachingRes.value?.data)

const fullInspectionRes = ref<any>(null)
const pendingData = ref(true)

const { sasLabel } = useAssessmentTerm(computed(() => teaching.value?.semester?.type || fullInspectionRes.value?.semester?.type))

async function fetchTeaching() {
  try {
    teachingRes.value = await $fetch(`/api/teaching-assignments/${teachingId}`)
    if (!teaching.value?.classroomId) {
      pendingData.value = false
    }
  } catch (error) {
    console.error(error)
    pendingData.value = false
  }
}

async function refreshData(force = false) {
  if (!teaching.value?.classroomId) {
    pendingData.value = false
    return
  }
  pendingData.value = true
  try {
    fullInspectionRes.value = await gradesStore.fetchInspection(
      teaching.value.classroomId,
      teachingId,
      '',
      force
    )
  } catch (error) {
    console.error(error)
  } finally {
    pendingData.value = false
  }
}

watch(() => teaching.value?.classroomId, (cid) => {
  if (cid) {
    refreshData()
  } else {
    pendingData.value = false
  }
})

onMounted(async () => {
  await fetchTeaching()
})

const inspectionData = computed<any>(() => fullInspectionRes.value)
const students = computed<any[]>(() => inspectionData.value?.students ?? [])
const phGradeItems = computed<any[]>(() => inspectionData.value?.phGradeItems ?? [])
const stsPilganItem = computed<any>(() => inspectionData.value?.stsPilganItem ?? null)
const stsEssaiItem = computed<any>(() => inspectionData.value?.stsEssaiItem ?? null)
const sasPilganItem = computed<any>(() => inspectionData.value?.sasPilganItem ?? null)
const sasEssaiItem = computed<any>(() => inspectionData.value?.sasEssaiItem ?? null)

// Track initial keys that had values so we can detect cleared cells on save
const initialFilledKeys = ref<Set<string>>(new Set())

// Initialize scoresMap when data loads
watch(students, (newStudents) => {
  if (!newStudents) return
  const map: Record<string, number | null> = {}
  const filled = new Set<string>()

  for (const s of newStudents) {
    if (s.itemDetails) {
      for (const [itemIdStr, details] of Object.entries(s.itemDetails as Record<string, any>)) {
        if (details && details.score !== null && details.score !== undefined) {
          const key = `${s.studentId}_${itemIdStr}`
          map[key] = details.score
          filled.add(key)
        }
      }
    }

    // STS Pilgan & Essai
    const stsPilganKey = `${s.studentId}_STS_PILGAN`
    if (s.stsPilganScore !== null && s.stsPilganScore !== undefined) {
      map[stsPilganKey] = s.stsPilganScore
      filled.add(stsPilganKey)
    } else {
      map[stsPilganKey] = null
    }

    const stsEssaiKey = `${s.studentId}_STS_ESSAI`
    if (s.stsEssaiScore !== null && s.stsEssaiScore !== undefined) {
      map[stsEssaiKey] = s.stsEssaiScore
      filled.add(stsEssaiKey)
    } else {
      map[stsEssaiKey] = null
    }

    // SAS Pilgan & Essai
    const sasPilganKey = `${s.studentId}_SAS_PILGAN`
    if (s.sasPilganScore !== null && s.sasPilganScore !== undefined) {
      map[sasPilganKey] = s.sasPilganScore
      filled.add(sasPilganKey)
    } else {
      map[sasPilganKey] = null
    }

    const sasEssaiKey = `${s.studentId}_SAS_ESSAI`
    if (s.sasEssaiScore !== null && s.sasEssaiScore !== undefined) {
      map[sasEssaiKey] = s.sasEssaiScore
      filled.add(sasEssaiKey)
    } else {
      map[sasEssaiKey] = null
    }
  }

  scoresMap.value = map
  initialFilledKeys.value = filled
}, { immediate: true })

function getStudentPhAverage(studentId: string): number | null {
  const values: number[] = []
  for (const gi of phGradeItems.value) {
    const val = scoresMap.value[`${studentId}_${gi.id}`]
    if (val !== undefined && val !== null && !isNaN(Number(val))) {
      values.push(Number(val))
    }
  }
  if (values.length === 0) return null
  const sum = values.reduce((a, b) => a + b, 0)
  return Math.round(sum / values.length)
}

function getStudentStsScore(studentId: string): number | null {
  const parts: number[] = []
  const pilgan = scoresMap.value[`${studentId}_STS_PILGAN`]
  const essai = scoresMap.value[`${studentId}_STS_ESSAI`]
  if (pilgan !== undefined && pilgan !== null && !isNaN(Number(pilgan))) parts.push(Number(pilgan))
  if (essai !== undefined && essai !== null && !isNaN(Number(essai))) parts.push(Number(essai))
  if (parts.length === 0) return null
  return Math.round(parts.reduce((a, b) => a + b, 0) / parts.length)
}

function getStudentSasScore(studentId: string): number | null {
  const parts: number[] = []
  const pilgan = scoresMap.value[`${studentId}_SAS_PILGAN`]
  const essai = scoresMap.value[`${studentId}_SAS_ESSAI`]
  if (pilgan !== undefined && pilgan !== null && !isNaN(Number(pilgan))) parts.push(Number(pilgan))
  if (essai !== undefined && essai !== null && !isNaN(Number(essai))) parts.push(Number(essai))
  if (parts.length === 0) return null
  return Math.round(parts.reduce((a, b) => a + b, 0) / parts.length)
}

function getStudentFinalGrade(studentId: string): number | null {
  const avgPh = getStudentPhAverage(studentId)
  const sts = getStudentStsScore(studentId)
  const sas = getStudentSasScore(studentId)

  if (avgPh === null && sts === null && sas === null) return null

  const p = avgPh ?? 0
  const st = sts ?? p
  const sa = sas ?? p

  return Math.round((p * 0.50) + (st * 0.25) + (sa * 0.25))
}

async function handleAddPhItem() {
  if (!newItemName.value.trim() || !teaching.value?.courseId) {
    toast.add({ title: 'Perhatian', description: 'Nama item PH wajib diisi.', color: 'warning' })
    return
  }

  isAddingItem.value = true
  try {
    const res: any = await $fetch('/api/grades/items', {
      method: 'POST',
      body: {
        courseId: teaching.value.courseId,
        name: newItemName.value.trim(),
        category: 'PH'
      }
    })

    toast.add({
      title: 'Berhasil',
      description: res.message || 'Item PH baru berhasil ditambahkan.',
      color: 'success'
    })

    newItemName.value = ''
    showAddItemModal.value = false
    await refreshData()
  } catch (err: any) {
    toast.add({
      title: 'Gagal',
      description: err.data?.statusMessage || 'Gagal menambahkan item PH.',
      color: 'error'
    })
  } finally {
    isAddingItem.value = false
  }
}

async function saveAllGrades() {
  if (!teaching.value) return
  isSaving.value = true

  const payloadItems: Array<{ studentId: string, gradeItemId?: number, virtualType?: string, score: number | null }> = []
  const virtualTypes = new Set(['STS_PILGAN', 'STS_ESSAI', 'SAS_PILGAN', 'SAS_ESSAI'])

  // 1. PH items (concrete gradeItemIds)
  for (const s of students.value) {
    for (const gi of phGradeItems.value) {
      const key = `${s.studentId}_${gi.id}`
      const val = scoresMap.value[key]
      if (val !== null && val !== undefined && !isNaN(Number(val))) {
        payloadItems.push({ studentId: s.studentId, gradeItemId: gi.id, score: Number(val) })
      } else if (initialFilledKeys.value.has(key)) {
        payloadItems.push({ studentId: s.studentId, gradeItemId: gi.id, score: null })
      }
    }

    // 2. STS & SAS Pilgan/Essai items
    const examPairs: Array<{ type: string, item: any }> = [
      { type: 'STS_PILGAN', item: stsPilganItem.value },
      { type: 'STS_ESSAI', item: stsEssaiItem.value },
      { type: 'SAS_PILGAN', item: sasPilganItem.value },
      { type: 'SAS_ESSAI', item: sasEssaiItem.value }
    ]

    for (const pair of examPairs) {
      if (!virtualTypes.has(pair.type)) continue
      const key = `${s.studentId}_${pair.type}`
      const val = scoresMap.value[key]
      const hasVal = val !== null && val !== undefined && !isNaN(Number(val))

      if (hasVal) {
        payloadItems.push(
          pair.item?.id
            ? { studentId: s.studentId, gradeItemId: pair.item.id, score: Number(val) }
            : { studentId: s.studentId, virtualType: pair.type, score: Number(val) }
        )
      } else if (initialFilledKeys.value.has(key) && pair.item?.id) {
        payloadItems.push({ studentId: s.studentId, gradeItemId: pair.item.id, score: null })
      }
    }
  }

  if (payloadItems.length === 0) {
    toast.add({
      title: 'Tidak Ada Data',
      description: 'Belum ada nilai yang diisi untuk disimpan.',
      color: 'warning'
    })
    isSaving.value = false
    return
  }

  try {
    await $fetch('/api/grades/components', {
      method: 'POST',
      body: {
        items: payloadItems,
        courseId: teaching.value.courseId,
        teachingId: teaching.value.id,
        semesterId: teaching.value.semesterId
      }
    })

    toast.add({
      title: 'Berhasil Disimpan',
      description: 'Nilai siswa berhasil diperbarui dan dikalkulasi ulang.',
      color: 'success'
    })

    gradesStore.invalidateCache(teaching.value.classroomId)
    await refreshData(true)
  } catch (err: any) {
    toast.add({
      title: 'Gagal Menyimpan',
      description: err.data?.statusMessage || 'Gagal menyimpan nilai.',
      color: 'error'
    })
  } finally {
    isSaving.value = false
  }
}

function updateScore(key: string, val: any) {
  if (val === '' || val === null || val === undefined) {
    scoresMap.value[key] = null
  } else {
    scoresMap.value[key] = Number(val)
  }
}
</script>

<template>
  <div class="space-y-6">
    <!-- Header Section -->
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div class="flex items-center gap-3">
        <UButton
          :to="`/teacher/classes/${teachingId}`"
          icon="i-lucide-arrow-left"
          color="neutral"
          variant="ghost"
        />
        <div>
          <h1 class="text-2xl font-extrabold text-gray-900 dark:text-white flex items-center gap-2">
            <UIcon name="i-lucide-calculator" class="hidden sm:inline-block w-7 h-7 text-emerald-500" />
            Tabel Inspeksi Nilai Siswa
          </h1>
          <p class="text-xs text-gray-500 dark:text-gray-400">
            {{ teaching?.subject?.name }} • Kelas {{ teaching?.classroom?.name }}
          </p>
        </div>
      </div>

      <!-- Action Buttons -->
      <div class="flex flex-wrap items-center gap-2">
        <UButton
          :to="`/teacher/classes/${teachingId}/summary`"
          color="neutral"
          variant="outline"
          icon="i-lucide-bar-chart-3"
          class="cursor-pointer font-semibold"
        >
          Rekap Nilai
        </UButton>

        <UButton
          color="neutral"
          variant="soft"
          icon="i-lucide-plus-circle"
          class="cursor-pointer font-semibold"
          @click="() => { showAddItemModal = true }"
        >
          Tambah Item PH
        </UButton>

        <UButton
          color="primary"
          size="md"
          icon="i-lucide-save"
          class="cursor-pointer font-bold shadow-sm"
          :loading="isSaving"
          @click="saveAllGrades"
        >
          Simpan Nilai
        </UButton>
      </div>
    </div>

    <!-- Main Card & Table -->
    <UCard>
      <template #header>
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <UIcon name="i-lucide-table" class="hidden sm:inline-block w-5 h-5 text-emerald-500" />
            <h2 class="text-base font-bold text-gray-900 dark:text-white">
              Tabel Input Nilai (Formula: 50% Rata PH + 25% STS + 25% {{ sasLabel }})
            </h2>
          </div>
          <UBadge color="success" variant="subtle" size="sm">
            {{ students.length }} Siswa
          </UBadge>
        </div>
      </template>

      <!-- Loading State -->
      <div v-if="pendingData" class="py-12 text-center text-sm text-gray-400">
        Memuat tabel inspeksi nilai...
      </div>

      <!-- Empty State -->
      <div v-else-if="!students.length" class="py-12 text-center text-gray-400">
        Belum ada siswa terdaftar di kelas ini.
      </div>

      <!-- Main Inspection Table -->
      <div v-else class="overflow-x-auto">
        <table class="w-full text-left text-xs border-collapse">
          <thead>
            <!-- Header Row 1 -->
            <tr class="bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 font-bold border-b border-gray-200 dark:border-gray-700">
              <th class="py-3 px-3 w-12 text-center border-r border-gray-200 dark:border-gray-700" rowspan="2">No</th>
              <th class="py-3 px-3 w-28 border-r border-gray-200 dark:border-gray-700" rowspan="2">NIS</th>
              <th class="py-3 px-3 min-w-[180px] border-r border-gray-200 dark:border-gray-700" rowspan="2">Nama Siswa</th>

              <!-- PH Column Group -->
              <th
                :colspan="phGradeItems.length + 1"
                class="py-2 px-3 text-center bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-r border-gray-200 dark:border-gray-700"
              >
                PENILAIAN HARIAN (PH)
              </th>

              <!-- STS Column Group (2 Sub-kolom: Pilgan & Essai) -->
              <th
                colspan="2"
                class="py-2 px-3 text-center bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border-r border-gray-200 dark:border-gray-700"
              >
                STS (25%)
              </th>

              <!-- SAS/SAT Column Group (2 Sub-kolom: Pilgan & Essai) -->
              <th
                colspan="2"
                class="py-2 px-3 text-center bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 border-r border-gray-200 dark:border-gray-700"
              >
                {{ sasLabel }} (25%)
              </th>

              <!-- Final Grade Column -->
              <th class="py-2 px-3 text-center bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300" rowspan="2">
                NILAI AKHIR
              </th>
            </tr>

            <!-- Header Row 2 for PH Items + STS (Pilgan/Essai) + SAS (Pilgan/Essai) -->
            <tr class="bg-emerald-50/50 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-300 border-b border-gray-200 dark:border-gray-700 font-semibold text-[11px]">
              <th
                v-for="(gi, idx) in phGradeItems"
                :key="gi.id"
                class="py-2 px-2 text-center min-w-[120px] border-r border-emerald-200/50 dark:border-emerald-800/50"
              >
                <div class="truncate font-bold" :title="gi.name">{{ gi.name || `PH ${idx + 1}` }}</div>
                <div class="text-[9px] text-gray-400 font-normal">
                  {{ gi.itemType === 'manual' ? '(Manual)' : '(Moodle)' }}
                </div>
              </th>

              <th class="py-2 px-2 text-center min-w-[110px] bg-emerald-100/70 dark:bg-emerald-900/40 font-bold border-r border-gray-200 dark:border-gray-700">
                Rata PH (50%)
              </th>

              <!-- Sub-kolom STS -->
              <th class="py-2 px-2 text-center min-w-[110px] bg-blue-50/70 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 font-bold border-r border-blue-200/60 dark:border-blue-800/50">
                <div>Pilgan</div>
                <div class="text-[9px] text-gray-400 font-normal">
                  {{ stsPilganItem && stsPilganItem.id > 0 ? '(Moodle)' : '(Manual)' }}
                </div>
              </th>
              <th class="py-2 px-2 text-center min-w-[110px] bg-blue-50/70 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 font-bold border-r border-gray-200 dark:border-gray-700">
                <div>Essai</div>
                <div class="text-[9px] text-gray-400 font-normal">
                  (Manual)
                </div>
              </th>

              <!-- Sub-kolom SAS -->
              <th class="py-2 px-2 text-center min-w-[110px] bg-purple-50/70 dark:bg-purple-950/30 text-purple-700 dark:text-purple-300 font-bold border-r border-purple-200/60 dark:border-purple-800/50">
                <div>Pilgan</div>
                <div class="text-[9px] text-gray-400 font-normal">
                  {{ sasPilganItem && sasPilganItem.id > 0 ? '(Moodle)' : '(Manual)' }}
                </div>
              </th>
              <th class="py-2 px-2 text-center min-w-[110px] bg-purple-50/70 dark:bg-purple-950/30 text-purple-700 dark:text-purple-300 font-bold border-r border-gray-200 dark:border-gray-700">
                <div>Essai</div>
                <div class="text-[9px] text-gray-400 font-normal">
                  (Manual)
                </div>
              </th>
            </tr>
          </thead>

          <tbody class="divide-y divide-gray-100 dark:divide-gray-800 font-mono">
            <tr
              v-for="(s, index) in students"
              :key="s.studentId"
              class="hover:bg-gray-50/60 dark:hover:bg-gray-800/60 transition-colors"
            >
              <!-- No -->
              <td class="py-2.5 px-3 text-center text-gray-400 border-r border-gray-100 dark:border-gray-800">
                {{ index + 1 }}
              </td>

              <!-- NIS -->
              <td class="py-2.5 px-3 text-gray-600 dark:text-gray-400 border-r border-gray-100 dark:border-gray-800">
                {{ s.nis }}
              </td>

              <!-- Nama Siswa -->
              <td class="py-2.5 px-3 font-sans font-medium text-gray-900 dark:text-white border-r border-gray-100 dark:border-gray-800">
                {{ s.fullname }}
              </td>

              <!-- PH Items Inputs -->
              <td
                v-for="gi in phGradeItems"
                :key="gi.id"
                class="py-2 px-2 text-center border-r border-gray-100 dark:border-gray-800"
              >
                <div class="flex flex-col items-center gap-1">
                  <UInput
                    :model-value="scoresMap[`${s.studentId}_${gi.id}`] ?? undefined"
                    type="number"
                    min="0"
                    max="100"
                    placeholder="0-100"
                    class="w-20 font-bold text-center text-xs"
                    size="xs"
                    @update:model-value="(val) => updateScore(`${s.studentId}_${gi.id}`, val)"
                  />

                  <!-- Moodle Original Score Reference Badge -->
                  <UBadge
                    v-if="s.itemDetails?.[gi.id]?.moodleScore !== null && s.itemDetails?.[gi.id]?.moodleScore !== undefined"
                    color="info"
                    variant="subtle"
                    size="xs"
                    class="text-[9px] font-sans"
                    title="Nilai Asli dari Moodle"
                  >
                    Moodle: {{ s.itemDetails[gi.id].moodleScore }}
                  </UBadge>
                </div>
              </td>

              <!-- Rata-rata PH (50%) -->
              <td class="py-2.5 px-2 text-center font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50/30 dark:bg-emerald-950/10 border-r border-gray-100 dark:border-gray-800">
                {{ getStudentPhAverage(s.studentId) ?? '-' }}
              </td>

              <!-- STS Pilgan Input (Dari Moodle, dapat diedit manual) -->
              <td class="py-2 px-2 text-center bg-blue-50/15 dark:bg-blue-950/10 border-r border-blue-100 dark:border-blue-900/40">
                <div class="flex flex-col items-center gap-1">
                  <UInput
                    :model-value="scoresMap[`${s.studentId}_STS_PILGAN`] ?? undefined"
                    type="number"
                    min="0"
                    max="100"
                    placeholder="0-100"
                    class="w-20 font-bold text-center text-xs"
                    size="xs"
                    @update:model-value="(val) => updateScore(`${s.studentId}_STS_PILGAN`, val)"
                  />
                  <UBadge
                    v-if="stsPilganItem && s.itemDetails?.[stsPilganItem.id]?.moodleScore !== null && s.itemDetails?.[stsPilganItem.id]?.moodleScore !== undefined"
                    color="info"
                    variant="subtle"
                    size="xs"
                    class="text-[9px] font-sans"
                    title="Nilai Pilgan Asli dari Moodle"
                  >
                    Moodle: {{ s.itemDetails[stsPilganItem.id].moodleScore }}
                  </UBadge>
                </div>
              </td>

              <!-- STS Essai Input (Kosong default, input manual oleh guru) -->
              <td class="py-2 px-2 text-center bg-blue-50/15 dark:bg-blue-950/10 border-r border-gray-200 dark:border-gray-700">
                <div class="flex flex-col items-center gap-1">
                  <UInput
                    :model-value="scoresMap[`${s.studentId}_STS_ESSAI`] ?? undefined"
                    type="number"
                    min="0"
                    max="100"
                    placeholder="Essai"
                    class="w-20 font-bold text-center text-xs"
                    size="xs"
                    @update:model-value="(val) => updateScore(`${s.studentId}_STS_ESSAI`, val)"
                  />
                </div>
              </td>

              <!-- SAS Pilgan Input (Dari Moodle, dapat diedit manual) -->
              <td class="py-2 px-2 text-center bg-purple-50/15 dark:bg-purple-950/10 border-r border-purple-100 dark:border-purple-900/40">
                <div class="flex flex-col items-center gap-1">
                  <UInput
                    :model-value="scoresMap[`${s.studentId}_SAS_PILGAN`] ?? undefined"
                    type="number"
                    min="0"
                    max="100"
                    placeholder="0-100"
                    class="w-20 font-bold text-center text-xs"
                    size="xs"
                    @update:model-value="(val) => updateScore(`${s.studentId}_SAS_PILGAN`, val)"
                  />
                  <UBadge
                    v-if="sasPilganItem && s.itemDetails?.[sasPilganItem.id]?.moodleScore !== null && s.itemDetails?.[sasPilganItem.id]?.moodleScore !== undefined"
                    color="info"
                    variant="subtle"
                    size="xs"
                    class="text-[9px] font-sans"
                    title="Nilai Pilgan Asli dari Moodle"
                  >
                    Moodle: {{ s.itemDetails[sasPilganItem.id].moodleScore }}
                  </UBadge>
                </div>
              </td>

              <!-- SAS Essai Input (Kosong default, input manual oleh guru) -->
              <td class="py-2 px-2 text-center bg-purple-50/15 dark:bg-purple-950/10 border-r border-gray-200 dark:border-gray-700">
                <div class="flex flex-col items-center gap-1">
                  <UInput
                    :model-value="scoresMap[`${s.studentId}_SAS_ESSAI`] ?? undefined"
                    type="number"
                    min="0"
                    max="100"
                    placeholder="Essai"
                    class="w-20 font-bold text-center text-xs"
                    size="xs"
                    @update:model-value="(val) => updateScore(`${s.studentId}_SAS_ESSAI`, val)"
                  />
                </div>
              </td>

              <!-- NILAI AKHIR (50% PH + 25% STS + 25% SAS) -->
              <td class="py-2.5 px-3 text-center">
                <UBadge
                  :color="getStudentFinalGrade(s.studentId) !== null && getStudentFinalGrade(s.studentId)! >= 75 ? 'success' : 'warning'"
                  variant="solid"
                  size="md"
                  class="font-bold"
                >
                  {{ getStudentFinalGrade(s.studentId) ?? '-' }}
                </UBadge>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <template #footer>
        <div class="flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-gray-500">
          <div>
            💡 <span class="font-semibold">Catatan Guru:</span> Masukkan/edit nilai pada kolom PH, STS, atau {{ sasLabel }}, lalu klik <span class="font-bold text-emerald-600">Simpan Nilai</span>. Nilai Moodle ditampilkan sebagai referensi.
          </div>
          <UButton
            color="success"
            size="md"
            icon="i-lucide-save"
            class="cursor-pointer font-bold shadow-sm"
            :loading="isSaving"
            @click="saveAllGrades"
          >
            💾 Simpan Nilai
          </UButton>
        </div>
      </template>
    </UCard>

    <!-- Modal Tambah Item PH Manual -->
    <UModal v-model:open="showAddItemModal" title="➕ Tambah Item PH (Penilaian Harian) Manual">
      <template #body>
        <div class="space-y-4 py-2">
          <p class="text-xs text-gray-500">
            Buat komponen penilaian harian baru untuk mata pelajaran <strong>{{ teaching?.subject?.name }}</strong>.
          </p>

          <div class="space-y-1">
            <label class="text-xs font-semibold text-gray-700 dark:text-gray-300">Nama Item PH</label>
            <UInput
              v-model="newItemName"
              placeholder="Contoh: PH 2 (Ulangan Bab 2)"
              class="w-full"
            />
          </div>
        </div>
      </template>

      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton color="neutral" variant="ghost" @click="() => { showAddItemModal = false }">
            Batal
          </UButton>
          <UButton
            color="success"
            icon="i-lucide-check"
            class="cursor-pointer font-bold"
            :loading="isAddingItem"
            @click="handleAddPhItem"
          >
            Tambah Item PH
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
