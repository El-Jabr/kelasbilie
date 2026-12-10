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
      // User not authenticated
    }
  }
})

const pageTitle = computed(() => {
  const path = route.path
  if (path === '/student') return 'Dashboard Siswa'
  if (path.includes('/student/grades')) return 'Nilai Akademik'
  if (path.includes('/student/profile')) return 'Profil Siswa'
  return 'Portal Siswa'
})
</script>

<template>
  <UDashboardGroup class="flex h-[100dvh] w-full bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100">
    <StudentSidebar />

    <UDashboardPanel
      :resizable="false"
      class="flex-1 flex flex-col min-w-0 h-full min-h-0 overflow-hidden"
    >
      <!-- Top Navbar Header -->
      <LayoutTopNavbar
        :title="pageTitle"
        role-label="SISWA"
      />

      <!-- Main Content Area -->
      <main class="flex-1 min-h-0 p-4 sm:p-6 w-full mx-auto overflow-y-auto">
        <slot />
      </main>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
