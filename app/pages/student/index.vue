<script setup lang="ts">
import StudentProgressionChart from '~/components/students/StudentProgressionChart.vue'
import { useStudentStore } from '~/stores/student'

definePageMeta({
  layout: 'student',
  middleware: ['auth', 'role'],
  role: 'STUDENT'
})

useSeoMeta({
  title: 'Dashboard Siswa - Kelas Bilie'
})

const studentStore = useStudentStore()
const toast = useToast()

await useAsyncData('student-dashboard-init', async () => {
  await Promise.all([
    studentStore.fetchDashboard(),
    studentStore.fetchGrades('ACTIVE')
  ])
  return true
})

onMounted(async () => {
  if (!studentStore.isLoadedProgression || !studentStore.isLoadedProfile) {
    await studentStore.fetchDashboard()
  }
  await studentStore.fetchGrades('ACTIVE')
})

const studentData = computed(() => studentStore.student)
const classroom = computed(() => studentStore.classroom)
const semester = computed(() => studentStore.currentSemester)
const { sasLabel } = useAssessmentTerm(computed(() => semester.value?.type))

const progressData = computed(() => studentStore.progressData)
const safeOverallPercent = computed(() => studentStore.safeOverallPercent)
const safeTotalFilled = computed(() => studentStore.safeTotalFilled)
const safeTotalExpected = computed(() => studentStore.safeTotalExpected)

const progressionData = computed(() => studentStore.progressionData)
const homeroomTeacher = computed(() => studentStore.homeroom)
const activeSubjects = computed(() => studentStore.gradesCache['ACTIVE'] || [])

const latestAcademicAverage = computed<number>(() => {
  const stats = progressionData.value?.overallStats
  if (stats?.latestAverage !== undefined && stats?.latestAverage !== null) {
    return Number(stats.latestAverage)
  }
  const history = progressionData.value?.history || []
  if (history.length > 0) {
    const last = history[history.length - 1]
    return Number(last?.averageScore ?? 0)
  }
  const scored = activeSubjects.value
    .map(g => Number(g.finalScore ?? g.grades?.final ?? 0))
    .filter(v => v > 0)
  if (scored.length > 0) {
    return Number((scored.reduce((a, b) => a + b, 0) / scored.length).toFixed(1))
  }
  return 0
})

const isAveragePassed = computed<boolean>(() => latestAcademicAverage.value >= 75)

const belowKkmSubjects = computed(() => {
  return activeSubjects.value.filter((g) => {
    const score = Number(g.finalScore ?? g.grades?.final ?? 0)
    const kkm = g.kkm ?? 75
    return score > 0 && score < kkm
  })
})

const isRefreshing = ref(false)
async function handleRefreshAll() {
  isRefreshing.value = true
  try {
    await Promise.all([
      studentStore.fetchDashboard(true),
      studentStore.fetchGrades('ACTIVE', true)
    ])
    toast.add({
      title: 'Data Diperbarui',
      description: 'Data dashboard dan nilai siswa berhasil dimuat ulang.',
      color: 'success'
    })
  } catch {
    toast.add({
      title: 'Gagal Memperbarui',
      description: 'Terjadi kesalahan saat memuat ulang data.',
      color: 'error'
    })
  } finally {
    isRefreshing.value = false
  }
}
</script>

