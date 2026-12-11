<script setup lang="ts">
import { LazyModalLogout } from '#components'

defineProps<{
  isMobile?: boolean
}>()

defineEmits<{
  (e: 'close'): void
}>()

const route = useRoute()
const authStore = useAuthStore()
const teacherStore = useTeacherStore()

onMounted(() => {
  teacherStore.fetchTeacherData()
})

const isHomeroomTeacher = computed(() => (teacherStore.teacherProfile?.homerooms?.length ?? 0) > 0)

const overlay = useOverlay()
const modal = overlay.create(LazyModalLogout)
const loading = ref(false)

const user = computed(() => ({
  name: authStore.user?.fullname ?? 'Bapak/Ibu Guru',
  email: authStore.user?.email ?? '',
  role: authStore.user?.role ?? 'TEACHER'
}))

const navGroups = computed(() => {
  const isSuperOrAdmin = user.value.role === 'SUPER_ADMIN' || user.value.role === 'ADMIN'

  const mainItems: Array<Record<string, unknown>> = [
    {
      label: 'Dashboard Guru',
      icon: 'i-lucide-layout-dashboard',
      to: '/teacher',
      active: route.path === '/teacher'
    },
    {
      label: 'Kelas Mengajar',
      icon: 'i-lucide-book-open',
      to: '/teacher/classes',
      active: route.path.startsWith('/teacher/classes')
    }
  ]

  if (isHomeroomTeacher.value) {
    mainItems.push({
      label: 'Rekap Wali Kelas',
      icon: 'i-lucide-award',
      to: '/teacher/homeroom',
      active: route.path.startsWith('/teacher/homeroom')
    })
  }

  const accountItems: Array<Record<string, unknown>> = [
    {
      label: 'Profil Saya',
      icon: 'i-lucide-user',
      to: '/teacher/profile',
      active: route.path === '/teacher/profile'
    }
  ]

  if (isSuperOrAdmin) {
    accountItems.push({
      label: 'Ke Panel Admin',
      icon: 'i-lucide-shield',
      to: '/super-admin',
      active: route.path.startsWith('/super-admin')
    })
  }

  return [
    {
      title: 'KBM & Akademik',
      items: mainItems
    },
    {
      title: 'Akun & Sistem',
      items: accountItems
    }
  ]
})

async function handleLogout() {
  const confirmed = await modal.open()
  loading.value = true

  if (confirmed) {
    try {
      await $fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include'
      })
      authStore.logout()
      teacherStore.reset()
      await navigateTo('/login')
    } catch (error) {
      console.error('[TeacherSidebar] Logout gagal:', error)
    } finally {
      loading.value = false
    }
  } else {
    loading.value = false
  }
}
</script>

<template>
  <UDashboardSidebar
    collapsible
    :ui="{
      body: 'no-scrollbar'
    }"
  >
    <!-- Sidebar Header / Logo -->
    <template #header="{ collapsed }">
      <NuxtLink
        to="/teacher"
        class="flex items-center gap-3 w-full"
      >
        <img
          src="/logo.png?v=20261211"
          alt="Kelas Bilie"
          :class="[
            'rounded-xl object-contain shrink-0 bg-white p-1 border border-slate-200 dark:border-slate-700 shadow-xs transition-all',
            collapsed ? 'w-9 h-9' : 'w-11 h-11'
          ]"
        >
        <div
          v-show="!collapsed"
          class="flex flex-col truncate"
        >
          <span class="font-bold text-base leading-none text-slate-900 dark:text-white truncate">Kelas Bilie</span>
          <span class="text-[10px] font-semibold tracking-wider uppercase text-teal-600 dark:text-teal-400 mt-0.5 truncate">
            Portal Pengajar
          </span>
        </div>
      </NuxtLink>
    </template>

    <template #default="{ collapsed }">
      <!-- Navigation List -->
      <div class="flex-1 overflow-y-auto no-scrollbar py-3 space-y-4">
        <div
          v-for="(group, idx) in navGroups"
          :key="idx"
          class="space-y-1"
        >
          <p
            v-if="group.title && !collapsed"
            class="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider mb-2"
          >
            {{ group.title }}
          </p>
          <UNavigationMenu
            :items="group.items"
            :collapsed="collapsed"
            :tooltip="collapsed"
            orientation="vertical"
            class="w-full"
          />
        </div>
      </div>
    </template>

    <!-- Sidebar Footer / User Profile -->
    <template #footer="{ collapsed }">
      <div class="flex items-center justify-between gap-2 w-full">
        <div
          v-show="!collapsed"
          class="flex items-center gap-2.5 min-w-0"
        >
          <UAvatar
            src="https://i.pravatar.cc/150?u=teacher"
            alt="User Avatar"
            size="sm"
          />
          <div class="flex flex-col truncate">
            <span class="text-xs font-semibold text-slate-900 dark:text-white truncate">
              {{ user.name }}
            </span>
            <span class="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {{ user.email || 'Guru / Pengajar' }}
            </span>
          </div>
        </div>

        <div class="flex items-center gap-1 shrink-0">
          <UButton
            icon="i-lucide-log-out"
            color="error"
            variant="ghost"
            size="xs"
            title="Logout"
            class="shrink-0 cursor-pointer"
            :loading="loading"
            @click="handleLogout"
          />
        </div>
      </div>
    </template>
  </UDashboardSidebar>
</template>

<style scoped>
:deep([data-slot="body"]),
:deep(.no-scrollbar),
.no-scrollbar {
  -ms-overflow-style: none !important;
  scrollbar-width: none !important;
}

:deep([data-slot="body"])::-webkit-scrollbar,
:deep(.no-scrollbar)::-webkit-scrollbar,
.no-scrollbar::-webkit-scrollbar {
  display: none !important;
  width: 0 !important;
  height: 0 !important;
}
</style>
