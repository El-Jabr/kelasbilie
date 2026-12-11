<script setup lang="ts">
const route = useRoute()
const authStore = useAuthStore()

onMounted(async () => {
  if (!authStore.user) {
    try {
      const u = await $fetch<{ id: string, role: string, fullname: string, username: string, email?: string }>('/api/auth/me', { credentials: 'include' })
      if (u) {
        authStore.setUser(u)
      }
    } catch {
      // User is not authenticated
    }
  }
})

// Compute page title based on current route
const pageTitle = computed(() => {
  const path = route.path
  if (path === '/super-admin') return 'Dashboard Utama'
  if (path.includes('/master/users')) return 'Kelola User'
  if (path.includes('/master/guru')) return 'Kelola Data Guru'
  if (path.includes('/master/siswa')) return 'Kelola Data Siswa'
  if (path.includes('/akademik/kalender')) return 'Kalender Akademik'
  if (path.includes('/akademik/kelas')) return 'Kelola Kelas'
  if (path.includes('/akademik/mata-pelajaran')) return 'Kelola Mata Pelajaran'
  if (path.includes('/akademik/penugasan')) return 'Penugasan Kelas'
  if (path.includes('/akademik/pembagian-kelas')) return 'Pembagian Kelas Siswa'
  if (path.includes('/moodle/sinkronisasi')) return 'Sinkronisasi Moodle'
  if (path.includes('/moodle/course')) return 'Course Moodle'
  if (path.includes('/moodle/nilai')) return 'Cek Nilai Per Kelas'
  if (path.includes('/moodle/rekap-export')) return 'Export Rekap Nilai'
  if (path.includes('/ai/analisis-kelas')) return 'Analisis AI Kelas'
  if (path.includes('/ai/analisis-siswa')) return 'Analisis AI Siswa'
  if (path.includes('/monitoring/activity-log')) return 'Activity Log'
  if (path.includes('/monitoring/debugging')) return 'Debugging (Pino)'
  if (path.includes('/settings')) return 'Pengaturan Sistem'
  return 'Panel Admin'
})

const roleLabel = computed(() => {
  return authStore.user?.role === 'SUPER_ADMIN' ? 'SUPER ADMIN' : 'ADMIN'
})
</script>

<template>
  <UDashboardGroup class="flex h-[100dvh] w-full bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100">
    <AdminSidebar />

    <UDashboardPanel
      :resizable="false"
      class="flex-1 flex flex-col min-w-0 h-full min-h-0 overflow-hidden"
    >
      <!-- Top Navbar Header -->
      <LayoutTopNavbar
        :title="pageTitle"
        :role-label="roleLabel"
      />

      <!-- Main Content Area -->
      <main class="flex-1 min-h-0 p-4 sm:p-6 w-full mx-auto overflow-y-auto">
        <slot />
      </main>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