<template>
  <div class="space-y-6 pb-8">
    <!-- Clean Welcome Header (Tema #0b6476 Kelas Bilie) -->
    <header class="rounded-2xl p-5 sm:p-6 bg-gradient-to-r from-[#0b6476] via-[#0d7387] to-[#084754] text-white shadow-md">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div class="space-y-2">
          <div class="flex flex-wrap items-center gap-2">
            <div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-white/15 text-teal-50 border border-white/20">
              <UIcon
                name="i-lucide-school"
                class="w-3.5 h-3.5 text-amber-200"
              />
              <span>Portal Siswa • Kelas Bilie</span>
            </div>

            <span
              v-if="classroom"
              class="px-3 py-1 rounded-full text-xs font-bold bg-black/20 text-teal-50 border border-white/20"
            >
              Kelas {{ classroom.name }}
            </span>
          </div>

          <h1 class="text-xl sm:text-2xl font-extrabold tracking-tight">
            Selamat Datang, {{ studentData?.user?.fullname || 'Siswa' }}!
          </h1>

          <p class="text-teal-50/90 text-xs sm:text-sm max-w-2xl leading-relaxed">
            NIS: <span class="font-mono font-bold text-white">{{ studentData?.nis || '-' }}</span> • Pantau capaian akademik, progres tugas, dan rekap nilai semester aktif secara berkala.
          </p>
        </div>

        <div class="flex items-center gap-2 shrink-0 self-start sm:self-center">
          <UButton
            icon="i-lucide-refresh-cw"
            color="neutral"
            variant="solid"
            size="sm"
            :loading="isRefreshing"
            class="bg-white/20 hover:bg-white/30 text-white border border-white/30 cursor-pointer"
            title="Muat ulang data dashboard"
            @click="handleRefreshAll"
          >
            <span class="hidden sm:inline">Refresh Data</span>
          </UButton>
        </div>
      </div>
    </header>

    <!-- Active Semester Context Bar -->
    <div
      v-if="semester"
      class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-4 rounded-2xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-500/20 text-xs"
    >
      <div class="flex items-center gap-3">
        <div class="w-9 h-9 rounded-xl bg-teal-600 text-white flex items-center justify-center font-bold shadow-sm shrink-0">
          <UIcon
            name="i-lucide-calendar"
            class="w-4 h-4"
          />
        </div>
        <div>
          <p class="font-bold text-slate-900 dark:text-white text-sm">
            Tahun Ajaran {{ semester.academicYear?.name || '-' }} — Semester {{ semester.type }}
          </p>
          <p class="text-slate-500 dark:text-slate-400 text-xs">
            Wali Kelas: <strong class="text-slate-700 dark:text-slate-300">{{ homeroomTeacher?.user?.fullname || 'Belum ditentukan' }}</strong>
          </p>
        </div>
      </div>

      <UBadge
        color="primary"
        variant="subtle"
        size="sm"
        class="font-bold font-mono tracking-wide px-2.5 py-1"
      >
        SEMESTER AKTIF
      </UBadge>
    </div>

    <!-- Early Warning Banner (jika ada mapel di bawah KKM) -->
    <div
      v-if="belowKkmSubjects.length > 0"
      class="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-xs"
    >
      <div class="flex items-start sm:items-center gap-3">
        <div class="w-9 h-9 rounded-lg bg-amber-500/20 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0">
          <UIcon
            name="i-lucide-alert-triangle"
            class="w-5 h-5"
          />
        </div>
        <div>
          <h2 class="text-sm font-bold text-amber-900 dark:text-amber-200">
            Perhatian Akademik: {{ belowKkmSubjects.length }} Mata Pelajaran Di Bawah KKM
          </h2>
          <p class="text-xs text-amber-800 dark:text-amber-300 mt-0.5">
            Terdapat mata pelajaran yang memerlukan evaluasi atau perbaikan nilai. Cek rincian nilai untuk melihat detailnya.
          </p>
        </div>
      </div>
      <NuxtLink
        to="/student/grades"
        class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold shrink-0 transition-colors"
      >
        <span>Lihat Nilai</span>
        <UIcon
          name="i-lucide-arrow-right"
          class="w-3.5 h-3.5"
        />
      </NuxtLink>
    </div>

    <!-- Skeleton Loading -->
    <div
      v-if="!studentStore.isLoadedProfile && studentStore.pendingProfile"
      class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
    >
      <USkeleton class="h-44 rounded-2xl" />
      <USkeleton class="h-44 rounded-2xl" />
      <USkeleton class="h-44 rounded-2xl" />
      <USkeleton class="h-44 rounded-2xl" />
    </div>

    <template v-else-if="studentData">
      <!-- Core Metric Cards Grid -->
      <section
        aria-label="Ringkasan Capaian Siswa"
        class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
      >
        <!-- Metric 1: Rata-Rata Nilai -->
        <article class="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col justify-between hover:border-teal-500/60 transition-colors">
          <div class="flex items-start justify-between">
            <div>
              <span class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                Rata-Rata Nilai
              </span>
              <div class="flex items-baseline gap-2 mt-1">
                <span class="text-3xl font-black text-slate-900 dark:text-white">
                  {{ latestAcademicAverage > 0 ? latestAcademicAverage : '-' }}
                </span>
                <span
                  v-if="latestAcademicAverage > 0"
                  class="text-xs text-slate-400 font-medium"
                >/ 100</span>
              </div>
            </div>
            <div class="p-3 bg-teal-50 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400 rounded-2xl">
              <UIcon
                name="i-lucide-award"
                class="w-6 h-6"
              />
            </div>
          </div>

          <div class="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
            <span
              v-if="latestAcademicAverage > 0"
              :class="[
                'px-2 py-0.5 rounded-full font-bold text-[10px]',
                isAveragePassed
                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300'
                  : 'bg-rose-100 text-rose-700 dark:bg-rose-950/80 dark:text-rose-300'
              ]"
            >
              {{ isAveragePassed ? 'Tuntas KKM' : 'Perlu Evaluasi' }}
            </span>
            <span
              v-else
              class="text-slate-400 text-[11px]"
            >
              Menunggu Penilaian
            </span>
            <NuxtLink
              to="/student/grades"
              class="text-teal-700 dark:text-teal-400 font-bold hover:underline inline-flex items-center gap-1"
            >
              Rincian
              <UIcon
                name="i-lucide-chevron-right"
                class="w-3 h-3"
              />
            </NuxtLink>
          </div>
        </article>

        <!-- Metric 2: Progres Penilaian -->
        <article class="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col justify-between hover:border-teal-500/60 transition-colors">
          <div class="flex items-start justify-between">
            <div>
              <span class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                Progres Penilaian
              </span>
              <div class="flex items-baseline gap-2 mt-1">
                <span class="text-3xl font-black text-slate-900 dark:text-white">
                  {{ safeOverallPercent }}%
                </span>
                <span class="text-xs text-slate-400 font-medium">Terisi</span>
              </div>
            </div>
            <div class="p-3 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 rounded-2xl">
              <UIcon
                name="i-lucide-check-circle"
                class="w-6 h-6"
              />
            </div>
          </div>

          <div class="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
            <span class="text-slate-500 font-medium">
              {{ safeTotalFilled }} / {{ safeTotalExpected }} Komponen
            </span>
            <NuxtLink
              to="/student/grades"
              class="text-teal-700 dark:text-teal-400 font-bold hover:underline inline-flex items-center gap-1"
            >
              Lihat Nilai
              <UIcon
                name="i-lucide-chevron-right"
                class="w-3 h-3"
              />
            </NuxtLink>
          </div>
        </article>

        <!-- Metric 3: Rombel / Kelas Aktif -->
        <article class="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col justify-between hover:border-teal-500/60 transition-colors">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <span class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                Rombel Aktif
              </span>
              <h3 class="text-xl font-black text-slate-900 dark:text-white mt-1 truncate">
                {{ classroom?.name ? `Kelas ${classroom.name}` : 'Belum Ada Kelas' }}
              </h3>
            </div>
            <div class="p-3 bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 rounded-2xl shrink-0">
              <UIcon
                name="i-lucide-school"
                class="w-6 h-6"
              />
            </div>
          </div>

          <div class="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
            <span class="truncate">
              {{ classroom?.room ? `Ruang ${classroom.room}` : 'Ruang belum diatur' }}
            </span>
            <UBadge
              v-if="classroom?.level"
              color="primary"
              variant="subtle"
              size="xs"
              class="font-bold shrink-0"
            >
              Tingkat {{ classroom.level }}
            </UBadge>
          </div>
        </article>

        <!-- Metric 4: Grafik Perkembangan Nilai Siswa -->
        <StudentProgressionChart
          :progression="progressionData"
          :loading="!studentStore.isLoadedProgression && studentStore.pendingProgression"
        />
      </section>

      <!-- Two-Panel Section: Mata Pelajaran Semester Aktif & Ringkasan Progres (Ala EduBilter) -->
      <section class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <!-- Left Panel: Daftar Mata Pelajaran Semester Aktif -->
        <div class="lg:col-span-7 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden flex flex-col">
          <div class="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
            <div class="flex items-center gap-2.5">
              <div class="w-8 h-8 rounded-lg bg-teal-50 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400 flex items-center justify-center">
                <UIcon
                  name="i-lucide-book-open"
                  class="w-4 h-4"
                />
              </div>
              <div>
                <h2 class="text-sm font-bold text-slate-900 dark:text-white">
                  Mata Pelajaran Semester Aktif
                </h2>
                <p class="text-[11px] text-slate-500 dark:text-slate-400">
                  {{ activeSubjects.length }} mata pelajaran terdaftar
                </p>
              </div>
            </div>
            <NuxtLink
              to="/student/grades"
              class="text-xs font-bold text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1 shrink-0"
            >
              Semua Nilai
              <UIcon
                name="i-lucide-arrow-right"
                class="w-3.5 h-3.5"
              />
            </NuxtLink>
          </div>

          <div
            v-if="activeSubjects.length > 0"
            class="divide-y divide-slate-100 dark:divide-slate-800 max-h-[380px] overflow-y-auto"
          >
            <NuxtLink
              v-for="subj in activeSubjects"
              :key="subj.teachingId"
              :to="`/student/grades/${subj.teachingId}`"
              class="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-teal-50/40 dark:hover:bg-slate-800/60 transition-colors group"
            >
              <div class="flex items-center gap-3 min-w-0">
                <div class="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0 font-mono text-xs font-bold border border-teal-200/50 dark:border-teal-800/50">
                  {{ (subj.subjectName || 'MP').slice(0, 3).toUpperCase() }}
                </div>
                <div class="min-w-0">
                  <p class="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate group-hover:text-teal-700 dark:group-hover:text-teal-400 transition-colors">
                    {{ subj.subjectName }}
                  </p>
                  <p class="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {{ subj.teacherName || 'Guru Pengampu' }} • KKM {{ subj.kkm ?? 75 }}
                  </p>
                </div>
              </div>

              <div class="flex items-center gap-2 shrink-0">
                <span
                  v-if="(subj.finalScore ?? subj.grades?.final) !== null && (subj.finalScore ?? subj.grades?.final) !== undefined"
                  class="px-2.5 py-1 rounded-lg font-mono text-xs font-extrabold"
                  :class="Number(subj.finalScore ?? subj.grades?.final) >= (subj.kkm ?? 75)
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'"
                >
                  {{ Math.round(Number(subj.finalScore ?? subj.grades?.final)) }}
                </span>
                <span
                  v-else
                  class="px-2.5 py-1 rounded-lg font-mono text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-400"
                >
                  -
                </span>
                <UIcon
                  name="i-lucide-chevron-right"
                  class="w-4 h-4 text-slate-300 group-hover:text-teal-500 group-hover:translate-x-0.5 transition-all"
                />
              </div>
            </NuxtLink>
          </div>

          <div
            v-else
            class="py-12 px-5 text-center flex-1 flex flex-col items-center justify-center"
          >
            <UIcon
              name="i-lucide-book-x"
              class="w-9 h-9 text-slate-300 dark:text-slate-600 mb-2"
            />
            <p class="text-sm font-semibold text-slate-600 dark:text-slate-300">
              Belum Ada Mata Pelajaran
            </p>
            <p class="text-xs text-slate-400 mt-1 max-w-xs">
              Data mata pelajaran semester aktif akan muncul di sini setelah pembagian kelas selesai.
            </p>
          </div>
        </div>

        <!-- Right Panel: Ringkasan Progres & Akses Cepat -->
        <div class="lg:col-span-5 flex flex-col gap-4">
          <!-- Ringkasan Progres Tugas -->
          <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-5">
            <div class="flex items-center justify-between gap-2 mb-3">
              <div class="flex items-center gap-2">
                <div class="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                  <UIcon
                    name="i-lucide-clipboard-check"
                    class="w-4 h-4"
                  />
                </div>
                <h2 class="text-sm font-bold text-slate-900 dark:text-white">
                  Progres Tugas Semester
                </h2>
              </div>
              <UBadge
                v-if="safeTotalExpected > 0 && safeTotalFilled === safeTotalExpected"
                color="success"
                variant="subtle"
                size="xs"
                class="font-bold"
              >
                Lengkap
              </UBadge>
            </div>

            <div class="flex items-end justify-between mb-2">
              <span class="text-3xl font-black text-slate-900 dark:text-white">
                {{ safeOverallPercent }}%
              </span>
              <span class="text-xs font-semibold text-slate-500 dark:text-slate-400 font-mono">
                {{ safeTotalFilled }} / {{ safeTotalExpected }} komponen
              </span>
            </div>

            <div class="w-full bg-slate-100 dark:bg-slate-800 rounded-full h-3 p-0.5 border border-slate-200/60 dark:border-slate-700/60 overflow-hidden">
              <div
                class="h-full rounded-full transition-all duration-500 ease-out"
                :class="safeOverallPercent === 100 ? 'bg-gradient-to-r from-emerald-500 to-teal-500' : 'bg-gradient-to-r from-teal-600 to-emerald-500'"
                :style="{ width: `${safeOverallPercent}%` }"
              />
            </div>

            <p class="text-[11px] text-slate-500 dark:text-slate-400 mt-2.5">
              Pantau penyelesaian PH, STS, dan {{ sasLabel }} Anda pada semester berjalan.
            </p>
          </div>

          <!-- Quick Action: Nilai Akademik -->
          <NuxtLink
            to="/student/grades"
            class="block group"
          >
            <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 shadow-sm transition-all group-hover:border-teal-500 group-hover:shadow-md flex items-center justify-between gap-3">
              <div class="flex items-center gap-3.5 min-w-0">
                <div class="p-3 bg-teal-50 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400 rounded-xl group-hover:scale-105 transition-transform shrink-0">
                  <UIcon
                    name="i-lucide-award"
                    class="w-6 h-6"
                  />
                </div>
                <div class="min-w-0">
                  <h4 class="text-sm font-bold text-slate-900 dark:text-white group-hover:text-teal-600 dark:group-hover:text-teal-400 transition-colors">
                    Nilai Akademik Saya
                  </h4>
                  <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                    Rekapitulasi nilai PH, STS, {{ sasLabel }}, dan Nilai Akhir per mapel.
                  </p>
                </div>
              </div>
              <UIcon
                name="i-lucide-chevron-right"
                class="w-5 h-5 text-slate-400 group-hover:translate-x-1 group-hover:text-teal-500 transition-all shrink-0"
              />
            </div>
          </NuxtLink>

          <!-- Quick Action: Profil Siswa -->
          <NuxtLink
            to="/student/profile"
            class="block group"
          >
            <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 shadow-sm transition-all group-hover:border-teal-500 group-hover:shadow-md flex items-center justify-between gap-3">
              <div class="flex items-center gap-3.5 min-w-0">
                <div class="p-3 bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 rounded-xl group-hover:scale-105 transition-transform shrink-0">
                  <UIcon
                    name="i-lucide-user"
                    class="w-6 h-6"
                  />
                </div>
                <div class="min-w-0">
                  <h4 class="text-sm font-bold text-slate-900 dark:text-white group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors">
                    Profil & Biodata Saya
                  </h4>
                  <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                    Informasi NIS, wali kelas, dan detail akun siswa Anda.
                  </p>
                </div>
              </div>
              <UIcon
                name="i-lucide-chevron-right"
                class="w-5 h-5 text-slate-400 group-hover:translate-x-1 group-hover:text-sky-500 transition-all shrink-0"
              />
            </div>
          </NuxtLink>
        </div>
      </section>

      <!-- Detail Progres Per Mapel (Jika Ada) -->
      <UCard v-if="progressData?.items && progressData.items.length > 0">
        <template #header>
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2 font-semibold">
              <div class="p-1.5 bg-teal-50 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400 rounded-lg">
                <UIcon
                  name="i-lucide-list-checks"
                  class="w-4 h-4"
                />
              </div>
              <span class="text-sm sm:text-base">Rincian Penyelesaian Tugas per Mata Pelajaran</span>
            </div>
            <UBadge
              color="primary"
              variant="subtle"
              size="xs"
              class="font-mono font-bold"
            >
              {{ progressData.items.length }} Mapel
            </UBadge>
          </div>
        </template>

        <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
          <div
            v-for="(item, idx) in progressData.items"
            :key="idx"
            class="p-4 bg-slate-50/70 dark:bg-slate-800/50 rounded-xl border border-slate-100 dark:border-slate-700/70 transition-all hover:border-teal-300 dark:hover:border-teal-700"
          >
            <div class="flex justify-between items-center mb-2">
              <span
                class="font-semibold text-sm truncate pr-2 text-slate-800 dark:text-slate-200"
                :title="item.subjectName"
              >
                {{ item.subjectName }}
              </span>
              <span
                class="text-xs font-extrabold"
                :class="item.percent === 100 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-900 dark:text-white'"
              >
                {{ Math.min(Math.max(Number(item.percent) || 0, 0), 100) }}%
              </span>
            </div>
            <div class="w-full bg-slate-200 dark:bg-slate-700 rounded-full h-2 overflow-hidden my-1.5">
              <div
                class="h-full rounded-full transition-all duration-300 ease-out"
                :class="Number(item.percent) === 100 ? 'bg-emerald-500' : 'bg-teal-600'"
                :style="{ width: `${Math.min(Math.max(Number(item.percent) || 0, 0), 100)}%` }"
              />
            </div>
            <p class="text-[10px] text-slate-400 mt-1.5 text-right font-medium">
              {{ item.filled }} dari {{ item.expected }} tugas
            </p>
          </div>
        </div>
      </UCard>
    </template>

    <div
      v-else
      class="text-center py-16 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800"
    >
      <UIcon
        name="i-lucide-alert-circle"
        class="w-12 h-12 text-error-500 mx-auto"
      />
      <p class="mt-2 font-medium text-slate-700 dark:text-slate-300">
        Gagal memuat data profil siswa.
      </p>
      <UButton
        label="Coba Lagi"
        color="primary"
        class="mt-4 cursor-pointer"
        @click="handleRefreshAll"
      />
    </div>
  </div>
</template>
